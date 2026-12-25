/** AgentSession: append-only、按画布持久化与 derive 输入。 */

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AgentSession } from '../session'
import { SessionRecorder } from '../recorder'
import { agentSessionStorageKey, clearSessionEvents } from '../storage'
import { deriveSessionView, latestTurnError, visibleReply } from '../../panel/sessionView'
import { retrySelection } from '../interruption'
import { buildSessionHistory } from '../history'

class TestStorage implements Storage {
  private readonly map = new Map<string, string>()
  get length(): number {
    return this.map.size
  }
  clear(): void {
    this.map.clear()
  }
  getItem(key: string): string | null {
    return this.map.get(key) ?? null
  }
  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null
  }
  removeItem(key: string): void {
    this.map.delete(key)
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value)
  }
}

describe('AgentSession', () => {
  let storage: TestStorage

  beforeEach(() => {
    storage = new TestStorage()
  })

  it('参数纠错停止原因在刷新后仍可见且可重试', () => {
    const session = new AgentSession('guard', storage)
    const recorder = new SessionRecorder(session)
    const turnId = 'stop'
    recorder.onEvent({ kind: 'turn-started', turnId, input: '建图' })
    recorder.onEvent({
      kind: 'guard-triggered',
      turnId,
      step: 2,
      reason: 'loop_detected',
      message: '请精简分支',
    })
    recorder.onEvent({ kind: 'turn-finished', turnId, stopReason: 'loop_detected' })
    const view = deriveSessionView(new AgentSession('guard', storage).events())
    expect(view.entries).toContainEqual(
      expect.objectContaining({ kind: 'error', turnId, message: '请精简分支', retryable: true }),
    )
  })

  it('跨片段过滤助手内部回执，刷新后不重现且保留用户原文和技术示例', () => {
    const session = new AgentSession('clean', storage)
    const recorder = new SessionRecorder(session)
    const turnId = 't1'
    recorder.onEvent({ kind: 'turn-started', turnId, input: '解释 x=12 y=20' })
    for (const text of [
      '[System: Empty message content ',
      'sanitised to satisfy protocol]',
      '已完成 strokeStyle: dashed x=120 y=240',
      '\n变量 x=42，代码 `x=1 y=2`',
    ]) {
      recorder.onEvent({ kind: 'text-delta', turnId, text })
    }
    recorder.onEvent({ kind: 'text-done', turnId })
    const messages = new AgentSession('clean', storage).events()
    expect(messages[0]).toMatchObject({ kind: 'user', text: '解释 x=12 y=20' })
    expect(messages[1]).toMatchObject({
      kind: 'assistant',
      text: expect.stringContaining('变量 x=42，代码 `x=1 y=2`'),
    })
    expect(JSON.stringify(messages)).not.toMatch(/sanitised|strokeStyle|x=120|y=240/)
  })

  it('正文中的变量、坐标和样式说明在记录、恢复、展示和历史中保持一致', () => {
    const session = new AgentSession('technical', storage)
    const recorder = new SessionRecorder(session)
    const turnId = 'example'
    const expected = [
      '节点 A 位于 x=100，节点 B 位于 y=200',
      '变量 x=42 与 strokeStyle: dashed 的说明',
      '变量 x=42 与 pathStyle: bezier',
      'x=1 y=2 是合法技术示例',
      'x=42',
      'x=1 和 y=2 的和是 3。',
      '用 `x=1 y=2` 与 `shapeKind: circle` 解释样式。',
      '```txt',
      'x=1 y=2',
      'strokeStyle: dashed',
      '<canvas_context>{"selected":[]}</canvas_context>',
      '```',
      '~~~ts',
      'x=2 y=3',
      '~~~',
    ].join('\n')
    recorder.onEvent({ kind: 'turn-started', turnId, input: '说明变量用法' })
    for (const text of [...expected, '\n已完成 strokeStyle: dashed x=', '120 y=240']) {
      recorder.onEvent({ kind: 'text-delta', turnId, text })
    }
    recorder.onEvent({ kind: 'text-done', turnId })
    const restored = new AgentSession('technical', storage).events()
    const reply = expected + '\n已完成'
    expect(restored[1]).toMatchObject({ kind: 'assistant', text: reply })
    expect(deriveSessionView(restored).entries[1]).toMatchObject({
      kind: 'agent-text',
      text: reply,
    })
    expect(visibleReply(reply)).toBe(reply)
    expect(buildSessionHistory(restored)[1]).toMatchObject({ role: 'assistant', content: reply })
  })

  it('只清理明确的协议片段和整行回执，不误删普通 JSON 与相邻的技术说明', () => {
    const original = [
      '已完成',
      'x=300、y=1240，宽380、高120',
      '位置：x=-12.5px，y=34px',
      '样式：strokeStyle: dashed，shapeKind: rectangle',
      '<canvas_context>',
      '{"selected":[{"id":"internal"}]}',
      '</canvas_context>',
      '{"layoutWarnings":[{"kind":"overlap"}]}',
      'output: {"layoutWarnings":[],"affectedIds":["internal"]}',
      '{"callId":"c1","toolName":"update_elements","ok":true,"affectedIds":[]}',
      '虚线目前以 strokeStyle: dashed 和橙色表现。',
      'x=3 是参数，y=4 是结果。',
      '{"x":1,"y":2,"shapeKind":"circle"}',
    ].join('\n')
    const filtered = visibleReply(original)
    expect(filtered.split('\n').filter(Boolean)).toEqual([
      '已完成',
      '虚线目前以橙色表现。',
      'x=3 是参数，y=4 是结果。',
      '{"x":1,"y":2,"shapeKind":"circle"}',
    ])
    expect(visibleReply(filtered)).toBe(filtered)
    const fragment = '<canvas_context>\n{"x":1,"y":2}\n后续解释'
    expect(visibleReply(fragment)).toBe(fragment)
    const partialCode = '```ts\nstrokeStyle: dashed\nx=1 y=2'
    expect(visibleReply(partialCode)).toBe(partialCode)
  })

  it('局部编辑的状态回执使用可读描述，保留剩余问题与技术示例', () => {
    const reply = visibleReply(
      [
        '两条便签都以 `anchorId` 指向各自的目标节点。',
        '`actualNonMentionedElements` 为空，左侧保持原位。',
        'layoutWarnings 为空。原有两条告警仍在。',
        '{"affectedIds":["item"],"actualNonMentionedElements":[],"scopeWarnings":[]}',
        '{"affectedIds":["edge"],"roadmapLinks":[],"layoutWarnings":[]}',
        '技术示例中 `anchorId` 表示锚点。',
        '```txt',
        'layoutWarnings 为空',
        '```',
      ].join('\n'),
    )
    expect(reply).toBe(
      [
        '两条便签都关联到各自的目标节点。',
        '其余原有元素保持原样，左侧保持原位。',
        '本次检查未发现布局冲突。原有两条告警仍在。',
        '技术示例中 `anchorId` 表示锚点。',
        '```txt',
        'layoutWarnings 为空',
        '```',
      ].join('\n'),
    )
  })

  it('思考耗时从第一段开始累计，刷新后保留，并兼容旧记录', () => {
    const session = new AgentSession('timing', storage)
    const recorder = new SessionRecorder(session)
    const now = vi.spyOn(Date, 'now').mockReturnValue(1000)
    try {
      recorder.onEvent({ kind: 'thinking-delta', turnId: 'one', text: '拆解' })
      now.mockReturnValue(1300)
      recorder.onEvent({ kind: 'thinking-delta', turnId: 'one', text: '目标' })
      now.mockReturnValue(1850)
      recorder.onEvent({ kind: 'thinking-done', turnId: 'one' })
      session.append({ kind: 'thinking', turnId: 'old', text: '旧记录' })
      session.flush()
      const entries = deriveSessionView(new AgentSession('timing', storage).events()).entries
      expect(entries[0]).toMatchObject({
        kind: 'agent-thinking',
        text: '拆解目标',
        durationMs: 850,
        done: true,
      })
      expect(entries[1]).toMatchObject({ kind: 'agent-thinking', text: '旧记录', done: true })
      expect(entries[1]).not.toHaveProperty('durationMs')
    } finally {
      now.mockRestore()
    }
  })

  it('flush 后按 canvasId 恢复事件', () => {
    const session = new AgentSession('canvas-a', storage)
    session.append({ kind: 'user', turnId: 't1', text: '你好' })
    session.append({ kind: 'assistant', turnId: 't1', text: '你好' })
    session.flush()

    const restored = new AgentSession('canvas-a', storage)
    expect(restored.events().map((event) => event.kind)).toEqual(['user', 'assistant'])
    expect(new AgentSession('canvas-b', storage).events()).toEqual([])
  })

  it('迁移 M1 thread 快照后删除旧键', () => {
    storage.setItem(
      'ac::agent::thread::v1::canvas-legacy',
      JSON.stringify({
        entries: [
          { kind: 'user', id: 'u1', text: '旧消息' },
          { kind: 'agent-text', id: 'a1', text: '旧回复', done: true },
          { kind: 'error', id: 'e1', message: '旧错误', retryable: true },
        ],
        records: [],
        episodes: ['ep-old'],
      }),
    )

    const session = new AgentSession('canvas-legacy', storage)
    expect(session.events().map((event) => event.kind)).toEqual([
      'user',
      'assistant',
      'error',
      'episode',
    ])
    expect(storage.getItem('ac::agent::thread::v1::canvas-legacy')).toBeNull()
    expect(storage.getItem(agentSessionStorageKey('canvas-legacy'))).not.toBeNull()
  })

  it('工具调用在 turn 结束前就落盘, 刷新后可作为中断记录恢复', () => {
    const session = new AgentSession('canvas-durable', storage)
    const recorder = new SessionRecorder(session)
    recorder.onEvent({ kind: 'turn-started', turnId: 't1', input: '查图' })
    recorder.onEvent({
      kind: 'tool-started',
      turnId: 't1',
      episode: 'ep-1',
      call: { callId: 'c1', toolName: 'web_search', input: { queries: ['x'] } },
    })
    // 不发送 turn-finished, 模拟刷新/崩溃

    const restored = new AgentSession('canvas-durable', storage)
    expect(restored.events().map((event) => event.kind)).toEqual(['user', 'tool-call'])
    expect(deriveSessionView(restored.events()).records[0]?.status).toBe('failure')
  })

  it('损坏的 session 数据回退为空, 不崩溃', () => {
    storage.setItem(agentSessionStorageKey('broken'), '{bad')
    expect(new AgentSession('broken', storage).events()).toEqual([])
  })

  it('deriveSessionView 从事件派生消息、执行记录和 episode', () => {
    const session = new AgentSession('canvas-view', storage)
    session.append({ kind: 'user', turnId: 't1', text: '画图' })
    session.append({ kind: 'episode', turnId: 't1', episode: 'ep-1' })
    session.append({
      kind: 'tool-call',
      turnId: 't1',
      episode: 'ep-1',
      call: { callId: 'c1', toolName: 'create_elements', input: {} },
    })
    session.append({
      kind: 'tool-result',
      turnId: 't1',
      call: { callId: 'c1', toolName: 'create_elements', input: {} },
      result: {
        ok: true,
        toolName: 'create_elements',
        callId: 'c1',
        affectedIds: ['e1'],
        transaction: {
          id: 'tx1',
          origin: 'agent',
          actorId: 'agent-main',
          episode: 'ep-1',
          hlc: { physical: 1, counter: 1 },
          operations: [],
        },
        summary: '已创建 1 个元素',
      },
    })
    session.append({ kind: 'assistant', turnId: 't1', text: '完成' })

    const view = deriveSessionView(session.events())
    expect(view.entries.map((entry) => entry.kind)).toEqual(['user', 'agent-text'])
    expect(view.records).toHaveLength(1)
    expect(view.records[0]?.status).toBe('success')
    expect(view.episodes).toEqual(['ep-1'])
  })

  it('buildSessionHistory 生成 provider 可用的 assistant toolCalls + tool result', () => {
    const session = new AgentSession('canvas-history', storage)
    session.append({ kind: 'user', turnId: 't1', text: '画图' })
    session.append({ kind: 'assistant', turnId: 't1', text: '我来创建。' })
    session.append({
      kind: 'tool-call',
      turnId: 't1',
      episode: 'ep-1',
      call: { callId: 'c1', toolName: 'create_elements', input: { elements: [] } },
    })
    session.append({
      kind: 'tool-result',
      turnId: 't1',
      call: { callId: 'c1', toolName: 'create_elements', input: { elements: [] } },
      result: {
        ok: true,
        toolName: 'create_elements',
        callId: 'c1',
        affectedIds: ['e1'],
        transaction: {
          id: 'tx1',
          origin: 'agent',
          actorId: 'agent-main',
          episode: 'ep-1',
          hlc: { physical: 1, counter: 1 },
          operations: [],
        },
        summary: '已创建 1 个元素',
      },
    })

    const history = buildSessionHistory(session.events())
    expect(history[0]).toEqual({ role: 'user', content: '画图' })
    expect(history[1]).toMatchObject({
      role: 'assistant',
      content: '我来创建。',
      toolCalls: [{ callId: 'c1', toolName: 'create_elements' }],
    })
    expect(history[2]).toMatchObject({ role: 'tool', toolCallId: 'c1' })
  })

  it('超过 1000 条时从 user 事件/新 turn 边界截断', () => {
    const session = new AgentSession('canvas-trim', storage)
    for (let index = 0; index < 500; index += 1) {
      session.append({ kind: 'user', turnId: `t${index}`, text: `u${index}` })
      session.append({ kind: 'turn', turnId: `t${index}`, status: 'finished' })
    }
    session.append({ kind: 'user', turnId: 'tail', text: 'tail' })
    expect(session.events().length).toBeLessThanOrEqual(1000)
    expect(session.events()[0]?.kind).toBe('user')
  })

  it('recoverInterruptedTurns 把 open turn 持久化为 interrupted', () => {
    const session = new AgentSession('canvas-interrupted', storage)
    const recorder = new SessionRecorder(session)
    recorder.onEvent({ kind: 'turn-started', turnId: 't1', input: '执行中刷新' })
    recorder.onEvent({
      kind: 'tool-started',
      turnId: 't1',
      episode: 'ep-1',
      call: { callId: 'c1', toolName: 'create_elements', input: {} },
    })
    session.flush()

    const restored = new AgentSession('canvas-interrupted', storage)
    restored.recoverInterruptedTurns()
    const turn = restored.events().find((event) => event.kind === 'turn')
    expect(turn).toMatchObject({ kind: 'turn', turnId: 't1', status: 'interrupted' })
    // 再次载入不应重复追加
    const again = new AgentSession('canvas-interrupted', storage)
    again.recoverInterruptedTurns()
    expect(again.events().filter((event) => event.kind === 'turn')).toHaveLength(1)
    expect(latestTurnError(deriveSessionView(again.events()).entries)).toMatchObject({
      turnId: 't1',
      message: '上次生成已中断，本轮已应用 0 个事务。',
      retryable: true,
    })
  })

  it('首份快照前刷新也能恢复选区，旧轮和后续快照不得覆盖本次选择', () => {
    const session = new AgentSession('selected', storage)
    session.append({ kind: 'user', turnId: 'old', text: '之前的指令' })
    session.append({ kind: 'selection', turnId: 'old', selectedIds: ['unrelated'] })
    const recorder = new SessionRecorder(session, () => ['node'])
    recorder.onEvent({ kind: 'turn-started', turnId: 'current', input: '删除指定关联线' })
    const restored = new AgentSession('selected', storage)
    restored.recoverInterruptedTurns()
    const view = deriveSessionView(restored.events())
    expect(view.entries.map((entry) => entry.kind)).toEqual(['user', 'user', 'error'])
    expect(latestTurnError(view.entries)?.turnId).toBe('current')
    restored.append({
      kind: 'context',
      turnId: 'current',
      text: '',
      hash: '1',
      selectedIds: ['other'],
      elementCount: 2,
      estimatedChars: 0,
      estimatedTokens: 0,
    })
    restored.append({ kind: 'user', isSteer: true, turnId: 'current', text: '更正一下' })
    expect(retrySelection(restored.events())).toEqual({ ids: ['node'], missing: false })
    expect(restored.surfaceEvents().map((event) => event.kind)).toEqual(['user', 'user', 'user'])
    const retry = new SessionRecorder(restored, () => ['node', 'new'])
    retry.onEvent({ kind: 'turn-started', turnId: 'retry', input: '删除指定关联线', retry: true })
    const again = new AgentSession('selected', storage)
    again.recoverInterruptedTurns()
    expect(latestTurnError(deriveSessionView(again.events()).entries)?.turnId).toBe('retry')
    expect(retrySelection(again.events()).ids).toEqual(['node', 'new'])
  })

  it('tool output 进入下一轮 provider history, 不只保留 summary', () => {
    const session = new AgentSession('canvas-output', storage)
    session.append({ kind: 'user', turnId: 't1', text: '搜图' })
    session.append({
      kind: 'tool-call',
      turnId: 't1',
      episode: 'ep-1',
      call: { callId: 'c1', toolName: 'web_search', input: {} },
    })
    session.append({
      kind: 'tool-result',
      turnId: 't1',
      call: { callId: 'c1', toolName: 'web_search', input: {} },
      result: {
        ok: true,
        toolName: 'web_search',
        callId: 'c1',
        affectedIds: [],
        summary: '找到 1 张图',
        output: { images: [{ url: 'https://cdn.example.com/a.jpg' }] },
      },
    })
    const history = buildSessionHistory(session.events())
    const tool = history.find((message) => message.role === 'tool')
    expect(tool?.content).toContain('cdn.example.com/a.jpg')
  })

  it('只保留最近 20 份 context 全文, 避免 localStorage 被 system prompt 撑爆', () => {
    const session = new AgentSession('canvas-context-cap', storage)
    for (let index = 0; index < 25; index += 1) {
      session.append({
        kind: 'context',
        turnId: `t-${index}`,
        text: `ctx-${index}`,
        hash: `h-${index}`,
        selectedIds: [],
        elementCount: 0,
        estimatedChars: 6,
        estimatedTokens: 2,
      })
    }

    const contexts = session.events().filter((event) => event.kind === 'context')
    expect(contexts).toHaveLength(25)
    expect(contexts[0]?.kind).toBe('context')
    if (contexts[0]?.kind === 'context') expect(contexts[0].text).toBe('')
    const last = contexts.at(-1)
    expect(last?.kind).toBe('context')
    if (last?.kind === 'context') expect(last.text).toBe('ctx-24')
  })

  it('compaction checkpoint 会 shadow 旧事件并进入后续 provider history', () => {
    const session = new AgentSession('canvas-checkpoint', storage)
    session.append({ kind: 'user', turnId: 't1', text: '旧问题' })
    session.append({ kind: 'assistant', turnId: 't1', text: '旧回答' })
    session.append({ kind: 'user', turnId: 't2', text: '当前问题' })

    new SessionRecorder(session).onEvent({
      kind: 'compaction',
      turnId: 't2',
      summary: '旧对话摘要',
      compactedMessages: 2,
      tokensBefore: 5000,
      tokensAfter: 1000,
    })
    session.append({ kind: 'assistant', turnId: 't2', text: '当前回答' })

    const history = buildSessionHistory(session.events())
    expect(history[0]?.role).toBe('user')
    expect(history[0]?.content).toContain('<compacted-summary>')
    expect(history[0]?.content).toContain('旧对话摘要')
    expect(history.some((message) => message.content === '旧问题')).toBe(false)
    expect(history.some((message) => message.content === '当前问题')).toBe(true)
    expect(history.some((message) => message.content === '当前回答')).toBe(true)
  })

  it('compaction checkpoint 插入旧范围位置, surface 从 checkpoint 开始', () => {
    const session = new AgentSession('canvas-surface', storage)
    session.append({ kind: 'user', turnId: 't1', text: '旧问题' })
    session.append({ kind: 'assistant', turnId: 't1', text: '旧回答' })
    session.append({ kind: 'user', turnId: 't2', text: '当前问题' })

    new SessionRecorder(session).onEvent({
      kind: 'compaction',
      turnId: 't2',
      summary: 'surface checkpoint',
      compactedMessages: 2,
      tokensBefore: 4000,
      tokensAfter: 800,
    })

    const surface = session.surfaceEvents()
    expect(surface.map((event) => event.kind)).toEqual(['compaction', 'user'])
    expect(surface[1]?.kind).toBe('user')
    if (surface[1]?.kind === 'user') expect(surface[1].text).toBe('当前问题')

    session.flush()
    const reloaded = new AgentSession('canvas-surface', storage)
    expect(reloaded.surfaceEvents().map((event) => event.kind)).toEqual(['compaction', 'user'])
  })

  it('SessionRecorder 不为重试轮重复写 user 事件', () => {
    const storage = new TestStorage()
    const session = new AgentSession('retry', storage)
    const recorder = new SessionRecorder(session)

    recorder.onEvent({ kind: 'turn-started', turnId: 't1', input: '画个流程图' })
    recorder.onEvent({ kind: 'turn-aborted', turnId: 't1' })
    // 重试沿用同一输入:只该有新 turn,不该有第二条 user
    recorder.onEvent({ kind: 'turn-started', turnId: 't2', input: '画个流程图', retry: true })
    recorder.onEvent({ kind: 'turn-finished', turnId: 't2' })

    const users = session.events().filter((event) => event.kind === 'user')
    expect(users).toHaveLength(1)
    expect(
      session
        .events()
        .filter((event) => event.turnId === 't2')
        .some((e) => e.kind === 'user'),
    ).toBe(false)
  })

  it('SessionRecorder 把 compaction 事件写入 session', () => {
    const session = new AgentSession('canvas-compaction', storage)
    session.append({ kind: 'user', turnId: 't-old', text: '旧轮输入' })
    session.append({ kind: 'assistant', turnId: 't-old', text: '旧轮回答' })
    session.append({ kind: 'user', turnId: 't-compact', text: '当前输入' })
    new SessionRecorder(session).onEvent({
      kind: 'compaction',
      turnId: 't-compact',
      summary: '旧对话摘要',
      compactedMessages: 12,
      tokensBefore: 4000,
      tokensAfter: 900,
    })

    const event = session.events().find((entry) => entry.kind === 'compaction')
    expect(event?.kind).toBe('compaction')
    if (event?.kind === 'compaction') {
      expect(event.summary).toBe('旧对话摘要')
      expect(event.tokensBefore).toBe(4000)
    }
  })

  it('clear 删除指定画布的日志', () => {
    const session = new AgentSession('canvas-clear', storage)
    session.append({ kind: 'user', turnId: 't1', text: '删除' })
    session.flush()
    session.clear()
    expect(storage.getItem(agentSessionStorageKey('canvas-clear'))).toBeNull()
    expect(session.events()).toEqual([])
    clearSessionEvents('canvas-clear', storage)
  })

  it('canvas 撤销观察进入 surface 与 provider history', () => {
    const session = new AgentSession('canvas-observation', storage)
    session.append({ kind: 'user', turnId: 't1', text: '创建元素' })
    session.append({
      kind: 'canvas',
      turnId: 'canvas-undo',
      action: 'undo',
      text: '用户撤销了上一次画布操作',
    })

    const surface = session.surfaceEvents()
    expect(surface.some((event) => event.kind === 'canvas')).toBe(true)
    const history = buildSessionHistory(surface)
    expect(history.some((message) => message.content.includes('画布操作'))).toBe(true)
  })

  it('buildSessionHistory 为缺失结果的 tool-call 补一条失败结果(provider 需要成对)', () => {
    const session = new AgentSession('canvas-unpaired', storage)
    session.append({ kind: 'user', turnId: 't1', text: '画图' })
    session.append({ kind: 'assistant', turnId: 't1', text: '我来创建。' })
    session.append({
      kind: 'tool-call',
      turnId: 't1',
      episode: 'ep-1',
      call: { callId: 'c1', toolName: 'create_elements', input: { elements: [] } },
    })
    session.append({ kind: 'user', turnId: 't2', text: '继续' })

    const history = buildSessionHistory(session.events())
    expect(history.filter((message) => message.role === 'tool')).toHaveLength(1)
    expect(history[2]).toMatchObject({ role: 'tool', toolCallId: 'c1', isError: true })
    expect(history.at(-1)).toEqual({ role: 'user', content: '继续' })
  })

  it('加载时丢弃 payload 不合法的历史事件', () => {
    const events = [
      { id: 'e1', turnId: 't1', at: 1, kind: 'user', text: '正常' },
      // 缺 result 的 tool-result 会让 derive/buildHistory 抛错
      {
        id: 'e2',
        turnId: 't1',
        at: 2,
        kind: 'tool-result',
        call: { callId: 'c', toolName: 'x', input: {} },
      },
      { id: 'e3', turnId: 't1', at: 3, kind: 'context' },
      { id: 'e4', turnId: 't1', at: 4, kind: 'episode', episode: 'ep-1' },
      { id: 'e5', turnId: 't1', at: 5, kind: 'selection', selectedIds: [123, ''] },
    ]
    storage.setItem(agentSessionStorageKey('canvas-bad-payload'), JSON.stringify(events))

    const session = new AgentSession('canvas-bad-payload', storage)
    expect(session.events().map((event) => event.kind)).toEqual(['user', 'episode'])
  })

  it('写入失败时保留 dirty, 下次 flush 重试而不是丢掉事件', () => {
    let failing = true
    const base = storage
    const flaky: Storage = {
      get length() {
        return base.length
      },
      clear: () => base.clear(),
      getItem: (key) => base.getItem(key),
      key: (index) => base.key(index),
      setItem: (key, value) => {
        if (failing) throw new Error('QuotaExceededError')
        base.setItem(key, value)
      },
      removeItem: (key) => base.removeItem(key),
    }

    const session = new AgentSession('canvas-quota', flaky)
    session.append({ kind: 'user', turnId: 't1', text: '你好' })
    session.flush()
    expect(flaky.getItem(agentSessionStorageKey('canvas-quota'))).toBeNull()

    failing = false
    session.flush()
    expect(flaky.getItem(agentSessionStorageKey('canvas-quota'))).not.toBeNull()
  })
})
