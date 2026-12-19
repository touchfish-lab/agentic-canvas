import { deletionCases, reduced as spec } from './fixtures/v3-new13'
import { describe, expect, it } from 'vitest'
import { createCanvasStore } from '../../canvas/store'
import { createBuiltinToolRegistry } from '../builtin'
import { sceneConflict } from '../builtin/create-scene'
import { createMentionScope } from '../mention-scope'
import type { ToolExecutionContext, ToolStorePort } from '../registry'
import { createTempIdScope } from '../temp-id'
import type { ToolCall } from '../protocol'
import {
  buildConnectorElement,
  buildShapeElement,
  buildUserCreateTransaction,
  buildUserUpdateTransaction,
} from '../../canvas/interactions/userTransactions'
import { sceneChildrenBox } from '../../canvas/renderer/sceneFrame'

const sceneInput = {
  template: 'timeline',
  title: '林李大战',
  subtitle: '林丹 × 李宗伟',
  timelineLabel: '对决时间轴',
  events: [
    { year: '2004', detail: '首次交手。' },
    { year: '2008', detail: '林丹夺冠。' },
    { year: '2012', detail: '林丹卫冕。' },
  ],
  specs: [{ label: '总交手', value: '40 次' }],
}

function setup(): {
  registry: ReturnType<typeof createBuiltinToolRegistry>
  store: ReturnType<typeof createCanvasStore>
  ctx: ToolExecutionContext
} {
  const store = createCanvasStore()
  const port: ToolStorePort = {
    apply: (transaction) => store.applyTransaction(transaction),
    getDocument: () => store.getDocument(),
  }
  return {
    registry: createBuiltinToolRegistry(),
    store,
    ctx: {
      actorId: 'agent-scene',
      episode: 'ep-scene',
      store: port,
      tempIds: createTempIdScope(
        (() => {
          let n = 0
          return () => `id-${++n}`
        })(),
      ),
    },
  }
}

const call = (name: string, input: Record<string, unknown>, id = name): ToolCall => ({
  callId: id,
  toolName: name,
  input,
})

describe('reflow_scene', () => {
  it('保留 sceneId, 按 spec 重建子元素并只留一个场景句柄', async () => {
    const { registry, store, ctx } = setup()
    const created = await registry.execute(call('create_scene', sceneInput), ctx)
    expect(created.ok).toBe(true)
    const doc = store.getDocument()
    const scene = Object.values(doc.elements).find((element) => element.type === 'scene')
    if (scene?.type !== 'scene') throw new Error('missing scene')
    const oldChildren = Object.values(doc.elements).filter(
      (element) => element.sceneId === scene.id,
    )
    expect(oldChildren.length).toBeGreaterThan(10)

    const reflowed = await registry.execute(
      call('reflow_scene', { sceneId: scene.id }, 'reflow-1'),
      ctx,
    )
    expect(reflowed.ok).toBe(true)
    if (!reflowed.ok) throw new Error(reflowed.message)
    const after = store.getDocument()
    const scenes = Object.values(after.elements).filter((element) => element.type === 'scene')
    expect(scenes).toHaveLength(1)
    expect(after.elements[scene.id]).toBeDefined()
    const newChildren = Object.values(after.elements).filter(
      (element) => element.sceneId === scene.id,
    )
    expect(newChildren.length).toBeGreaterThan(10)
    expect(
      newChildren.some((element) => element.type === 'connector' || element.type === 'shape'),
    ).toBe(true)
    expect(
      newChildren.some(
        (element) => element.type === 'text' && (element as { text: string }).text === '对决时间轴',
      ),
    ).toBe(true)
    expect(
      Object.values(after.elements).filter((element) => element.sceneId === scene.id).length,
    ).toBe(newChildren.length)
  })

  it('先更新 scene.spec, 再 reflow 会改写场景内容', async () => {
    const { registry, store, ctx } = setup()
    const created = await registry.execute(call('create_scene', sceneInput), ctx)
    expect(created.ok).toBe(true)
    const scene = Object.values(store.getDocument().elements).find(
      (element) => element.type === 'scene',
    )
    if (scene?.type !== 'scene') throw new Error('missing scene')

    const updated = await registry.execute(
      call(
        'update_elements',
        {
          updates: [
            {
              elementId: scene.id,
              spec: {
                ...sceneInput,
                title: '林李大战 · 新版',
                events: [
                  { year: '2004', detail: '首次交手。' },
                  { year: '2008', detail: '北京奥运决赛。' },
                  { year: '2012', detail: '伦敦卫冕。' },
                  { year: '2016', detail: '里约半决赛。' },
                  { year: '2018', detail: '全英第 40 次交手。' },
                ],
              },
              title: '林李大战 · 新版',
            },
          ],
        },
        'update-scene',
      ),
      ctx,
    )
    expect(updated.ok).toBe(true)
    const reflowed = await registry.execute(
      call('reflow_scene', { sceneId: scene.id }, 'reflow-2'),
      ctx,
    )
    expect(reflowed.ok).toBe(true)
    if (!reflowed.ok) throw new Error(reflowed.message)
    const texts = Object.values(store.getDocument().elements)
      .filter((element) => element.sceneId === scene.id && element.type === 'text')
      .map((element) => (element as { text: string }).text)
    expect(texts).toContain('林李大战 · 新版')
    expect(texts).toContain('2018')
  })

  it('重排不会级联删除引用场景子节点的外部连线', async () => {
    const { registry, store, ctx } = setup()
    const created = await registry.execute(call('create_scene', sceneInput), ctx)
    expect(created.ok).toBe(true)
    const scene = Object.values(store.getDocument().elements).find(
      (element) => element.type === 'scene',
    )
    if (scene?.type !== 'scene') throw new Error('missing scene')
    const child = Object.values(store.getDocument().elements).find(
      (element) => element.sceneId === scene.id && element.type === 'shape',
    )
    if (!child || child.type !== 'shape') throw new Error('missing scene child')
    const outside = buildShapeElement({ x: 2200, y: 400 }, 'rectangle', 'outside-node')
    const externalEdge = {
      ...buildConnectorElement(child, outside, 'auto', 'auto'),
      id: 'external-edge',
    }
    store.applyTransaction({
      id: 'external-link',
      origin: 'user',
      actorId: 'user',
      episode: 'external-link',
      hlc: { physical: Date.now(), counter: 1 },
      operations: [
        { kind: 'create', element: outside },
        { kind: 'create', element: externalEdge },
      ],
    })
    const before = store.getDocument()
    const result = await registry.execute(
      call('reflow_scene', { sceneId: scene.id }, 'guard-external-edge'),
      ctx,
    )
    expect(result).toMatchObject({ ok: false, code: 'invalid_params' })
    expect(store.getDocument()).toBe(before)
    expect(
      Object.values(before.elements).some(
        (element) => element.type === 'connector' && element.fromId === child.id,
      ),
    ).toBe(true)
  })

  it('跨场景路径畅通但标签与卡片重叠时指出冲突连线', () => {
    const frame = buildShapeElement({ x: 0, y: 0 }, 'rectangle')
    const from = { ...buildShapeElement(frame.position, 'rectangle'), sceneId: frame.id }
    const to = buildShapeElement({ x: 600, y: 0 }, 'rectangle')
    const edge = buildConnectorElement(from, to, 'right', 'left')
    const card = {
      ...from,
      id: 'card',
      position: { x: (600 + from.size.width) / 2 - 20, y: from.size.height / 2 - 18 },
      size: { width: 40, height: 12 },
    }
    const document = { [from.id]: from, [to.id]: to, card, [edge.id]: edge }
    expect(sceneConflict(frame, document)).toBeUndefined()
    const labeled = { ...edge, text: '关联' }
    expect(sceneConflict(frame, { ...document, [edge.id]: labeled })).toBe(labeled)
  })

  it.each(['出框', '入框'])('%s连线允许直达端点，拒绝从框外折返穿过场景留白', (direction) => {
    const frame = {
      ...buildShapeElement({ x: 0, y: 0 }, 'rectangle'),
      size: { width: 400, height: 300 },
    }
    const inner = { ...buildShapeElement(frame.position, 'rectangle'), sceneId: frame.id }
    const outer = buildShapeElement({ x: 50, y: 410 }, 'rectangle')
    const check = (edge: ReturnType<typeof buildConnectorElement>) =>
      sceneConflict(frame, { [inner.id]: inner, [outer.id]: outer, [edge.id]: edge })
    const outgoing = direction === '出框'
    const direct = outgoing
      ? buildConnectorElement(inner, outer, 'bottom', 'top')
      : buildConnectorElement(outer, inner, 'top', 'bottom')
    expect(check(direct)).toBeUndefined()
    // 左锚点位于框边。线从左边离开后又穿过下方留白，没有触碰任何卡片。
    const detour = outgoing
      ? buildConnectorElement(inner, outer, 'left', 'right')
      : buildConnectorElement(outer, inner, 'right', 'left')
    expect(check(detour)).toBe(detour)
  })

  it('框外无关连线允许沿边通过，向内平移一像素就要拒绝', () => {
    const frame = buildShapeElement({ x: 0, y: 0 }, 'rectangle')
    const check = (y: number) => {
      const left = buildShapeElement({ x: -300, y }, 'rectangle')
      const right = buildShapeElement({ x: 300, y }, 'rectangle')
      const edge = buildConnectorElement(left, right, 'right', 'left')
      return sceneConflict(frame, { [left.id]: left, [right.id]: right, [edge.id]: edge })
    }
    expect(check(frame.size.height / 2)).toBeUndefined()
    expect(check(frame.size.height / 2 - 1)?.type).toBe('connector')
  })

  it('左栏增高后框内留白盖住右栏的外部标签，预览和提交均拒绝', async () => {
    const { registry, store, ctx } = setup()
    const design = { phase: '设计', year: '2024', detail: '草图' }
    const deliver = { phase: '交付', year: '2025', detail: '投产' }
    const spec = { template: 'timeline', title: '计划', events: [design, deliver] }
    const created = await registry.execute(call('create_scene', spec), ctx)
    if (!created.ok) throw new Error(created.message)
    const child = Object.values(store.getDocument().elements).find(
      (el) => el.type === 'text' && el.text === deliver.detail,
    )!
    const outside = buildShapeElement({ x: 811, y: 520 }, 'rectangle', '跟进')
    const edge = {
      ...buildConnectorElement(child, outside, 'bottom', 'top', '投产跟进'),
      sceneId: child.sceneId,
    }
    store.applyTransaction(buildUserCreateTransaction([outside, edge]))
    const reflow = (events: typeof spec.events) =>
      call('reflow_scene', { sceneId: child.sceneId, spec: { ...spec, events } })
    expect((await registry.dryRun(reflow(spec.events), ctx)).kind).toBe('plan')
    const before = store.getDocument()
    const request = reflow([design, { ...design, year: '2024.6', detail: '打样' }, deliver])
    const preview = await registry.dryRun(request, ctx)
    expect(preview).toMatchObject({
      kind: 'error',
      error: { message: expect.stringContaining(edge.id) },
    })
    if (preview.kind !== 'error') throw new Error('应拒绝遮挡外部标签')
    expect(await registry.execute(request, ctx)).toEqual(preview.error)
    expect(store.getDocument()).toBe(before)
  })

  it('分期时间线保留具名端点，重排后外部路径穿过新增阶段则拒绝', async () => {
    const { registry, store, ctx } = setup()
    const events = [
      { phase: '设计', year: '2024', detail: '草图' },
      { phase: '交付', year: '2025', detail: '投产' },
    ]
    const spec = { template: 'timeline', title: '计划', events }
    const created = await registry.execute(call('create_scene', spec), ctx)
    if (!created.ok) throw new Error(created.message)
    const child = Object.values(store.getDocument().elements).find(
      (el) => el.type === 'shape' && el.text === '交付',
    )
    if (!child) throw new Error('缺少交付阶段')
    const outside = buildShapeElement({ x: 1650, y: child.position.y }, 'rectangle', '外部')
    const edge = buildConnectorElement(child, outside, 'right', 'left', '相关任务')
    store.applyTransaction(buildUserCreateTransaction([outside, edge]))
    const reflow = (next: typeof events) =>
      call('reflow_scene', { sceneId: child.sceneId, spec: { ...spec, events: next } })
    const revised = [{ phase: '评审', year: '2023', detail: '立项' }, ...events]
    expect((await registry.dryRun(reflow(revised), ctx)).kind).toBe('plan')
    expect((await registry.execute(reflow(revised), ctx)).ok).toBe(true)
    const before = store.getDocument()
    expect(before.elements[edge.id]).toEqual(edge)
    expect(before.elements[child.id]?.position).not.toEqual(child.position)
    const conflict = reflow([...events, { phase: '验收', year: '2026', detail: '回访' }])
    expect((await registry.dryRun(conflict, ctx)).kind).toBe('error')
    expect(await registry.execute(conflict, ctx)).toMatchObject({
      ok: false,
      message: expect.stringContaining(edge.id),
    })
    expect(store.getDocument()).toBe(before)
  })

  it('拖出框的子节点仍有旧场景连线，重排只解除连线归属，歧义和局部编辑都拒绝', async () => {
    const { registry, store, ctx } = setup()
    const tree = {
      template: 'mindmap',
      layout: 'tree',
      title: '组织',
      root: 'CEO',
      branches: [{ label: 'CTO' }, { label: 'CPO' }],
    }
    const created = await registry.execute(call('create_scene', tree), ctx)
    if (!created.ok) throw new Error(created.message)
    const { elements } = store.getDocument()
    const cto = Object.values(elements).find((el) => el.type === 'shape' && el.text === 'CTO')!
    const edge = Object.values(elements).find((el) => el.type === 'connector' && el.toId === cto.id)
    if (edge?.type !== 'connector' || !cto.sceneId) throw new Error('缺少 CTO 或上级连线')
    const sceneId = cto.sceneId
    store.applyTransaction(
      buildUserUpdateTransaction([
        { elementId: cto.id, patch: { sceneId: '', position: { x: 1400, y: 110 } } },
        { elementId: sceneId, patch: sceneChildrenBox(elements, sceneId, cto.id) },
      ]),
    )
    const before = store.getDocument()
    for (const spec of [
      { ...tree, root: '新 CEO' },
      { ...tree, branches: [{ label: 'CEO' }, { label: 'CPO' }] },
    ]) {
      const request = call('reflow_scene', { sceneId, spec })
      const preview = await registry.dryRun(request, ctx)
      if (preview.kind !== 'error') throw new Error('应保护外部连线')
      expect(preview.error.message).toContain(edge.id)
      expect(await registry.execute(request, ctx)).toEqual(preview.error)
      expect(store.getDocument()).toBe(before)
    }
    const request = call('reflow_scene', { sceneId })
    const restricted = { ...ctx, mentionScope: createMentionScope('只改这个节点', [cto.id]) }
    expect((await registry.dryRun(request, restricted)).kind).toBe('error')
    expect((await registry.execute(request, restricted)).ok).toBe(false)
    const preview = await registry.dryRun(request, ctx)
    if (preview.kind !== 'plan') throw new Error(preview.error.message)
    expect(store.getDocument()).toBe(before)
    expect(preview.plan.deletes.map((item) => item.id)).not.toContain(edge.id)
    expect(preview.plan.updates).toContainEqual({
      id: edge.id,
      type: 'connector',
      data: { sceneId: '' },
    })
    const applied = await registry.execute(request, ctx)
    if (!applied.ok) throw new Error(applied.message)
    expect(applied.affectedIds).toContain(edge.id)
    const after = store.getDocument().elements
    expect(after[edge.id]).toEqual({ ...edge, sceneId: undefined })
    expect(after[edge.fromId]).toMatchObject({ text: 'CEO', sceneId })
    expect(after[edge.toId]).toEqual(before.elements[cto.id])
  })

  it('组织树调岗保留原外部端点，重名与移除都整笔拒绝', async () => {
    const { registry, store, ctx } = setup()
    const team = { label: '增长团队' }
    const tree = {
      template: 'mindmap',
      layout: 'tree',
      title: '组织',
      root: 'CEO',
      branches: [{ label: 'CTO', children: [team] }, { label: 'CPO' }],
    }
    const created = await registry.execute(call('create_scene', tree), ctx)
    expect(created.ok).toBe(true)
    const scene = Object.values(store.getDocument().elements).find(
      (element) => element.type === 'scene',
    )
    if (scene?.type !== 'scene') throw new Error('missing scene')
    const child = Object.values(store.getDocument().elements).find(
      (element) =>
        element.sceneId === scene.id && element.type === 'shape' && element.text === team.label,
    )
    if (!child || child.type !== 'shape') throw new Error('missing scene child')
    const outside = buildShapeElement({ x: 2200, y: 400 }, 'rectangle', 'outside-node')
    const externalEdge = {
      ...buildConnectorElement(child, outside, 'auto', 'auto'),
      id: 'external-edge',
    }
    store.applyTransaction({
      id: 'external-link',
      origin: 'user',
      actorId: 'user',
      episode: 'external-link',
      hlc: { physical: Date.now(), counter: 1 },
      operations: [
        { kind: 'create', element: outside },
        { kind: 'create', element: externalEdge },
      ],
    })
    const moved = { ...tree, branches: [{ label: 'CTO' }, { label: 'CPO', children: [team] }] }
    const reflow = (spec: typeof moved) => call('reflow_scene', { sceneId: scene.id, spec }, 'move')
    expect((await registry.execute(reflow(moved), ctx)).ok).toBe(true)
    const before = store.getDocument()
    expect(before.elements[externalEdge.id]).toEqual(externalEdge)
    expect(before.elements[child.id]?.position).not.toEqual(child.position)
    for (const branches of [
      [{ label: 'CTO' }, { label: 'CPO' }],
      [team, team],
    ]) {
      const request = reflow({ ...tree, branches })
      expect((await registry.dryRun(request, ctx)).kind).toBe('error')
      expect((await registry.execute(request, ctx)).ok).toBe(false)
      expect(store.getDocument()).toBe(before)
    }
  })

  it('reflow_scene 可直接带 spec 原子更新并重排', async () => {
    const { registry, store, ctx } = setup()
    const created = await registry.execute(call('create_scene', sceneInput), ctx)
    expect(created.ok).toBe(true)
    const scene = Object.values(store.getDocument().elements).find(
      (element) => element.type === 'scene',
    )
    if (scene?.type !== 'scene') throw new Error('missing scene')
    const nextSpec = {
      ...sceneInput,
      title: '林李大战 · 编辑版',
      events: [
        ...sceneInput.events,
        { year: '2016', detail: '里约半决赛。' },
        { year: '2018', detail: '全英第 40 次交手。' },
      ],
    }
    const result = await registry.execute(
      call('reflow_scene', { sceneId: scene.id, spec: nextSpec }, 'atomic-reflow'),
      ctx,
    )
    expect(result.ok).toBe(true)
    if (!result.ok) throw new Error(result.message)
    expect(result.transaction?.operations.filter((op) => op.kind === 'update')).toHaveLength(1)
    const after = store.getDocument().elements[scene.id]
    if (after?.type !== 'scene') throw new Error('scene gone')
    expect(after.title).toBe('林李大战 · 编辑版')
    expect(after.spec).toMatchObject({ title: '林李大战 · 编辑版' })
    expect(
      Object.values(store.getDocument().elements)
        .filter((element) => element.sceneId === scene.id && element.type === 'text')
        .some((element) => (element as { text: string }).text.includes('2018')),
    ).toBe(true)
  })

  it.each(deletionCases)(
    'V3新增13：从 $nodeCount 节点导图批量移除第三级，保留原场景并居中，无悬挂连线',
    async ({ nodeCount, full }) => {
      const { registry, store, ctx } = setup()
      const created = await registry.execute(call('create_scene', full), ctx)
      if (!created.ok) throw new Error(created.message)
      const before = Object.values(store.getDocument().elements)
      const scene = before.find((e) => e.type === 'scene')
      if (!scene) throw new Error('missing scene')
      expect(before.filter((e) => e.type === 'shape')).toHaveLength(nodeCount)
      expect(before.filter((e) => e.type === 'connector')).toHaveLength(nodeCount - 1)
      const result = await registry.execute(call('reflow_scene', { sceneId: scene.id, spec }), ctx)
      if (!result.ok) throw new Error(result.message)
      const elements = store.getDocument().elements
      expect(elements[scene.id]).toMatchObject({ type: 'scene', spec })
      const shapes = Object.values(elements).filter((e) => e.type === 'shape')
      expect(shapes).toHaveLength(17)
      expect(shapes.some((e) => /资料|练习/.test(e.text))).toBe(false)
      const root = shapes.find((e) => e.text === spec.root)
      if (!root) throw new Error('missing root')
      const frame = elements[scene.id]!
      expect(root.position.x + root.size.width / 2).toBeCloseTo(
        frame.position.x + frame.size.width / 2,
      )
      const edges = Object.values(elements).filter((e) => e.type === 'connector')
      expect(edges).toHaveLength(16)
      for (const edge of edges) {
        expect(elements[edge.fromId]?.sceneId).toBe(scene.id)
        expect(elements[edge.toId]?.sceneId).toBe(scene.id)
      }
    },
  )

  it('update_elements 写入非法 scene.spec 时拒绝且 store 不变', async () => {
    const { registry, store, ctx } = setup()
    const created = await registry.execute(call('create_scene', sceneInput), ctx)
    expect(created.ok).toBe(true)
    const scene = Object.values(store.getDocument().elements).find(
      (element) => element.type === 'scene',
    )
    if (scene?.type !== 'scene') throw new Error('missing scene')
    const before = store.getDocument()
    const result = await registry.execute(
      call(
        'update_elements',
        {
          updates: [{ elementId: scene.id, spec: { template: 'timeline', title: '', events: [] } }],
        },
        'bad-scene-spec',
      ),
      ctx,
    )
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.code).toBe('invalid_params')
    expect(store.getDocument()).toBe(before)
  })

  it('reflow_scene 传入已下线海报模板时拒绝且 store 不变', async () => {
    const { registry, store, ctx } = setup()
    const created = await registry.execute(call('create_scene', sceneInput), ctx)
    expect(created.ok).toBe(true)
    const scene = Object.values(store.getDocument().elements).find(
      (element) => element.type === 'scene',
    )
    if (scene?.type !== 'scene') throw new Error('missing scene')
    const before = store.getDocument()
    const result = await registry.execute(
      call(
        'reflow_scene',
        {
          sceneId: scene.id,
          spec: { template: 'editorial-poster', title: '海报测试' },
        },
        'reflow-retired',
      ),
      ctx,
    )
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.code).toBe('invalid_params')
    expect(store.getDocument()).toBe(before)
  })

  it('删除 scene 级联删除子元素, 悬挂 sceneId 被不变量拒绝', async () => {
    const { registry, store, ctx } = setup()
    const created = await registry.execute(call('create_scene', sceneInput), ctx)
    expect(created.ok).toBe(true)
    const scene = Object.values(store.getDocument().elements).find(
      (element) => element.type === 'scene',
    )
    if (scene?.type !== 'scene') throw new Error('missing scene')
    const children = Object.values(store.getDocument().elements).filter(
      (element) => element.sceneId === scene.id,
    )
    expect(children.length).toBeGreaterThan(0)

    store.applyTransaction({
      id: 'delete-scene',
      origin: 'user',
      actorId: 'user-local',
      episode: 'ep-delete-scene',
      hlc: { physical: Date.now(), counter: 1 },
      operations: [{ kind: 'delete', elementId: scene.id }],
    })
    expect(store.getDocument().elements[scene.id]).toBeUndefined()
    for (const child of children) {
      expect(store.getDocument().elements[child.id]).toBeUndefined()
    }

    const orphan = {
      ...children[0]!,
      id: 'orphan-child',
      sceneId: 'missing-scene',
    }
    expect(() =>
      store.reset({
        ...store.getDocument(),
        elements: { [orphan.id]: orphan },
      }),
    ).toThrow(/场景悬挂引用/)
  })

  it('不存在的 sceneId 返回 invalid_params, store 不变', async () => {
    const { registry, store, ctx } = setup()
    const before = store.getDocument()
    const result = await registry.execute(call('reflow_scene', { sceneId: 'missing' }), ctx)
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.code).toBe('invalid_params')
    expect(store.getDocument()).toBe(before)
  })
})
