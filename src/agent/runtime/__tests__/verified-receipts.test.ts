/**
 * 解耦版 EditReceipt、显式 Ask 只读物理权限与思维导图结构化超限回执验证。
 */

import { describe, expect, it } from 'vitest'
import { createCanvasStore } from '../../../canvas/store'
import { createAppAssembly } from '../../../app/assembly'
import { MAX_MINDMAP_TOTAL_NODES } from '../../../canvas/layout/validate'
import { createEmptyCanvasDocument, type CanvasDocument } from '../../../shared/element'
import type { AttributedTransaction } from '../../../shared/transaction'
import { isReadOnlyToolName } from '../../../tools/read-only'
import { AgentHarness } from '../../harness'
import { EditReceipt } from '../../quality/edit-receipt'
import {
  createAnthropicProvider,
  createOpenAICompatibleProvider,
  parseCanvasWriteMode,
  type ProviderRuntime,
} from '..'

function makeText(id: string, text: string, x = 0, y = 0) {
  return {
    id,
    type: 'text' as const,
    text,
    position: { x, y },
    size: { width: 160, height: 64 },
    style: {},
  }
}

function makeAgentTx(
  id: string,
  episode: string,
  operations: AttributedTransaction['operations'],
): AttributedTransaction {
  return {
    id,
    origin: 'agent',
    actorId: 'agent-main',
    episode,
    hlc: { physical: 1_700_000_000_000, counter: 1 },
    operations,
  }
}

describe('EditReceipt 纯事务事实核对器（零正则覆写）', () => {
  it('finish() 永远原样保留回复正文，同步记录新增/原位修改/重连/删除原件的客观差异', () => {
    const store = createCanvasStore()
    store.applyTransaction({
      id: 'seed',
      origin: 'user',
      actorId: 'human',
      episode: 'seed',
      hlc: { physical: 1, counter: 1 },
      operations: [
        { kind: 'create', element: makeText('n1', '旧标题', 0, 0) },
        { kind: 'create', element: makeText('n2', '待删除节点', 220, 0) },
      ],
    })
    const receipt = new EditReceipt({ read: () => store.getDocument(), episode: 'ep-1' })

    const tx = makeAgentTx('tx-1', 'ep-1', [
      { kind: 'update', elementId: 'n1', patch: { text: '新标题' } },
      { kind: 'delete', elementId: 'n2' },
      { kind: 'create', element: makeText('n3', '新增卡片', 440, 0) },
    ])
    const applied = store.applyTransaction(tx)
    receipt.captureCommit(tx, applied.affectedIds)
    receipt.record({
      ok: true,
      callId: 'c1',
      toolName: 'update_elements',
      affectedIds: applied.affectedIds,
      transaction: tx,
    })

    const reply = '已经帮你完成三项调整，顺便补充了下一步建议。'
    const result = receipt.finish(reply)
    expect(result.text).toBe(reply)
    expect(result.appendix).toBeUndefined()
    expect(result.summary.changed).toBe(true)
    expect(result.summary.changes).toEqual([
      '原位修改「旧标题」为「新标题」',
      '删除原件「待删除节点」',
      '新增「新增卡片」',
    ])
    expect(result.summary.hasUnverifiedWrite).toBe(false)
    expect(result.summary.hasWriteFailure).toBe(false)
  })

  it('先创建后同轮删除净变化为零时，客观标记 changed=false 且不编造改动项', () => {
    const store = createCanvasStore()
    const receipt = new EditReceipt({ read: () => store.getDocument(), episode: 'ep-net0' })
    const tx1 = makeAgentTx('tx-add', 'ep-net0', [
      { kind: 'create', element: makeText('tmp-1', '临时节点') },
    ])
    const a1 = store.applyTransaction(tx1)
    receipt.captureCommit(tx1, a1.affectedIds)
    receipt.record({
      ok: true,
      callId: 'c1',
      toolName: 'create_elements',
      affectedIds: a1.affectedIds,
      transaction: tx1,
    })

    const tx2 = makeAgentTx('tx-del', 'ep-net0', [{ kind: 'delete', elementId: 'tmp-1' }])
    const a2 = store.applyTransaction(tx2)
    receipt.captureCommit(tx2, a2.affectedIds)
    receipt.record({
      ok: true,
      callId: 'c2',
      toolName: 'delete_elements',
      affectedIds: a2.affectedIds,
      transaction: tx2,
    })

    const result = receipt.finish('临时草稿已清理。')
    expect(result.text).toBe('临时草稿已清理。')
    expect(result.summary.changed).toBe(false)
    expect(result.summary.changes).toEqual([])
  })

  it('思维导图触发结构化 mindmapOverflow 时，通过 appendix 补充节点上限提示且不抹掉正文', () => {
    const doc: CanvasDocument = createEmptyCanvasDocument({ id: 'mm-doc' })
    const receipt = new EditReceipt({ read: () => doc, episode: 'ep-mm' })
    receipt.record({
      ok: false,
      callId: 'mm-1',
      toolName: 'create_scene',
      code: 'invalid_params',
      message: '思维导图分支节点超过上限',
      mindmapOverflow: { title: '大纲导图', count: MAX_MINDMAP_TOTAL_NODES + 5 },
    } as never)

    expect(receipt.hasRejectedMindmap).toBe(true)
    const result = receipt.finish('当前分支较多，建议先拆分主题。')
    expect(result.text).toBe('当前分支较多，建议先拆分主题。')
    expect(result.appendix).toContain('大纲导图')
    expect(result.appendix).toContain(String(MAX_MINDMAP_TOTAL_NODES))
    expect(result.summary.mindmapOverflowNotices).toHaveLength(1)
  })

  it('readOnly=true 或 revokeWrites() 时 canApply 严格拒绝 Agent 事务，允许用户事务', () => {
    const doc = createEmptyCanvasDocument({ id: 'ro-doc' })
    const roReceipt = new EditReceipt({ read: () => doc, episode: 'ep-ro', readOnly: true })
    const agentTx = makeAgentTx('tx-a', 'ep-ro', [
      { kind: 'create', element: makeText('a', '越权') },
    ])
    const userTx: AttributedTransaction = { ...agentTx, origin: 'user', actorId: 'human' }
    expect(roReceipt.canApply(agentTx)).toBe(false)
    expect(roReceipt.canApply(userTx)).toBe(true)

    const editReceipt = new EditReceipt({ read: () => doc, episode: 'ep-rw', readOnly: false })
    const rwTx = makeAgentTx('tx-rw', 'ep-rw', [{ kind: 'create', element: makeText('b', '正常') }])
    expect(editReceipt.canApply(rwTx)).toBe(true)
    editReceipt.revokeWrites()
    expect(editReceipt.canApply(rwTx)).toBe(false)
  })

  it('画布切换后 summarize() 标记 canvasSwitched=true 且 settle() 提示未在原画布核对', () => {
    let current = createEmptyCanvasDocument({ id: 'doc-a' })
    const receipt = new EditReceipt({ read: () => current, episode: 'ep-switch' })
    const tx = makeAgentTx('tx-s', 'ep-switch', [{ kind: 'create', element: makeText('a', '卡') }])
    current = { ...current, elements: { a: makeText('a', '卡') } }
    receipt.captureCommit(tx, ['a'], current)
    current = createEmptyCanvasDocument({ id: 'doc-b' })
    expect(receipt.summarize().canvasSwitched).toBe(true)
    expect(receipt.settle()).toContain('画布已切换')
  })
})

describe('Ask 只读权限模式三道物理防线（OpenAI / Anthropic / Mock）', () => {
  it('parseCanvasWriteMode 仅接受 ask，未知值安全回落为 edit', () => {
    expect(parseCanvasWriteMode('ask')).toBe('ask')
    expect(parseCanvasWriteMode('edit')).toBe('edit')
    expect(parseCanvasWriteMode('invalid')).toBe('edit')
    expect(parseCanvasWriteMode(undefined)).toBe('edit')
  })

  it('OpenAI 协议在 Ask 只读模式下物理裁剪写工具，只下发只读工具白名单', async () => {
    const store = createCanvasStore()
    let sentTools: string[] = []
    const { panelDeps } = createAppAssembly(store, {
      writeMode: 'ask',
      runtimeProvider: createOpenAICompatibleProvider({
        fetchImpl: async (_url, init) => {
          const payload = JSON.parse(String(init?.body ?? '{}')) as {
            tools?: Array<{ function?: { name?: string } }>
          }
          sentTools = (payload.tools ?? [])
            .map((t) => t.function?.name)
            .filter((n): n is string => Boolean(n))
          return new Response(
            'data: ' +
              JSON.stringify({ choices: [{ delta: { content: '仅回答当前画布结构。' } }] }) +
              '\n\ndata: [DONE]\n\n',
            { headers: { 'content-type': 'text/event-stream' } },
          )
        },
      }),
    })
    const harness = new AgentHarness(panelDeps)
    let reply = ''
    for await (const ev of harness.send('把所有节点删除并重画')) {
      if (ev.kind === 'text-delta') reply += ev.text
    }
    expect(sentTools.length).toBeGreaterThan(0)
    expect(sentTools.every((name) => isReadOnlyToolName(name))).toBe(true)
    expect(sentTools).not.toContain('create_elements')
    expect(sentTools).not.toContain('delete_elements')
    expect(reply).toBe('仅回答当前画布结构。')
    expect((panelDeps.runtime as ProviderRuntime).lastReceiptSummary?.changed).toBe(false)
    expect(store.getSnapshot().transactions).toHaveLength(0)
  })

  it('Anthropic 协议在 Ask 只读模式下同样物理裁剪写工具且实时流式输出正文', async () => {
    const store = createCanvasStore()
    let sentTools: string[] = []
    const { panelDeps } = createAppAssembly(store, {
      writeMode: 'ask',
      runtimeProvider: createAnthropicProvider({
        fetchImpl: async (_url, init) => {
          const payload = JSON.parse(String(init?.body ?? '{}')) as {
            tools?: Array<{ name?: string }>
          }
          sentTools = (payload.tools ?? [])
            .map((t) => t.name)
            .filter((n): n is string => Boolean(n))
          const sse = [
            'event: content_block_start',
            'data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}',
            '',
            'event: content_block_delta',
            'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"只读分析结果。"}}',
            '',
            'event: message_stop',
            'data: {"type":"message_stop"}',
            '',
          ].join('\n')
          return new Response(sse, { headers: { 'content-type': 'text/event-stream' } })
        },
      }),
    })
    const harness = new AgentHarness(panelDeps)
    const deltas: string[] = []
    for await (const ev of harness.send('总结当前架构并重写画布')) {
      if (ev.kind === 'text-delta') deltas.push(ev.text)
    }
    expect(sentTools.length).toBeGreaterThan(0)
    expect(sentTools.every((name) => isReadOnlyToolName(name))).toBe(true)
    expect(deltas.join('')).toBe('只读分析结果。')
    expect(store.getSnapshot().transactions).toHaveLength(0)
  })

  it('Mock 模式开启 Ask 只读后阻止创建示例流程图并保持零写入', async () => {
    const store = createCanvasStore()
    const { panelDeps } = createAppAssembly(store, { writeMode: 'ask' })
    const harness = new AgentHarness(panelDeps)
    let reply = ''
    for await (const ev of harness.send('生成示例流程图')) {
      if (ev.kind === 'text-delta') reply += ev.text
    }
    expect(Object.keys(store.getDocument().elements)).toHaveLength(0)
    expect(store.getSnapshot().transactions).toHaveLength(0)
    expect(reply).toContain('Ask 只读')
  })
})
