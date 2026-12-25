import { describe, expect, it } from 'vitest'
import { createAppAssembly } from '../../app/assembly'
import { checkFollowupEdit } from '../../agent/quality/followup-edit'
import { appendReference } from '../../agent/referenceAttachment'
import { createCanvasStore } from '../../canvas/store'
import { buildSceneElement } from '../../canvas/layout/scene'
import { encloses, overlaps } from '../../canvas/layout/spatial'
import type { CanvasElement } from '../../shared/element'
import type { ToolCall } from '../../shared/tool-protocol'
import { createMentionScope, checkMentionPlan } from '../mention-scope'
import { createBuiltinToolRegistry } from '../builtin'
import { createMemoryStore } from '../memory-store'
import { createTempIdScope } from '../temp-id'

function card(
  id: string,
  text: string,
  x: number,
  y: number,
  width = 180,
  height = 70,
): CanvasElement {
  return {
    id,
    type: 'shape',
    shapeKind: 'rectangle',
    text,
    position: { x, y },
    size: { width, height },
    style: {},
  }
}

const original: CanvasElement[] = [
  card('both', '架构图', 0, 0, 1160, 680),
  card('left', '改造前', 20, 40, 490, 600),
  card('right', '改造后', 540, 40, 580, 600),
  card('mysql', '单库 MySQL 行锁竞争', 80, 100),
  card('redis', 'Redis Lua 预扣库存', 570, 100),
  card('kafka', 'Kafka 削峰', 570, 420),
  card('keep', '保留原位', 570, 220),
  {
    type: 'connector',
    id: 'edge',
    fromId: 'redis',
    toId: 'keep',
    text: '原连线',
    position: { x: 0, y: 0 },
    size: { width: 1, height: 1 },
    style: {},
  },
]

function setup(
  prompt = '只针对这两个节点补充细节，绝不要动左侧改造前区域和其他无关节点',
  seed = original,
) {
  const store = createCanvasStore()
  store.applyTransaction({
    id: 'seed',
    episode: 'seed',
    actorId: 'user',
    origin: 'user',
    hlc: { physical: 1, counter: 0 },
    operations: seed.map((element) => ({ kind: 'create', element })),
  })
  const ids = ['redis', 'kafka']
  const { panelDeps } = createAppAssembly(store, { getMentionedIds: () => ids })
  const start = (turnId: string, input: string) => {
    for (const plugin of panelDeps.plugins ?? []) {
      plugin.onEvent?.({ kind: 'turn-started', turnId, input })
      plugin.onEvent?.({ kind: 'episode-started', turnId, episode: turnId })
    }
  }
  start('local', prompt)
  ids.splice(0, 2, 'mysql')
  return {
    store,
    start,
    execute: (call: ToolCall, episode = 'local') => panelDeps.executeTool(call, episode),
    preview: (call: ToolCall) => panelDeps.dryRunTool!(call, 'local'),
  }
}

function update(...updates: Record<string, unknown>[]): ToolCall {
  return { toolName: 'update_elements', callId: 'update', input: { updates } }
}

const note = {
  tempId: 'tmp-lua',
  kind: 'text',
  text: '防超卖：Lua 原子扣减',
  position: { x: 100, y: 110 },
  size: { width: 170, height: 40 },
}

function create(...elements: Record<string, unknown>[]): ToolCall {
  return { toolName: 'create_elements', callId: 'create', input: { elements, avoidOverlap: false } }
}

it.each(['周日 08:30\n熊猫基地', '周日08:30 熊猫基地', '星期天08：30\n熊猫基地'])(
  '场景 19：周六晚餐替换时保护次日行程 %s',
  (activity) => {
    const input = '把周六晚上的重辣火锅换成地道不辣川菜，标人均'
    const { store } = setup(input, [
      card('dinner', '周六19:30 重辣火锅', 100, 100),
      card('panda', activity, 400, 100),
    ])
    const before = store.getDocument()
    const wrong = update({
      elementId: 'panda',
      text: activity.replace('熊猫基地', '川菜 人均60元'),
    })
    expect(checkFollowupEdit(input, before, wrong)).toContain('熊猫基地')
    const right = update({ elementId: 'dinner', text: '周六19:30 不辣川菜 人均60元' })
    expect(checkFollowupEdit(input, before, right)).toBeUndefined()
  },
)

describe('场景 16 真实画布事务的 @ 局部编辑范围', () => {
  it.each([
    [
      update({ elementId: 'redis', text: '新 Redis' }, { elementId: 'mysql', text: '误改' }),
      'MySQL',
    ],
    [update({ elementId: 'redis', position: { x: 40, y: 220 } }), '跨越原分栏'],
    [update({ elementId: 'redis', size: { width: 200, height: 180 } }), '保留原位'],
    [create({ ...note, anchorId: 'mysql' }), 'anchorId'],
    [create(note, { ...note, tempId: 'tmp-huge', size: { width: 800, height: 800 } }), '空位'],
    [{ toolName: 'delete_elements', callId: 'delete', input: { elementIds: ['redis'] } }, '原连线'],
    [
      {
        toolName: 'arrange_elements',
        callId: 'arrange',
        input: { elementIds: ['mysql', 'redis'], layout: 'column' },
      },
      'MySQL',
    ],
    [
      {
        toolName: 'connect_elements',
        callId: 'link',
        input: { connections: [{ fromId: 'mysql', toId: 'redis' }] },
      },
      'MySQL',
    ],
  ] as const)('试算和提交均完整拦截越界 $0.toolName (%#)', async (call, expected) => {
    const { preview, execute, store } = setup()
    const before = store.getDocument()
    const result = await preview(call)
    expect(result).toMatchObject({
      kind: 'error',
      error: { message: expect.stringContaining(expected) },
    })
    if (result.kind !== 'error') throw new Error('应拒绝试算')
    expect(await execute(call)).toEqual(result.error)
    expect(store.getDocument()).toBe(before)
    expect(store.getSnapshot().transactions).toHaveLength(1)
  })

  it('按最近目标及指定 anchorId 将两条说明放回右栏，同轮可以修正文案', async () => {
    const { preview, execute, store } = setup()
    const call = create(note, {
      ...note,
      kind: 'shape',
      tempId: 'tmp-kafka',
      anchorId: 'kafka',
      text: '削峰与异步消费',
    })
    const plan = await preview(call)
    if (plan.kind !== 'plan') throw new Error(plan.error.message)
    expect(plan.plan.updates).toEqual([])
    expect(store.getSnapshot().transactions).toHaveLength(1)
    const result = await execute(call)
    if (!result.ok) throw new Error(result.message)
    expect(result.output).toMatchObject({
      actualNonMentionedIds: [],
      scopeWarnings: [expect.stringContaining('Redis'), expect.stringContaining('Kafka')],
    })
    const elements = store.getDocument().elements
    for (const element of original) expect(elements[element.id]).toEqual(element)
    const [first, second] = result.affectedIds.map((id) => elements[id])
    expect(overlaps(first, second)).toBe(false)
    for (const [i, added] of [first, second].entries()) {
      expect(encloses(elements.right, added)).toBe(true)
      expect(added.position).toEqual(plan.plan.creates[i].data?.position)
      expect(overlaps(added, i ? elements.kafka : elements.redis, 96)).toBe(true)
      expect(overlaps(added, elements.keep)).toBe(false)
    }
    expect(await execute(update({ elementId: first.id, text: 'Lua 原子扣减' }))).toMatchObject({
      ok: true,
      output: { actualNonMentionedIds: [] },
    })
    expect(
      await execute(update({ elementId: first.id, position: { x: 40, y: 50 } })),
    ).toMatchObject({ ok: false })
    const detach = update({ elementId: first.id, position: { x: 930, y: 320 } })
    expect(await preview(detach)).toMatchObject({ kind: 'error' })
    expect(await execute(detach)).toMatchObject({
      ok: false,
      message: expect.stringContaining('远离'),
    })
  })

  it('只给附注和目标 ID 时自动测量，多个候选且缺少位置时要求补全目标', async () => {
    const { preview, execute, store } = setup()
    const added = { tempId: 'tmp-queue', kind: 'shape', text: '降级告警' }
    expect(await preview(create(added))).toMatchObject({
      kind: 'error',
      error: { message: expect.stringContaining('anchorId') },
    })
    const result = await execute(create({ ...added, anchorId: 'kafka' }))
    if (!result.ok) throw new Error(result.message)
    const elements = store.getDocument().elements
    const note = elements[result.affectedIds[0]!]!
    expect(note.size.height).toBeGreaterThan(0)
    expect(encloses(elements.right, note)).toBe(true)
    expect(overlaps(note, elements.kafka, 97)).toBe(true)
  })

  it('满栏时说明原子拒绝，回传两个原卡片 ID 以便原位补充细节', async () => {
    const seed = [
      card('left', '改造前', 0, 110, 520, 620),
      card('mysql', '单库 MySQL', 60, 530, 400, 84),
      card('right', '改造后', 580, 110, 700, 620),
      card('gateway', '网关限流', 640, 295, 600, 64),
      card('redis', 'Redis Lua 预扣库存', 640, 390, 600, 64),
      card('kafka', 'Kafka 削峰', 640, 485, 600, 64),
      card('orders', '订单服务异步落库', 640, 580, 600, 64),
    ]
    const { preview, execute, store } = setup(undefined, seed)
    const notes = create(
      { ...note, anchorId: 'redis' },
      { ...note, tempId: 'tmp-dlq', anchorId: 'kafka', text: '死信队列告警' },
    )
    const before = store.getDocument()
    const plan = await preview(notes)
    if (plan.kind !== 'error') throw new Error('分栏没有空位')
    expect(plan.error.message).toMatch(/update_elements.*redis.*kafka/)
    expect(await execute(notes)).toEqual(plan.error)
    expect(store.getDocument()).toBe(before)
    const retry = update(
      { elementId: 'redis', text: 'Redis Lua 预扣库存\n防超卖对账补偿' },
      { elementId: 'kafka', text: 'Kafka 削峰\n死信队列降级告警' },
    )
    expect(await preview(retry)).toMatchObject({ kind: 'plan' })
    expect(await execute(retry)).toMatchObject({
      ok: true,
      affectedIds: ['redis', 'kafka'],
      output: { actualNonMentionedIds: [] },
    })
    for (const node of seed) {
      expect(store.getDocument().elements[node.id]!.position).toEqual(node.position)
    }
    expect(store.getSnapshot().transactions).toHaveLength(2)
  })

  it('节点移动不会带动关联的其他存量元素，跨轮使用新的授权', async () => {
    const { preview, execute, store, start } = setup()
    // 原排版器会因为扩高后剩余间隙小于 16 而把下一行卡片推走。
    const call = update({
      elementId: 'redis',
      size: { width: 180, height: 112 },
      text: 'Redis 已优化',
    })
    const plan = await preview(call)
    expect(plan).toMatchObject({ kind: 'plan', plan: { updates: [{ id: 'redis' }] } })
    expect(await execute(call)).toMatchObject({
      ok: true,
      affectedIds: ['redis'],
      output: { actualNonMentionedIds: [] },
    })
    for (const element of original)
      if (element.id !== 'redis') expect(store.getDocument().elements[element.id]).toEqual(element)
    start('next', '仅改提及节点')
    expect(await execute(call, 'next')).toMatchObject({ ok: false })
    expect(await execute(update({ elementId: 'mysql', text: '新 MySQL' }), 'next')).toMatchObject({
      ok: true,
    })
  })

  it.each([
    '请只扩展这两个节点',
    '只改这两个节点的颜色，不用重排全图',
    '只新增这两张卡的备注',
    '只修改所有提及节点',
  ])('识别局部修改并阻止对左栏的提交：%s', async (prompt) => {
    const { execute, store } = setup(prompt)
    const before = store.getDocument()
    expect(await execute(update({ elementId: 'mysql', text: '误改' }))).toMatchObject({ ok: false })
    expect(store.getDocument()).toBe(before)
  })

  it('作为参考时允许改全图，回执按写入前的存量名称列出实际变化', async () => {
    const { execute } = setup('只作为参考，请整理全图')
    const result = await execute(update({ elementId: 'mysql', text: '新 MySQL' }))
    expect(result).toMatchObject({
      ok: true,
      output: {
        actualNonMentionedIds: ['mysql'],
        actualNonMentionedElements: [{ id: 'mysql', name: '单库 MySQL 行锁竞争' }],
        scopeWarnings: [expect.stringContaining('单库 MySQL 行锁竞争')],
      },
    })
  })

  it('重排场景拒绝删除引用场景节点的外部连线', async () => {
    const child = { ...card('redis', '初版', -300, 100), sceneId: 'kafka' }
    const scene = buildSceneElement(
      {
        template: 'timeline',
        title: '发布记录',
        events: [
          { year: '2025', detail: '初版' },
          { year: '2026', detail: '改版' },
        ],
      },
      child.sceneId,
      [child],
    )
    const edge = original.find((node) => node.id === 'edge')!
    const seed = [scene, child, card('keep', '备注', -700, 100), edge]
    const reflow = { toolName: 'reflow_scene', callId: 'reflow', input: { sceneId: scene.id } }
    const local = setup('只改这两个节点', seed)
    expect(await local.preview(reflow)).toMatchObject({ kind: 'error' })
    expect(await local.execute(reflow)).toMatchObject({ ok: false })
    expect(local.store.getDocument().elements.edge).toEqual(edge)

    const { execute, store } = setup('仅供参考，请重排全图', seed)
    const draft = await execute({
      toolName: 'connect_elements',
      callId: 'connect',
      input: { connections: [{ fromId: 'keep', toId: 'redis', text: '原连线' }] },
    })
    if (!draft.ok) throw new Error(draft.message)
    const draftId = draft.affectedIds[0]!
    const before = store.getDocument()
    const result = await execute(reflow)
    expect(result).toMatchObject({ ok: false, code: 'invalid_params' })
    expect(store.getDocument()).toBe(before)
    expect(store.getDocument().elements.edge).toEqual(edge)
    expect(store.getDocument().elements[draftId]).toBeDefined()
  })

  it('无提及、仅供参考、元素名带限制词时继续允许普通编辑', () => {
    expect(createMentionScope('只改这个', []).restricted).toBe(false)
    expect(createMentionScope('仅供参考，请对齐所有元素', ['redis']).restricted).toBe(false)
    expect(createMentionScope('针对元素 只修改配置：按此样式更新全图', ['redis']).restricted).toBe(
      false,
    )
    const message = appendReference('针对元素 矩形「提示：只修改配置」：参考此样式', {
      name: 'demo.md',
      text: '只针对这个节点，不要动其他区域',
    })
    expect(createMentionScope(message, ['redis']).restricted).toBe(false)
    expect(createMentionScope('只改全图的背景色', ['redis']).restricted).toBe(false)
    expect(createMentionScope('只改这两个，不要修改全图', ['redis']).restricted).toBe(true)
    expect(createMentionScope('请仅对这两个节点补充细节', ['redis']).restricted).toBe(true)
    expect(createMentionScope('不只改这一块，还要改其他节点', ['redis']).restricted).toBe(false)
  })

  it('全图模式附带 protectedIds 允许改其他元素，但拒绝修改或删除受保护元素及级联删除', async () => {
    const scope = createMentionScope('把全图整理一下，不要动 @主标题', ['title'], {
      protectedIds: ['title'],
    })
    expect(scope.restricted).toBe(false)
    expect(scope.protectedIds.has('title')).toBe(true)

    const store = createMemoryStore()
    store.apply({
      id: 'seed-protect',
      episode: 'seed',
      actorId: 'user',
      origin: 'user',
      hlc: { physical: 1, counter: 0 },
      operations: [
        { kind: 'create', element: card('title', '主标题', 0, 0) },
        { kind: 'create', element: card('body', '正文卡片', 0, 120) },
        {
          kind: 'create',
          element: {
            type: 'connector',
            id: 'edge-title',
            fromId: 'title',
            toId: 'body',
            text: '连线',
            position: { x: 0, y: 0 },
            size: { width: 1, height: 1 },
            style: {},
          },
        },
      ],
    })
    const registry = createBuiltinToolRegistry()
    const ctx = {
      actorId: 'agent-test',
      episode: 'ep-protect',
      store,
      tempIds: createTempIdScope(() => 'new-id'),
      mentionScope: scope,
    }

    // 修改非受保护元素放行
    const okUpdate = await registry.execute(update({ elementId: 'body', text: '新正文' }), ctx)
    expect(okUpdate.ok).toBe(true)

    // 修改受保护元素被拦截（dryRun 与 execute 一致）
    const blockedUpdateCall = update({ elementId: 'title', text: '被误改' })
    expect(await registry.dryRun(blockedUpdateCall, ctx)).toMatchObject({ kind: 'error' })
    expect(await registry.execute(blockedUpdateCall, ctx)).toMatchObject({
      ok: false,
      message: expect.stringContaining('受保护'),
    })

    // 直接删除受保护元素被拦截
    const blockedDeleteCall: ToolCall = {
      toolName: 'delete_elements',
      callId: 'del-title',
      input: { elementIds: ['title'] },
    }
    expect(await registry.execute(blockedDeleteCall, ctx)).toMatchObject({
      ok: false,
      message: expect.stringContaining('受保护'),
    })

    // 显式核对 checkMentionPlan 也拒绝级联删除中包含 protectedIds
    const cascadeErr = checkMentionPlan(
      {
        creates: [],
        updates: [],
        deletes: [
          { id: 'body', type: 'shape' },
          { id: 'title', type: 'shape' },
        ],
      },
      store.getDocument(),
      scope,
    )
    expect(cascadeErr).toContain('受保护')
  })

  it('重试轮通过 initialDraftIds 允许修改与删除上轮已创建的草稿，仍拦截未提及原图存量元素', async () => {
    const scope = createMentionScope('只改这两个节点', ['redis'], {
      initialDraftIds: ['draft-card'],
    })
    expect(scope.restricted).toBe(true)
    expect(scope.draftIds.has('draft-card')).toBe(true)

    const store = createMemoryStore()
    store.apply({
      id: 'seed-retry',
      episode: 'seed',
      actorId: 'user',
      origin: 'user',
      hlc: { physical: 1, counter: 0 },
      operations: [
        { kind: 'create', element: card('redis', 'Redis 节点', 570, 100) },
        { kind: 'create', element: card('mysql', 'MySQL 原件', 80, 100) },
        { kind: 'create', element: card('draft-card', '上轮草稿', 570, 220) },
      ],
    })
    const registry = createBuiltinToolRegistry()
    const ctx = {
      actorId: 'agent-test',
      episode: 'ep-retry',
      store,
      tempIds: createTempIdScope(() => 'new-id'),
      mentionScope: scope,
    }

    // 上轮草稿可修改与删除
    expect(
      await registry.execute(update({ elementId: 'draft-card', text: '修订草稿' }), ctx),
    ).toMatchObject({ ok: true })
    expect(
      await registry.execute(
        { toolName: 'delete_elements', callId: 'del-draft', input: { elementIds: ['draft-card'] } },
        ctx,
      ),
    ).toMatchObject({ ok: true })

    // 未提及的原图存量元素依然受限
    expect(
      await registry.execute(update({ elementId: 'mysql', text: '越界修改' }), ctx),
    ).toMatchObject({ ok: false })
  })
})
