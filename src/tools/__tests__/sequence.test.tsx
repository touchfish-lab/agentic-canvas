import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { useCanvasUndo } from '../../app/useCanvasUndo'
import { createAppAssembly } from '../../app/assembly'
import { buildCanvasContext } from '../../agent/context/build'
import { AgentHarness } from '../../agent/harness'
import { createOpenAICompatibleProvider } from '../../agent/runtime'
import { deserializeCanvasDocument, serializeCanvasDocument } from '../../shared/element'
import { layoutSequence } from '../../canvas/layout/sequence'
import { attachSceneId, buildSceneElement } from '../../canvas/layout/scene'
import { createCanvasStore } from '../../canvas/store'
import {
  buildConnectorElement,
  buildTextElement,
  buildUserCreateTransaction,
  buildUserUpdateTransaction,
} from '../../canvas/interactions/userTransactions'
import { sceneFrameMoveElements } from '../../canvas/renderer/sceneFrame'
import { login, refresh } from './sequence-fixture'

afterEach(cleanup)

async function setup() {
  const store = createCanvasStore()
  const { panelDeps } = createAppAssembly(store)
  const created = await panelDeps.executeTool(
    { toolName: 'create_scene', callId: 'login', input: login },
    'first',
  )
  if (!created.ok) throw new Error(created.message)
  const scene = Object.values(store.getDocument().elements).find((el) => el.type === 'scene')!
  const append = {
    toolName: 'reflow_scene',
    callId: 'refresh',
    input: { sceneId: scene.id, appendMessages: refresh },
  }
  return { store, scene, panelDeps, append }
}

describe('时序场景的真实事务', () => {
  it('首轮和追加消息仅展示一次步骤序号，保留正文中的小数和版本号', async () => {
    const store = createCanvasStore()
    const { panelDeps } = createAppAssembly(store)
    const texts = [
      '① 发起登录',
      '2. 生成挑战码',
      '3.5 秒后返回',
      '4.0.1 版客户端',
      '4. 写入 5. Redis 并签发令牌',
    ]
    const messages = login.messages
      .slice(0, 5)
      .map((message, i) => ({ ...message, text: texts[i] }))
    const created = await panelDeps.executeTool(
      { toolName: 'create_scene', callId: 'create', input: { ...login, messages } },
      'login',
    )
    if (!created.ok) throw new Error(created.message)
    const sceneId = created.affectedIds.at(-1)!
    const appendMessages = [{ ...refresh[1], text: '① 抢刷新锁 SET NX，单飞只开一扇门' }]
    const result = await panelDeps.executeTool(
      { toolName: 'reflow_scene', callId: 'append', input: { sceneId, appendMessages } },
      'refresh',
    )
    if (!result.ok) throw new Error(result.message)
    const arrows = Object.values(store.getDocument().elements).flatMap((el) =>
      el.type === 'connector' && el.text ? [el.text] : [],
    )
    expect(arrows).toEqual([
      '1. 发起登录',
      '2. 生成挑战码',
      '3. 3.5 秒后返回',
      '4. 4.0.1 版客户端',
      '5. 写入 Redis 并签发令牌',
      '6. 抢刷新锁 SET NX，单飞只开一扇门',
    ])
  })

  it('窄列历史场景按已有列距追加，过宽时指出新增步骤并拒绝整批写入', async () => {
    const store = createCanvasStore()
    const children = attachSceneId(layoutSequence(login, 248).elements, 'legacy')
    const scene = buildSceneElement(login, 'legacy', children)
    store.applyTransaction(buildUserCreateTransaction([...children, scene]))
    const { panelDeps } = createAppAssembly(store)
    const before = store.getDocument()
    const call = {
      toolName: 'reflow_scene',
      callId: 'append',
      input: {
        sceneId: scene.id,
        appendMessages: [refresh[0], { ...refresh[1], text: '抢刷新锁 SET NX，单飞只开一扇门' }],
      },
    }
    expect(await panelDeps.executeTool(call, 'append')).toMatchObject({
      ok: false,
      path: '/appendMessages/1/text',
      message: expect.stringContaining('第 10 步'),
    })
    expect(store.getDocument()).toBe(before)
    const run = await panelDeps.executeTool(
      { ...call, input: { sceneId: scene.id, appendMessages: refresh } },
      'retry',
    )
    if (!run.ok) throw new Error(run.message)
    expect(store.getDocument().elements[scene.id].size.width).toBe(scene.size.width)
  })

  it('追问并发异常分支时，错误泳道调用在写入前纠正为同场景追加', async () => {
    const { store, scene, append } = await setup()
    const context = buildCanvasContext(store, { maxChars: 4000 })
    expect(context.summary.sequence).toEqual({
      sceneId: scene.id,
      participants: login.participants,
      messageCount: 8,
    })
    const attempted = {
      toolName: 'create_elements',
      callId: 'swimlane',
      input: {
        layout: 'swimlane',
        elements: login.participants.map((text, i) => ({
          kind: 'text',
          tempId: 'role-' + i,
          text,
        })),
      },
    }
    const calls = [attempted, append]
    const requests: Array<{ messages: Array<{ content: string }> }> = []
    const runtimeProvider = createOpenAICompatibleProvider({
      fetchImpl: async (_, init) => {
        requests.push(JSON.parse(String(init.body)))
        const call = calls.shift()
        const delta = call
          ? {
              tool_calls: [
                {
                  index: 0,
                  id: call.callId,
                  function: { name: call.toolName, arguments: JSON.stringify(call.input) },
                },
              ],
            }
          : { content: '已追加' }
        return new Response(
          'data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\ndata: [DONE]\n\n',
          { headers: { 'content-type': 'text/event-stream' } },
        )
      },
    })
    const { panelDeps } = createAppAssembly(store, { runtimeProvider })
    const harness = new AgentHarness(panelDeps)
    const results = []
    for await (const event of harness.send(
      '补充并发请求时 Access Token 过期触发 Refresh Token 刷新锁竞争（单飞 Single-Flight 合并刷新）的异常处理分支，保持各角色纵列对齐清晰。',
    )) {
      if (event.kind === 'tool-finished') results.push(event.result.ok)
    }
    expect(results).toEqual([false, true])
    expect(requests[1].messages.at(-1)?.content).toContain('reflow_scene')
    expect(requests[1].messages.at(-1)?.content).toContain(scene.id)
    expect(requests[1].messages.at(-1)?.content).toContain('appendMessages')
    const after = store.getDocument()
    expect(after.elements[scene.id]).toMatchObject({
      spec: { messages: [...login.messages, ...refresh] },
    })
    expect(
      Object.values(after.elements).every((el) => el.sceneId === scene.id || el.id === scene.id),
    ).toBe(true)
    expect(panelDeps.guardToolCall!(attempted, '补充一张独立泳道图，和时序图对比', 0).ok).toBe(true)
    expect(panelDeps.guardToolCall!(attempted, '给时序图补充便签', 0).ok).toBe(true)
    store.applyTransaction(buildUserCreateTransaction([{ ...scene, id: 'second' }]))
    expect(panelDeps.guardToolCall!(attempted, '给时序图追加消息', 0).ok).toBe(true)
  })

  it('首条消息的标签区域已有卡片时，试算和创建都拒绝覆盖', async () => {
    const store = createCanvasStore()
    const { panelDeps } = createAppAssembly(store)
    const arrow = layoutSequence(login).rows[0][2]
    const note = {
      ...buildTextElement(
        { x: arrow.position.x + arrow.size.width / 2 - 40, y: arrow.position.y - 20 },
        '既有便签',
      ),
      size: { width: 80, height: 25 },
    }
    store.applyTransaction(buildUserCreateTransaction([note]))
    const before = store.getDocument()
    const call = { toolName: 'create_scene', callId: 'new', input: login }
    const plan = await panelDeps.dryRunTool!(call, 'first')
    if (plan.kind !== 'error') throw new Error('应拒绝覆盖')
    expect(plan.error.message).toContain(note.id)
    expect(await panelDeps.executeTool(call, 'first')).toEqual(plan.error)
    expect(store.getDocument()).toBe(before)
  })

  it('整框平移、持久化恢复后保存消息，原地重排且保留外部连线，支持继续追加和撤销', async () => {
    const { store, scene, panelDeps, append } = await setup()
    const children = sceneFrameMoveElements(store.getDocument().elements, scene.id)
    const role = children.find((el) => el.type === 'shape' && el.text === login.participants[0])!
    const offset = { x: 2400.25, y: 180.75 }
    const translated = (el: typeof role) => ({
      x: el.position.x + offset.x,
      y: el.position.y + offset.y,
    })
    store.applyTransaction(
      buildUserUpdateTransaction(
        children.map((el) => ({ elementId: el.id, patch: { position: translated(el) } })),
      ),
    )
    const note = buildTextElement({ x: 1900, y: 400 }, '外部引用')
    const edge = buildConnectorElement(note, store.getDocument().elements[role.id], 'right', 'left')
    // 重新接线后旧 sceneId 仍在，撤销重排时也要恢复这份原始归属。
    store.applyTransaction(buildUserCreateTransaction([note, { ...edge, sceneId: scene.id }]))
    const saved = deserializeCanvasDocument(serializeCanvasDocument(store.getDocument()))
    if (!saved.ok) throw new Error(saved.error)
    store.reset(saved.document)
    const before = store.getDocument()
    const messages = [...login.messages]
    messages[0] = { ...messages[0], text: '发起浏览器无密码登录' }
    const spec = { ...login, title: '修改标题', messages }
    const call = { toolName: 'reflow_scene', callId: 'save', input: { sceneId: scene.id, spec } }
    const plan = await panelDeps.dryRunTool!(call, 'save')
    if (plan.kind !== 'plan') throw new Error(plan.error.message)
    expect(plan.plan.deletes.map((el) => el.id)).not.toContain(role.id)
    expect(plan.plan.updates).toContainEqual({
      id: edge.id,
      type: 'connector',
      data: { sceneId: '' },
    })
    expect(store.getDocument()).toBe(before)
    const { result } = renderHook(() => useCanvasUndo(store))
    await act(async () => {
      const edited = await panelDeps.executeTool(call, 'save')
      if (!edited.ok) throw new Error(edited.message)
    })
    const after = store.getDocument()
    expect(after.elements[scene.id]).toMatchObject({ position: translated(scene), spec })
    expect(after.elements[role.id]).toEqual(before.elements[role.id])
    expect(after.elements[edge.id]).toEqual(edge)
    expect(after.elements[note.id]).toEqual(note)
    act(() => result.current.undo())
    expect(store.getDocument().elements).toEqual(before.elements)
    act(() => result.current.redo())
    expect(store.getDocument().elements).toEqual(after.elements)
    await act(async () => {
      const run = await panelDeps.executeTool(append, 'append')
      if (!run.ok) throw new Error(run.message)
    })
    expect(store.getDocument().elements[edge.id]).toEqual(edge)
  })

  it('重排移除仍有外部连线的角色时整批拒绝', async () => {
    const { store, scene, panelDeps } = await setup()
    const role = Object.values(store.getDocument().elements).find(
      (el) => el.type === 'shape' && el.text === login.participants[0],
    )!
    const note = buildTextElement({ x: -350, y: 150 }, '外部引用')
    const edge = buildConnectorElement(role, note, 'left', 'right')
    store.applyTransaction(buildUserCreateTransaction([note, edge]))
    const before = store.getDocument()
    const participants = login.participants.slice(1)
    const messages = login.messages.filter(
      (m) => participants.includes(m.from) && participants.includes(m.to),
    )
    const call = {
      toolName: 'reflow_scene',
      callId: 'remove',
      input: { sceneId: scene.id, spec: { ...login, participants, messages } },
    }
    const plan = await panelDeps.dryRunTool!(call, 'remove')
    if (plan.kind !== 'error') throw new Error('应保护外部连线')
    expect(plan.error.message).toContain(edge.id)
    expect(await panelDeps.executeTool(call, 'remove')).toEqual(plan.error)
    expect(store.getDocument()).toBe(before)
  })

  it('追加时按扩展后的整框复核原有行内的独立卡片', async () => {
    const { store, scene, panelDeps, append } = await setup()
    const card = buildTextElement(
      { x: scene.position.x + 48, y: scene.position.y + 48 },
      '原框便签',
    )
    store.applyTransaction(buildUserCreateTransaction([card]))
    const before = store.getDocument()
    const preview = await panelDeps.dryRunTool!(append, 'append')
    if (preview.kind !== 'error') throw new Error('原框有独立卡片，应拒绝追加')
    expect(preview.error.message).toContain(card.id)
    expect(await panelDeps.executeTool(append, 'append')).toEqual(preview.error)
    expect(store.getDocument()).toBe(before)
  })

  it('追加消息时检查新增区域内的外部连线，冲突时保留原消息与生命线', async () => {
    const { store, scene, panelDeps, append } = await setup()
    const y = scene.position.y + scene.size.height + 40
    const left = buildTextElement({ x: -400, y }, '来源')
    const right = buildTextElement({ x: scene.position.x + scene.size.width + 100, y }, '去向')
    const edge = buildConnectorElement(left, right, 'right', 'left')
    store.applyTransaction(buildUserCreateTransaction([left, right, edge]))
    const before = store.getDocument()
    const plan = await panelDeps.dryRunTool!(append, 'append')
    if (plan.kind !== 'error') throw new Error('应拒绝穿过新增消息区的连线')
    expect(plan.error.message).toContain(edge.id)
    expect(await panelDeps.executeTool(append, 'append')).toEqual(plan.error)
    expect(store.getDocument()).toBe(before)
  })

  it('二轮仅延伸生命线和新增步骤，保留首轮及外部引用，支持整轮撤销和重做', async () => {
    const { store, scene, panelDeps, append } = await setup()
    const initial = Object.values(store.getDocument().elements)
    const role = initial.find((el) => el.type === 'shape' && el.text === login.participants[0])!
    const note = buildTextElement({ x: -300, y: 100 }, '参考')
    const edge = buildConnectorElement(note, role, 'right', 'left')
    store.applyTransaction(buildUserCreateTransaction([note, edge]))
    const before = store.getDocument()
    const plan = await panelDeps.dryRunTool!(append, 'second')
    if (plan.kind !== 'plan') throw new Error(plan.error.message)
    expect(plan.plan.deletes).toEqual([])
    expect(plan.plan.creates).toHaveLength(refresh.length * 3)
    expect(plan.plan.updates).toHaveLength(2 * login.participants.length + 1)
    expect(store.getDocument()).toBe(before)
    const { result } = renderHook(() => useCanvasUndo(store))
    await act(async () => {
      const run = await panelDeps.executeTool(append, 'second')
      if (!run.ok) throw new Error(run.message)
      expect(run.affectedIds).toHaveLength(plan.plan.updates.length + plan.plan.creates.length)
    })
    const after = store.getDocument()
    expect(after.elements[scene.id]).toMatchObject({
      spec: { messages: [...login.messages, ...refresh] },
    })
    const updated = new Set(plan.plan.updates.map((el) => el.id))
    for (const el of Object.values(before.elements))
      if (!updated.has(el.id)) expect(after.elements[el.id]).toEqual(el)
    expect(after.elements[edge.id]).toEqual(edge)
    act(() => result.current.undo())
    expect(store.getDocument().elements).toEqual(before.elements)
    act(() => result.current.redo())
    expect(store.getDocument().elements).toEqual(after.elements)
  })

  it('整框平移后沿用原列，连续追加两次从上次末尾继续编号', async () => {
    const { store, scene, panelDeps, append } = await setup()
    const offset = { x: 124.2, y: 78.1 }
    const children = sceneFrameMoveElements(store.getDocument().elements, scene.id)
    store.applyTransaction(
      buildUserUpdateTransaction(
        children.map((el) => ({
          elementId: el.id,
          patch: { position: { x: el.position.x + offset.x, y: el.position.y + offset.y } },
        })),
      ),
    )
    for (const [i, step] of refresh.slice(0, 2).entries()) {
      const run = await panelDeps.executeTool(
        { ...append, input: { sceneId: scene.id, appendMessages: [step] } },
        'extra' + i,
      )
      if (!run.ok) throw new Error(run.message)
      const nodes = store.getDocument().elements
      const arrow = nodes[run.affectedIds[2]]
      expect(arrow).toMatchObject({ type: 'connector', text: String(9 + i) + '. ' + step.text })
      if (arrow.type !== 'connector') throw new Error('缺少消息箭头')
      const source = nodes[arrow.fromId]
      const head = Object.values(nodes).find((el) => el.type === 'shape' && el.text === step.from)!
      expect(source.position.x + source.size.width / 2).toBeCloseTo(
        head.position.x + head.size.width / 2,
      )
    }
  })

  it.each([
    { participants: ['A', 'A'] },
    { messages: [{ from: '未定义', to: '未定义', text: '无效' }] },
    { messages: [{ from: login.participants[0], to: login.participants[0], text: '自连' }] },
    { messages: [] },
  ])('无效参数整批拒绝 %#', async (invalid) => {
    const store = createCanvasStore()
    const { panelDeps } = createAppAssembly(store)
    const call = { toolName: 'create_scene', callId: 'bad', input: { ...login, ...invalid } }
    const before = store.getDocument()
    const plan = await panelDeps.dryRunTool!(call, 'invalid')
    if (plan.kind !== 'error') throw new Error('应拒绝试算')
    if (invalid.messages?.[0]?.text === '自连') {
      expect(plan.error.message).toContain('第 1 步出现自调用')
      expect(plan.error.message).toContain('并入相邻消息')
    }
    expect(await panelDeps.executeTool(call, 'invalid')).toEqual(plan.error)
    expect(store.getDocument()).toBe(before)
  })

  it.each([
    { appendMessages: [] },
    { appendMessages: refresh, spec: login },
    { appendMessages: [{ ...refresh[1], text: '长消息'.repeat(8) }] },
    { appendMessages: [{ ...refresh[1], to: '未加入的角色' }] },
  ])('无效追加不影响原图 %#', async (input) => {
    const { store, scene, panelDeps, append } = await setup()
    const call = { ...append, input: { sceneId: scene.id, ...input } }
    const before = store.getDocument()
    const plan = await panelDeps.dryRunTool!(call, 'second')
    if (plan.kind !== 'error') throw new Error('应拒绝试算')
    expect(await panelDeps.executeTool(call, 'second')).toEqual(plan.error)
    expect(store.getDocument()).toBe(before)
  })

  it('下方存在其他卡片时，拒绝整批追加', async () => {
    const { store, scene, panelDeps, append } = await setup()
    const note = buildTextElement(
      { x: scene.position.x + 40, y: scene.position.y + scene.size.height + 20 },
      '其他说明',
    )
    store.applyTransaction(buildUserCreateTransaction([note]))
    const before = store.getDocument()
    expect(await panelDeps.executeTool(append, 'second')).toMatchObject({
      ok: false,
      message: expect.stringContaining(note.id),
    })
    expect(store.getDocument()).toBe(before)
  })

  it('在已有思维导图场景下方用 placement=below 续画时序图后，仍可原地追加消息', async () => {
    const store = createCanvasStore()
    const { panelDeps } = createAppAssembly(store)
    const mindmap = await panelDeps.executeTool(
      {
        toolName: 'create_scene',
        callId: 'mindmap-first',
        input: {
          template: 'mindmap',
          title: '已有导图',
          root: '核心主题',
          branches: [{ label: '分支一' }, { label: '分支二' }],
        },
      },
      'ep-1',
    )
    if (!mindmap.ok) throw new Error(mindmap.message)
    const mindmapScene = Object.values(store.getDocument().elements).find(
      (el) => el.type === 'scene',
    )!

    const seqCreate = await panelDeps.executeTool(
      {
        toolName: 'create_scene',
        callId: 'seq-below',
        input: { ...login, placement: 'below' },
      },
      'ep-2',
    )
    if (!seqCreate.ok) throw new Error(seqCreate.message)
    const seqScene = Object.values(store.getDocument().elements).find(
      (el) => el.type === 'scene' && el.id !== mindmapScene.id,
    )!
    expect(seqScene.position.y).toBeGreaterThanOrEqual(
      mindmapScene.position.y + mindmapScene.size.height + 80,
    )

    const appended = await panelDeps.executeTool(
      {
        toolName: 'reflow_scene',
        callId: 'seq-append',
        input: { sceneId: seqScene.id, appendMessages: refresh },
      },
      'ep-3',
    )
    if (!appended.ok) throw new Error(appended.message)
    const after = store.getDocument().elements
    expect(after[mindmapScene.id]).toEqual(mindmapScene)
    expect(after[seqScene.id]!.position).toEqual(seqScene.position)
    expect(after[seqScene.id]).toMatchObject({
      spec: { messages: [...login.messages, ...refresh] },
    })
  })
})
