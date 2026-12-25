import { expect, it } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { useCanvasUndo } from '../../app/useCanvasUndo'
import {
  buildShapeElement,
  buildUserCreateTransaction,
} from '../../canvas/interactions/userTransactions'
import { createCanvasStore } from '../../canvas/store'
import { overlaps, routeEdge } from '../../canvas/layout/spatial'
import { createBuiltinToolRegistry } from '../builtin'
import { createMentionScope } from '../mention-scope'
import { createTempIdScope } from '../temp-id'
import type { ConnectorElementStyle } from '../../shared/element'

function call(input: Record<string, unknown>) {
  return { toolName: 'create_elements', input, callId: 'insert' }
}

async function setup(input: Record<string, unknown>) {
  const store = createCanvasStore()
  const registry = createBuiltinToolRegistry()
  let n = 0
  const ctx = {
    store: { getDocument: () => store.getDocument(), apply: store.applyTransaction.bind(store) },
    actorId: 'agent',
    episode: 'insert',
    tempIds: createTempIdScope(() => 'el-' + ++n),
  }
  const seed = await registry.execute(call(input), { ...ctx, episode: 'first' })
  if (!seed.ok) throw new Error(seed.message)
  const before = store.getDocument()
  const ids = seed.affectedIds
  return { registry, ctx, store, ids, before }
}

async function insertAndRevert(
  setupResult: Awaited<ReturnType<typeof setup>>,
  input: ReturnType<typeof call>,
) {
  const { registry, ctx, store, before } = setupResult
  const { result, unmount } = renderHook(() => useCanvasUndo(store))
  const applied = await act(async () => registry.execute(input, ctx))
  if (!applied.ok) throw new Error(applied.message)
  expect(store.getSnapshot().transactions).toHaveLength(2)
  const elements = store.getDocument().elements
  act(() => result.current.undo())
  expect(store.getDocument().elements).toEqual(before.elements)
  act(() => result.current.redo())
  expect(store.getDocument().elements).toEqual(elements)
  act(() => {
    expect(result.current.revertEpisode('insert').ok).toBe(true)
  })
  expect(store.getDocument().elements).toEqual(before.elements)
  unmount()
  return { elements, applied }
}

async function expectRejectedInsertion(
  session: Awaited<ReturnType<typeof setup>>,
  request: ReturnType<typeof call>,
) {
  const { registry, ctx, store, before } = session
  const preview = await registry.dryRun(request, ctx)
  const result = await registry.execute(request, ctx)
  expect(result).toMatchObject({ ok: false, path: '/insertMode', code: 'invalid_params' })
  expect(preview).toEqual({ kind: 'error', error: result })
  expect(store.getDocument()).toBe(before)
  expect(ctx.tempIds.resolve('tmp-new').kind).toBe('unbound')
}

const weeks = ['W1-2 调研', 'W3-4 开发', 'W5-6 公开 Beta', 'W7-8 发布', 'W9-10 增长', 'W11-12 复盘']
const roadmap = {
  layout: 'roadmap',
  elements: [
    ...weeks.map((text, i) => ({ kind: 'shape', text, tempId: 'tmp-week-' + i })),
    ...weeks.map((_, i) => ({ kind: 'text', text: '说明' + i, tempId: 'tmp-note-' + i })),
  ],
}

const pipeline = {
  elements: [
    ...['Lint', 'Unit tests', 'Build', 'Deploy', 'Rollback'].map((text, i) => ({
      kind: 'shape',
      tempId: 'tmp-step-' + i,
      text,
    })),
    ...[
      [0, 2],
      [1, 2],
      [2, 3],
      [3, 4],
      [4, 2],
    ].map(([from, to], i) => ({
      kind: 'connector',
      tempId: 'tmp-link-' + i,
      fromTempId: 'tmp-step-' + from,
      toTempId: 'tmp-step-' + to,
      text: i === 0 ? '通过' : '',
      style: { arrowEnd: true },
    })),
  ],
}

it.each(['layered-lr', 'layered-tb'])(
  '%s 分层整理只改坐标，整笔撤销、重做和回退原轮次',
  async (layout) => {
    const session = await setup({
      elements: [
        {
          kind: 'shape',
          tempId: 'tmp-start',
          text: '起点',
          position: { x: 520, y: 400 },
          size: { width: 160, height: 64 },
        },
        {
          kind: 'shape',
          tempId: 'tmp-end',
          text: '终点',
          position: { x: 260, y: 240 },
          size: { width: 160, height: 64 },
        },
        {
          kind: 'connector',
          tempId: 'tmp-path',
          fromTempId: 'tmp-start',
          toTempId: 'tmp-end',
          text: '处理',
          style: { arrowEnd: true },
        },
        {
          kind: 'text',
          tempId: 'tmp-title',
          text: '标题',
          position: { x: 40, y: 20 },
          size: { width: 140, height: 32 },
        },
      ],
    })
    const { ids, before } = session
    const { elements } = await insertAndRevert(session, {
      ...call({ elementIds: ids.slice(0, 2), layout }),
      toolName: 'arrange_elements',
    })
    for (const id of ids)
      expect(elements[id]).toEqual({
        ...before.elements[id],
        ...(ids.slice(0, 2).includes(id) ? { position: elements[id]!.position } : {}),
      })
  },
)

it.each(['layered-lr', 'layered-tb'])(
  '%s 在并行汇合点前插入扫描，保留构建出边和回滚路径',
  async (layout) => {
    const session = await setup({ ...pipeline, layout })
    const { registry, ctx, ids, before } = session
    const build = ids[2]!
    const input = call({
      insertMode: 'before',
      elements: [{ kind: 'shape', text: 'Container scan', tempId: 'tmp-scan', anchorId: build }],
    })
    const preview = await registry.dryRun(input, ctx)
    if (preview.kind !== 'plan') throw new Error('扫描插入预览失败')
    const { elements, applied } = await insertAndRevert(session, input)
    const [scan, link] = preview.plan.creates.map((item) => item.id)
    expect(applied.affectedIds.slice(0, 2)).toEqual([scan, link])
    expect(elements[link!]).toMatchObject({ type: 'connector', fromId: scan, toId: build })
    for (const id of ids.slice(5, 7))
      expect(elements[id]).toEqual({ ...before.elements[id], toId: scan })
    for (const id of ids.slice(7)) expect(elements[id]).toEqual(before.elements[id])
    const axis = layout === 'layered-lr' ? 'x' : 'y'
    expect(elements[build]!.position[axis]).toBeGreaterThan(elements[scan!]!.position[axis])
    expect(elements[ids[3]!]!.position[axis]).toBeGreaterThan(elements[build]!.position[axis])
    expect(elements[build]).toMatchObject({ text: 'Build' })
    expect(applied.output).toMatchObject({ layoutWarnings: [] })
  },
)

it('前插显式坐标与计算位置冲突时拒绝，保留临时 ID 可重试', async () => {
  const { registry, ctx, ids, before, store } = await setup({ ...pipeline, layout: 'layered-lr' })
  const step = { kind: 'shape', text: 'Scan', tempId: 'tmp-scan', anchorId: ids[2] }
  const request = call({
    insertMode: 'before',
    elements: [{ ...step, position: { x: -80, y: 500 } }],
  })
  const preview = await registry.dryRun(request, ctx)
  const result = await registry.execute(request, ctx)
  expect(result).toMatchObject({ ok: false, path: '/elements/0/position' })
  expect(preview).toEqual({ kind: 'error', error: result })
  expect(store.getDocument()).toBe(before)
  expect((await registry.execute(call({ insertMode: 'before', elements: [step] }), ctx)).ok).toBe(
    true,
  )
})

it('从下游返回的边即使和主线使用相同锚点也保留旧目标', async () => {
  const elements = pipeline.elements.map((item) =>
    item.tempId === 'tmp-link-4' ? { ...item, fromAnchor: 'right', toAnchor: 'left' } : item,
  )
  const session = await setup({ elements, layout: 'layered-lr' })
  const { ids, before } = session
  const request = call({
    insertMode: 'before',
    elements: [{ kind: 'shape', text: 'Scan', tempId: 'tmp-scan', anchorId: ids[2] }],
  })
  const { elements: after } = await insertAndRevert(session, request)
  expect(after[ids[9]!]).toEqual(before.elements[ids[9]!])
  for (const id of ids.slice(5, 7))
    expect(after[id]).toMatchObject({ toId: session.ctx.tempIds.bindings().get('tmp-scan') })
})

/** 回滚卡折回到构建的左侧或上方；回边排在正常前驱前面，且与它使用相同锚点。 */
function foldedPipeline(vertical: boolean) {
  const steps = [
    { text: 'Lint', x: 60, y: 110 },
    { text: 'Build', x: 460, y: 110 },
    { text: 'Deploy', x: 860, y: 110 },
    { text: 'Rollback', x: 60, y: 420 },
  ].map(({ text, x, y }) => ({
    kind: 'shape',
    text,
    tempId: 'tmp-' + text,
    position: vertical ? { x: y, y: x } : { x, y },
    size: { width: 140, height: 64 },
  }))
  const links = [
    ['Rollback', 'Build'],
    ['Build', 'Deploy'],
    ['Deploy', 'Rollback'],
    ['Lint', 'Build'],
  ].map(([from, to]) => ({
    kind: 'connector',
    tempId: 'tmp-from-' + from,
    fromTempId: 'tmp-' + from,
    toTempId: 'tmp-' + to,
    fromAnchor: vertical ? 'bottom' : 'right',
    toAnchor: vertical ? 'top' : 'left',
    text: from === 'Rollback' ? '重试' : '',
    style: { arrowEnd: true },
  }))
  return [...steps, ...links]
}

it.each(['x', 'y'])('前插沿 %s 轴仅改接真实前驱，折回上游的回边保留原目标', async (axis) => {
  const session = await setup({ elements: foldedPipeline(axis === 'y') })
  const { ids, before, registry, ctx } = session
  const request = call({
    insertMode: 'before',
    elements: [{ kind: 'shape', text: 'Scan', tempId: 'tmp-scan', anchorId: ids[1] }],
  })
  const preview = await registry.dryRun(request, ctx)
  if (preview.kind !== 'plan') throw new Error('前插预览失败')
  const scan = preview.plan.creates[0]!.id
  expect(preview.plan.updates.filter((update) => update.type === 'connector')).toMatchObject([
    { id: ids[7], data: { toId: scan } },
  ])
  const { elements } = await insertAndRevert(session, request)
  expect(elements[ids[7]!]).toMatchObject({ fromId: ids[0], toId: scan })
  expect(elements[preview.plan.creates[1]!.id]).toMatchObject({ fromId: scan, toId: ids[1] })
  for (const id of ids.slice(3, 7)) expect(elements[id]).toEqual(before.elements[id])
})

it('目标只有折回的入边时前插整笔拒绝，不占用临时 ID', async () => {
  const { registry, ctx, store, before, ids } = await setup({
    elements: foldedPipeline(false).slice(0, -1),
  })
  const request = call({
    insertMode: 'before',
    elements: [{ kind: 'shape', text: 'Scan', tempId: 'tmp-scan', anchorId: ids[1] }],
  })
  const preview = await registry.dryRun(request, ctx)
  const result = await registry.execute(request, ctx)
  expect(result).toMatchObject({
    ok: false,
    path: '/insertMode',
    message: expect.stringContaining('前驱'),
  })
  expect(preview).toEqual({ kind: 'error', error: result })
  expect(store.getDocument()).toBe(before)
  expect(ctx.tempIds.resolve('tmp-scan').kind).toBe('unbound')
})

it.each([{ arrowEnd: false }, { arrowStart: true, arrowEnd: true }])(
  '无向或双向关系 %o 不能把前驱误判为下游',
  async (style) => {
    const seed = foldedPipeline(false).map((item) =>
      item.tempId === 'tmp-from-Deploy' ? { ...item, style } : item,
    )
    const session = await setup({ elements: seed })
    const { ids } = session
    const { elements, applied } = await insertAndRevert(
      session,
      call({
        insertMode: 'before',
        elements: [{ kind: 'shape', text: 'Scan', tempId: 'tmp-scan', anchorId: ids[1] }],
      }),
    )
    for (const id of [ids[4]!, ids[7]!])
      expect(elements[id]).toMatchObject({ toId: applied.affectedIds[0] })
  },
)

const startArrow = { arrowStart: true, arrowEnd: false }

async function mixedArrows(style: ConnectorElementStyle) {
  const steps = [
    { text: 'Lint', x: 60, y: 120 },
    { text: 'Unit', x: 60, y: 520 },
    { text: 'Build', x: 520, y: 300 },
    { text: 'Deploy', x: 960, y: 300 },
  ].map(({ text, x, y }) => ({
    kind: 'shape',
    text,
    tempId: 'tmp-' + text,
    position: { x, y },
    size: { width: 120, height: 62 },
  }))
  const session = await setup({
    elements: [
      ...steps,
      { kind: 'connector', tempId: 'tmp-lint-ok', fromTempId: 'tmp-Lint', toTempId: 'tmp-Build' },
      {
        kind: 'connector',
        tempId: 'tmp-unit-ok',
        fromTempId: 'tmp-Build',
        toTempId: 'tmp-Unit',
        style,
        text: '通过',
      },
      { kind: 'connector', tempId: 'tmp-deploy', fromTempId: 'tmp-Build', toTempId: 'tmp-Deploy' },
    ],
  })
  const request = call({
    insertMode: 'before',
    elements: [{ kind: 'shape', text: 'Scan', tempId: 'tmp-new', anchorId: session.ids[2] }],
  })
  return { session, request }
}

it('前插同时改接终点和起点箭头所指的 Build，原样保留箭头、标签和出边', async () => {
  const { session, request } = await mixedArrows(startArrow)
  const { registry, ctx, before, ids } = session
  const preview = await registry.dryRun(request, ctx)
  if (preview.kind !== 'plan') throw new Error(preview.error.message)
  const scan = preview.plan.creates[0]!.id
  expect(preview.plan.updates.filter((item) => item.type === 'connector')).toMatchObject([
    { id: ids[4], data: { toId: scan } },
    { id: ids[5], data: { fromId: scan } },
  ])
  const { elements } = await insertAndRevert(session, request)
  expect(elements[ids[4]!]).toEqual({ ...before.elements[ids[4]!], toId: scan })
  expect(elements[ids[5]!]).toEqual({ ...before.elements[ids[5]!], fromId: scan })
  expect(elements[ids[6]!]).toEqual(before.elements[ids[6]!])
  expect(elements[preview.plan.creates[1]!.id]).toMatchObject({ fromId: scan, toId: ids[2] })
})

it.each([{ arrowEnd: false }, { arrowStart: true, arrowEnd: true }])(
  '汇合点存在方向不明的关系 %o 时禁止只改接部分前驱',
  async (style) => {
    const { session, request } = await mixedArrows(style)
    await expectRejectedInsertion(session, request)
  },
)

it('仅起点箭头构成的下游依赖仍可识别回边', async () => {
  const seed = foldedPipeline(false).map((item) =>
    item.tempId === 'tmp-from-Deploy'
      ? {
          ...item,
          fromTempId: 'tmp-Rollback',
          toTempId: 'tmp-Deploy',
          style: startArrow,
          fromAnchor: 'left',
          toAnchor: 'right',
        }
      : item,
  )
  const session = await setup({ elements: seed })
  const { registry, ids, ctx, before } = session
  const request = call({
    insertMode: 'before',
    elements: [{ kind: 'shape', text: 'Scan', tempId: 'tmp-new', anchorId: ids[1] }],
  })
  const preview = await registry.dryRun(request, ctx)
  if (preview.kind !== 'plan') throw new Error(preview.error.message)
  expect(preview.plan.updates.filter((u) => u.type === 'connector').map((u) => u.id)).toEqual([
    ids[7],
  ])
  const { elements } = await insertAndRevert(session, request)
  for (const id of ids.slice(4, 7)) expect(elements[id]).toEqual(before.elements[id])
})

it('前插窄步骤后按最终中心重算偏置的显式锚点，路径沿主轴前进', async () => {
  const elements = [
    {
      kind: 'shape',
      tempId: 'tmp-a',
      text: 'Lint',
      position: { x: 0, y: 0 },
      size: { width: 120, height: 60 },
    },
    {
      kind: 'shape',
      tempId: 'tmp-b',
      text: 'Build',
      position: { x: 240, y: 310 },
      size: { width: 420, height: 60 },
    },
    {
      kind: 'connector',
      tempId: 'tmp-link',
      fromTempId: 'tmp-a',
      toTempId: 'tmp-b',
      fromAnchor: 'right',
      toAnchor: 'left',
      style: { arrowEnd: true },
    },
  ]
  const session = await setup({ elements })
  const { ids } = session
  const request = call({
    insertMode: 'before',
    elements: [
      {
        kind: 'shape',
        text: 'Scan',
        tempId: 'tmp-scan',
        anchorId: ids[1],
        size: { width: 100, height: 60 },
      },
    ],
  })
  const { elements: after } = await insertAndRevert(session, request)
  const edge = after[ids[2]!]!
  expect(edge).toMatchObject({ fromAnchor: 'bottom', toAnchor: 'top' })
  if (edge.type !== 'connector') throw new Error('缺少前驱连线')
  const path = routeEdge(edge, after)
  expect(path.every((p, i) => i === 0 || p.x >= path[i - 1]!.x)).toBe(true)
})

it('宽卡上下分离时前插自动刷新为纵向无折返锚点', async () => {
  const session = await setup({
    elements: [
      {
        kind: 'shape',
        tempId: 'tmp-a',
        text: 'Lint',
        position: { x: 0, y: 0 },
        size: { width: 320, height: 60 },
      },
      {
        kind: 'shape',
        tempId: 'tmp-b',
        text: 'Build',
        position: { x: 212, y: 90 },
        size: { width: 420, height: 60 },
      },
      {
        kind: 'connector',
        tempId: 'tmp-link',
        fromTempId: 'tmp-a',
        toTempId: 'tmp-b',
        fromAnchor: 'right',
        toAnchor: 'left',
        style: { arrowEnd: true },
      },
    ],
  })
  const { ids } = session
  const request = call({
    insertMode: 'before',
    elements: [
      {
        kind: 'shape',
        text: 'Scan',
        tempId: 'tmp-scan',
        anchorId: ids[1],
        size: { width: 104, height: 60 },
      },
    ],
  })
  const { elements: after } = await insertAndRevert(session, request)
  const edge = after[ids[2]!]!
  expect(edge).toMatchObject({ fromAnchor: 'bottom', toAnchor: 'top' })
  if (edge.type !== 'connector') throw new Error('缺少前驱连线')
  const path = routeEdge(edge, after)
  expect(path.every((p, i) => i === 0 || p.x >= path[i - 1]!.x)).toBe(true)
})

it('前插后两端中心仍然向右但锚点路径折返时整笔拒绝', async () => {
  const { registry, ctx, ids, store, before } = await setup({
    elements: [
      {
        kind: 'shape',
        tempId: 'tmp-a',
        text: 'Lint',
        position: { x: 0, y: 0 },
        size: { width: 120, height: 60 },
      },
      {
        kind: 'shape',
        tempId: 'tmp-b',
        text: 'Build',
        position: { x: 200, y: 120 },
        size: { width: 120, height: 60 },
      },
      {
        kind: 'shape',
        tempId: 'tmp-wall',
        text: 'Wall',
        position: { x: 20, y: 70 },
        size: { width: 310, height: 36 },
      },
      {
        kind: 'connector',
        tempId: 'tmp-link',
        fromTempId: 'tmp-a',
        toTempId: 'tmp-b',
        fromAnchor: 'right',
        toAnchor: 'left',
        style: { arrowEnd: true },
      },
    ],
  })
  // 新中心 x=250 仍大于原前驱中心 60，但绕行下方挡板时路径需先向左折返再绕行进入目标。
  const request = call({
    insertMode: 'before',
    elements: [
      {
        kind: 'shape',
        text: 'Scan',
        tempId: 'tmp-scan',
        anchorId: ids[1],
        size: { width: 100, height: 60 },
      },
    ],
  })
  const preview = await registry.dryRun(request, ctx)
  const result = await registry.execute(request, ctx)
  expect(result).toMatchObject({ ok: false, message: expect.stringContaining('折返') })
  expect(preview).toEqual({ kind: 'error', error: result })
  expect(store.getDocument()).toBe(before)
})

it('手写坐标的汇合点兼容省略与自动锚点，保留原回边和标签', async () => {
  const positions = [
    { x: 800, y: 240 },
    { x: 800, y: 420 },
    { x: 1100, y: 330 },
    { x: 1400, y: 330 },
    { x: 1700, y: 520 },
  ]
  const elements = pipeline.elements.map((item, i) => {
    if (item.kind === 'shape')
      return { ...item, position: positions[i], size: { width: 220, height: 72 } }
    if (item.tempId === 'tmp-link-1') return { ...item, fromAnchor: 'auto', toAnchor: 'auto' }
    return item
  })
  const session = await setup({ elements })
  const { registry, ctx, ids, before } = session
  const request = call({
    insertMode: 'before',
    elements: [{ kind: 'shape', text: 'Scan', tempId: 'tmp-scan', anchorId: ids[2] }],
  })
  const preview = await registry.dryRun(request, ctx)
  if (preview.kind !== 'plan') throw new Error('自动锚点插入预览失败')
  const [scan, link] = preview.plan.creates.map((item) => item.id)
  const { elements: after } = await insertAndRevert(session, request)
  for (const id of ids.slice(5, 7))
    expect(after[id]).toEqual({ ...before.elements[id], toId: scan })
  expect(after[link!]).toMatchObject({ fromId: scan, toId: ids[2], fromAnchor: 'right' })
  expect(after[ids[9]!]).toEqual(before.elements[ids[9]!])
})

it('汇合点的两条入边只要有一端不符合主轴就整笔拒绝', async () => {
  const elements = pipeline.elements.map((element) =>
    element.tempId === 'tmp-link-1' ? { ...element, toAnchor: 'bottom' } : element,
  )
  const { registry, ctx, ids, store, before } = await setup({ elements, layout: 'layered-lr' })
  const input = call({
    insertMode: 'before',
    elements: [{ kind: 'shape', text: 'Scan', tempId: 'tmp-scan', anchorId: ids[2] }],
  })
  const preview = await registry.dryRun(input, ctx)
  const result = await registry.execute(input, ctx)
  expect(result).toMatchObject({ ok: false, message: expect.stringContaining('方向') })
  expect(preview).toEqual({ kind: 'error', error: result })
  expect(store.getDocument()).toBe(before)
})

it('预览后新增障碍时重新检查后继位置，撤销障碍后可用原临时 ID 重试', async () => {
  const { registry, ctx, ids, store } = await setup({ ...pipeline, layout: 'layered-lr' })
  const input = call({
    insertMode: 'before',
    elements: [{ kind: 'shape', text: 'Scan', tempId: 'tmp-scan', anchorId: ids[2] }],
  })
  const preview = await registry.dryRun(input, ctx)
  if (preview.kind !== 'plan') throw new Error('预览应成功')
  const position = preview.plan.updates.find((update) => update.id === ids[4])?.data?.position
  expect(position).toBeDefined()
  const blocker = call({
    avoidOverlap: false,
    elements: [
      {
        kind: 'shape',
        tempId: 'tmp-block',
        text: '其他内容',
        position,
        size: { width: 120, height: 60 },
      },
    ],
  })
  const { result, unmount } = renderHook(() => useCanvasUndo(store))
  const created = await act(async () => registry.execute(blocker, ctx))
  expect(created.ok).toBe(true)
  const blocked = store.getDocument()
  expect(await registry.execute(input, ctx)).toMatchObject({ ok: false, code: 'invalid_params' })
  expect(store.getDocument()).toBe(blocked)
  expect(ctx.tempIds.bindings().has('tmp-scan')).toBe(false)
  act(() => result.current.undo())
  unmount()
  const retry = await registry.execute(input, ctx)
  expect(retry).toMatchObject({ ok: true })
  expect(ctx.tempIds.bindings().get('tmp-scan')).toBe(preview.plan.creates[0]!.id)
})

it('缺少正向前驱时拒绝插入，预览和提交均保留原图', async () => {
  const { registry, ctx, ids, store, before } = await setup({ ...pipeline, layout: 'layered-lr' })
  const input = call({
    insertMode: 'before',
    elements: [{ kind: 'shape', text: 'Scan', tempId: 'tmp-scan', anchorId: ids[0] }],
  })
  const preview = await registry.dryRun(input, ctx)
  if (preview.kind !== 'error') throw new Error('应提示缺少正向前驱')
  expect(preview.error.message).toContain('前驱')
  expect(await registry.execute(input, ctx)).toEqual(preview.error)
  expect(store.getDocument()).toBe(before)
})

it('原位修改连线标签与锚点，保留端点、旧 ID 和撤销记录', async () => {
  const session = await setup(roadmap)
  const { registry, ctx, before } = session
  const edge = Object.values(before.elements).find((n) => n.type === 'connector')!
  const change = { elementId: edge.id, text: '新标签', fromAnchor: 'bottom', toAnchor: 'top' }
  const input = { toolName: 'update_elements', callId: 'relabel', input: { updates: [change] } }
  const preview = await registry.dryRun(input, ctx)
  expect(preview).toMatchObject({
    kind: 'plan',
    plan: { creates: [], deletes: [], updates: [{ id: edge.id }] },
  })
  const { elements, applied } = await insertAndRevert(session, input)
  expect(applied.affectedIds).toEqual([edge.id])
  expect(elements[edge.id]).toEqual({
    ...edge,
    text: '新标签',
    fromAnchor: 'bottom',
    toAnchor: 'top',
  })
})

it.each([true, false])(
  'W6 插单与原主线同高，旧批注随列顺延且主线改接，显式指定=%s',
  async (explicit) => {
    const session = await setup(roadmap)
    const { registry, ctx, store, ids, before } = session
    const anchor = before.elements[ids[2]!]!
    const next = before.elements[ids[3]!]!
    const milestone = { kind: 'shape', text: 'W6 PoC', tempId: 'tmp-poc' }
    const input = call(
      explicit
        ? {
            insertMode: 'roadmap',
            elements: [
              { ...milestone, anchorId: anchor.id },
              { kind: 'text', text: '验证', tempId: 'tmp-detail' },
            ],
          }
        : { elements: [{ ...milestone, position: next.position, size: next.size }] },
    )
    const preview = await registry.dryRun(input, ctx)
    if (preview.kind !== 'plan') throw new Error(preview.error.message)
    expect(store.getDocument()).toBe(before)
    expect(ctx.tempIds.resolve('tmp-poc').kind).toBe('unbound')
    const { elements, applied: result } = await insertAndRevert(session, input)
    const inserted = elements[result.affectedIds[0]!]!
    expect(inserted.position).toEqual(preview.plan.creates[0]!.data?.position)
    expect(inserted.position.y).toBe(anchor.position.y)
    expect(inserted.position.x).toBeGreaterThan(anchor.position.x + anchor.size.width)
    expect(inserted.position.x + inserted.size.width).toBeLessThan(elements[next.id]!.position.x)
    const originalEdge = ids[14]!
    const newEdge = preview.plan.creates.find((n) => n.type === 'connector')!
    expect(inserted.id).toBe(preview.plan.creates[0]!.id)
    expect(elements[newEdge.id]).toMatchObject(newEdge.data!)
    expect(preview.plan.updates.find((u) => u.id === originalEdge)?.data?.toId).toBe(
      preview.plan.creates[0]!.id,
    )
    expect(newEdge.data).toMatchObject({ fromId: preview.plan.creates[0]!.id, toId: next.id })
    expect(elements[originalEdge]).toMatchObject({ fromId: anchor.id, toId: inserted.id })
    expect(Object.values(elements)).toContainEqual(
      expect.objectContaining({ fromId: inserted.id, toId: next.id }),
    )
    expect(result.output).toMatchObject({
      layoutWarnings: [],
      roadmapLinks: [
        { id: originalEdge, fromId: anchor.id, toId: inserted.id },
        { id: result.affectedIds[explicit ? 2 : 1], fromId: inserted.id, toId: next.id },
      ],
    })
    for (const [index, id] of ids.slice(0, 6).entries()) {
      const node = elements[id]!
      expect(node.position.y).toBe(anchor.position.y)
      expect(elements[ids[index + 6]!]!.position.x).toBe(node.position.x)
      if (index <= 2) expect(node).toEqual(before.elements[id])
      else expect(node.position.x).toBeGreaterThan(before.elements[id]!.position.x)
    }
  },
)

function weeklyChain(last: string, reversed = false) {
  const stages = [
    { text: 'W5-6 开发', x: 100, y: 120 },
    { text: 'W7-8 上线', x: 460, y: 120 },
    { text: last, x: 1100, y: 500 },
  ].map(({ text, x, y }, i) => ({
    kind: 'shape',
    text,
    tempId: 'tmp-stage-' + i,
    position: { x, y },
    size: { width: 160, height: 72 },
  }))
  const links = stages.slice(1).map((to, i) => ({
    kind: 'connector',
    tempId: 'tmp-edge-' + i,
    fromTempId: reversed ? to.tempId : stages[i]!.tempId,
    toTempId: reversed ? stages[i]!.tempId : to.tempId,
    style: reversed ? startArrow : { arrowEnd: true },
  }))
  return [...stages, ...links]
}

function weekRequest(anchorId: string, text = 'W7-8 PoC') {
  return call({
    insertMode: 'roadmap',
    elements: [{ kind: 'shape', tempId: 'tmp-new', text, anchorId }],
  })
}

it.each(['W3C 标准', 'W12X 规格', 'W9-10A 版', 'W9-W10C 规范', 'W9～10A 版', 'W9 - W 10C 规范'])(
  '周次识别不回退到前缀数字，%s 的原文和位置不变',
  async (label) => {
    const session = await setup({ elements: weeklyChain(label) })
    const { registry, ctx, ids, before } = session
    const request = weekRequest(ids[0]!)
    const preview = await registry.dryRun(request, ctx)
    if (preview.kind !== 'plan') throw new Error(preview.error.message)
    expect(preview.plan.updates.map((item) => item.id)).not.toContain(ids[2])
    const { elements } = await insertAndRevert(session, request)
    expect(elements[ids[1]!]).toMatchObject({ text: 'W9-10 上线' })
    for (const id of [ids[2]!, ids[4]!]) expect(elements[id]).toEqual(before.elements[id])
  },
)

it.each([
  ['W9～10 测试', 'W11～12 测试'],
  ['W9－10 测试', 'W11－12 测试'],
  ['W9 - W 10 测试', 'W11 - W 12 测试'],
])('顺延 %s 时保留区间格式，起止周同步更新', async (label, shifted) => {
  const session = await setup({ elements: weeklyChain(label) })
  const { registry, ctx, ids } = session
  const request = weekRequest(ids[0]!)
  const preview = await registry.dryRun(request, ctx)
  if (preview.kind !== 'plan') throw new Error(preview.error.message)
  expect(preview.plan.updates.find((u) => u.id === ids[2])?.data).toMatchObject({ text: shifted })
  const { elements } = await insertAndRevert(session, request)
  expect(elements[ids[2]!]).toMatchObject({ text: shifted })
})

it.each([
  ['tmp-stage-0', 'W6-5 开发'],
  ['tmp-stage-1', 'W7－6 上线'],
  ['tmp-stage-1', 'W1-2 另一计划'],
  ['tmp-stage-2', 'W10～9 测试'],
  ['tmp-stage-2', 'W1-2 另一计划'],
  ['tmp-new', 'W7 - W 6 PoC'],
  ['tmp-new', 'W8-7 评审'],
])('周计划 %s 的区间逆序或周次倒退（%s）时整笔拒绝', async (id, label) => {
  const elements = weeklyChain('W9-10 测试').map((item) =>
    item.tempId === id ? { ...item, text: label } : item,
  )
  const session = await setup({ elements })
  const request = weekRequest(session.ids[0]!, id === 'tmp-new' ? label : undefined)
  await expectRejectedInsertion(session, request)
})

it('周计划仅指向 W3C 说明时拒绝将说明当作后继拆边', async () => {
  const seed = weeklyChain('W3C 标准').map((item) =>
    item.tempId === 'tmp-stage-2' ? { ...item, position: { x: 820, y: 120 } } : item,
  )
  const session = await setup({ elements: seed })
  await expectRejectedInsertion(session, weekRequest(session.ids[1]!, 'W9 评审'))
})

it.each([
  ['tmp-edge-0', { arrowEnd: false }],
  ['tmp-edge-0', { arrowStart: true, arrowEnd: true }],
  ['tmp-edge-0', startArrow],
  ['tmp-edge-1', { arrowEnd: false }],
  ['tmp-edge-1', { arrowStart: true, arrowEnd: true }],
  ['tmp-edge-1', startArrow],
] as const)('周计划 %s 存在歧义或反向依赖 %j 时整笔拒绝', async (edge, style) => {
  const seed = weeklyChain('W9-10 独立测试计划').map((item) =>
    item.tempId === edge ? { ...item, style } : item,
  )
  const session = await setup({ elements: seed })
  await expectRejectedInsertion(session, weekRequest(session.ids[0]!))
})

it.each(['W7｜插单', 'W7中文', 'W7-W8 PoC'])(
  '%s 沿仅起点箭头拆边并顺延真实后继，保持原存储方向',
  async (label) => {
    const session = await setup({ elements: weeklyChain('W9-W10测试', true) })
    const { registry, ctx, ids, before } = session
    const request = weekRequest(ids[0]!, label)
    const preview = await registry.dryRun(request, ctx)
    if (preview.kind !== 'plan') throw new Error(preview.error.message)
    expect(preview.plan.updates.find((u) => u.id === ids[3])?.data).toMatchObject({
      fromId: preview.plan.creates[0]!.id,
    })
    expect(preview.plan.updates.find((u) => u.id === ids[2])?.data).toMatchObject({
      text: 'W11-W12测试',
    })
    const { elements, applied } = await insertAndRevert(session, request)
    const [inserted, second] = applied.affectedIds
    expect([inserted, second]).toEqual(preview.plan.creates.map((element) => element.id))
    expect(elements[ids[1]!]).toMatchObject({ text: 'W9-10 上线' })
    expect(elements[ids[2]!]).toMatchObject({ text: 'W11-W12测试', position: { y: 120 } })
    expect(elements[ids[2]!]).not.toEqual(before.elements[ids[2]!])
    const chain = [ids[0], inserted, ids[1], ids[2]]
    for (const [i, id] of [ids[3]!, second!, ids[4]!].entries()) {
      expect(elements[id]).toMatchObject({
        fromId: chain[i + 1],
        toId: chain[i],
        fromAnchor: 'left',
        toAnchor: 'right',
        style: startArrow,
      })
    }
  },
)

it('拆边预览后出现挡住标签的卡片，提交重新检查并保留原路线图', async () => {
  const session = await setup({
    elements: weeklyChain('W9-10 复盘').map((item) =>
      item.tempId === 'tmp-edge-0' ? { ...item, text: '交付' } : item,
    ),
  })
  const { registry, ctx, ids, store } = session
  const request = weekRequest(ids[0]!)
  const preview = await registry.dryRun(request, ctx)
  if (preview.kind !== 'plan') throw new Error(preview.error.message)
  // 主线在 y=156，场景成员只挡住上方标签，并未碰到两侧的阶段卡片。
  const obstacle = {
    ...buildShapeElement({ x: 282, y: 138 }, 'rectangle'),
    size: { width: 12, height: 12 },
    sceneId: 'nearby',
  }
  store.applyTransaction(
    buildUserCreateTransaction([
      {
        type: 'scene',
        id: 'nearby',
        template: 'timeline',
        title: '标记',
        spec: { template: 'timeline' },
        style: {},
        position: obstacle.position,
        size: obstacle.size,
      },
      obstacle,
    ]),
  )
  const before = store.getDocument()
  const result = await registry.execute(request, ctx)
  expect(result).toMatchObject({
    ok: false,
    path: '/insertMode',
    message: expect.stringContaining(ids[3]!),
  })
  expect(store.getDocument()).toBe(before)
  expect(ctx.tempIds.resolve('tmp-new').kind).toBe('unbound')
})

it('正向带标签边与反向存储的起点箭头复用为两段，回执按实际箭头排序', async () => {
  const session = await setup({
    elements: [
      ...weeklyChain('W9-10 培训', true),
      {
        kind: 'connector',
        tempId: 'tmp-labeled',
        fromTempId: 'tmp-stage-0',
        toTempId: 'tmp-stage-1',
        text: '通过',
      },
    ],
  })
  const { ids } = session
  const request = weekRequest(ids[0]!)
  const preview = await session.registry.dryRun(request, session.ctx)
  if (preview.kind !== 'plan') throw new Error(preview.error.message)
  const { elements, applied } = await insertAndRevert(session, request)
  const inserted = applied.affectedIds[0]
  expect(inserted).toBe(preview.plan.creates[0]!.id)
  expect(elements[ids[5]!]).toMatchObject({ fromId: ids[0], toId: inserted, text: '通过' })
  expect(elements[ids[3]!]).toMatchObject({ fromId: ids[1], toId: inserted, style: startArrow })
  expect(applied.output).toMatchObject({
    roadmapLinks: [
      { id: ids[5], fromId: ids[0], toId: inserted, text: '通过' },
      { id: ids[3], fromId: inserted, toId: ids[1], text: '' },
    ],
  })
})

it('同向自动边与带标签的边复用为插单前后两段，撤回时恢复两条旧边', async () => {
  const link = {
    kind: 'connector',
    fromTempId: 'tmp-week-2',
    toTempId: 'tmp-week-3',
    fromAnchor: 'right',
    toAnchor: 'left',
  }
  const session = await setup({
    layout: 'roadmap',
    elements: [
      ...roadmap.elements,
      { ...link, tempId: 'tmp-default' },
      { ...link, tempId: 'tmp-label', text: '满足放量条件' },
      ...[3, 4].map((i) => ({
        ...link,
        tempId: 'tmp-tail-' + i,
        fromTempId: 'tmp-week-' + i,
        toTempId: 'tmp-week-' + (i + 1),
      })),
    ],
  })
  const { ids } = session
  const input = call({
    insertMode: 'roadmap',
    elements: [{ kind: 'shape', text: 'W7-8 PoC', tempId: 'tmp-poc', anchorId: ids[2] }],
  })
  const { elements, applied } = await insertAndRevert(session, input)
  const inserted = applied.affectedIds[0]
  expect(elements[ids[13]!]).toMatchObject({ fromId: ids[2], toId: inserted, text: '满足放量条件' })
  expect(elements[ids[12]!]).toMatchObject({ fromId: inserted, toId: ids[3] })
  expect(applied.output).toMatchObject({
    roadmapLinks: [
      { id: ids[13], fromId: ids[2], toId: inserted, text: '满足放量条件' },
      { id: ids[12], fromId: inserted, toId: ids[3], text: '' },
    ],
  })
  const edges = Object.values(elements).filter((n) => n.type === 'connector')
  expect(edges).toHaveLength(4)
  for (const edge of edges) {
    expect(new Set(routeEdge(edge, elements).map((p) => p.y)).size).toBe(1)
  }
})

/** 复原折行工具的三列坐标，避免测试依赖创建时选择的列数。 */
function foldedRoadmap(labels = ['W0 立项', ...weeks]) {
  const steps = labels.map((text, i) => {
    const row = Math.floor(i / 3)
    const column = row % 2 ? 2 - (i % 3) : i % 3
    return {
      kind: 'shape',
      tempId: 'tmp-week-' + i,
      text,
      position: { x: 48 + 685 * column, y: 242 + 356 * row },
      size: { width: 645, height: 142 },
    }
  })
  const notes = steps.map((step, i) => ({
    ...step,
    kind: 'text',
    tempId: 'tmp-note-' + i,
    text: '卡点' + i,
    position: { x: step.position.x, y: step.position.y - 178 },
  }))
  const edges = steps.slice(1).map((to, i) => {
    const from = steps[i]!
    const down = to.position.y > from.position.y
    const reverse = to.position.x < from.position.x
    return {
      kind: 'connector',
      tempId: 'tmp-edge-' + i,
      fromTempId: from.tempId,
      toTempId: to.tempId,
      fromAnchor: down ? 'bottom' : reverse ? 'left' : 'right',
      toAnchor: down ? 'top' : reverse ? 'right' : 'left',
      style: { arrowEnd: true },
    }
  })
  return setup({ elements: [...steps, ...notes, ...edges] })
}

it('折行后向左插入同周里程碑，批注、主线和后继沿原方向顺延', async () => {
  const session = await foldedRoadmap(weeks)
  const { ids, before } = session
  const request = weekRequest(ids[4]!, 'W11-12 PoC')
  const { elements, applied } = await insertAndRevert(session, request)
  const inserted = applied.affectedIds[0]!
  expect(elements[ids[3]!]).toEqual(before.elements[ids[3]!])
  expect(elements[ids[4]!]).toEqual(before.elements[ids[4]!])
  expect(elements[ids[5]!]).toMatchObject({ text: 'W13-14 复盘' })
  expect(elements[ids[11]!]!.position.x).toBe(elements[ids[5]!]!.position.x)
  for (const [fromId, toId] of [
    [ids[4]!, inserted],
    [inserted, ids[5]!],
  ] as const) {
    const from = elements[fromId]!
    const to = elements[toId]!
    expect(from.position.y).toBe(to.position.y)
    expect(to.position.x + to.size.width).toBeLessThan(from.position.x)
    expect(Object.values(elements)).toContainEqual(
      expect.objectContaining({ fromId, toId, fromAnchor: 'left', toAnchor: 'right' }),
    )
  }
})

it('跨行 W7 插单顺延原双周阶段与批注，替换旧依赖并可整笔撤销', async () => {
  const session = await foldedRoadmap(weeks)
  const { ids } = session
  const { elements, applied } = await insertAndRevert(
    session,
    call({
      insertMode: 'roadmap',
      elements: [
        { kind: 'shape', text: 'W7｜大客户私有化部署 PoC', tempId: 'tmp-poc', anchorId: ids[2] },
      ],
    }),
  )
  const chain = [...ids.slice(0, 3), applied.affectedIds[0]!, ...ids.slice(3, 6)]
  const nodes = chain.map((id) => elements[id]!)
  expect(nodes.map((n) => ('text' in n ? n.text : undefined))).toEqual([
    ...weeks.slice(0, 3),
    'W7｜大客户私有化部署 PoC',
    'W9-10 发布',
    'W11-12 增长',
    'W13-14 复盘',
  ])
  expect(new Set(nodes.map((n) => n.position.y)).size).toBe(1)
  const edges = Object.values(elements).filter((n) => n.type === 'connector')
  expect(edges).toHaveLength(6)
  for (const [i, id] of chain.slice(1).entries()) {
    expect(nodes[i + 1]!.position.x).toBeGreaterThan(nodes[i]!.position.x + nodes[i]!.size.width)
    expect(edges).toContainEqual(
      expect.objectContaining({
        fromId: chain[i],
        toId: id,
        fromAnchor: 'right',
        toAnchor: 'left',
      }),
    )
  }
  for (let i = 0; i < 6; i++)
    expect(elements[ids[6 + i]!]!.position.x).toBe(elements[ids[i]!]!.position.x)
})

it.each([1, 2, 3, 4, 5])(
  '折行后按主线方向插入第 %i 段，附注随列移动且其他行原位',
  async (index) => {
    const session = await foldedRoadmap()
    const { before, ids, ctx, registry } = session
    const reverse = index >= 3
    const anchorId = ids[index]!
    const insert = call({
      insertMode: 'roadmap',
      elements: [
        {
          kind: 'shape',
          text: 'W6 PoC',
          tempId: 'tmp-poc',
          ...(index === 4 ? {} : { anchorId }),
        },
        {
          kind: 'text',
          text: '交付风险',
          tempId: 'tmp-detail',
          ...(index === 4 ? { anchorId } : {}),
        },
      ],
    })
    const plan = await registry.dryRun(insert, ctx)
    if (plan.kind !== 'plan') throw new Error(plan.error.message)
    const { applied, elements } = await insertAndRevert(session, insert)
    expect(applied.output).toMatchObject({ layoutWarnings: [] })
    const inserted = elements[applied.affectedIds[0]!]!
    expect(inserted.position).toEqual(plan.plan.creates[0]!.data?.position)
    const source = elements[anchorId]!
    const target = elements[ids[index + 1]!]!
    expect(inserted.position.y).toBe(source.position.y)
    expect(elements[applied.affectedIds[1]!]!.position).toEqual({
      x: inserted.position.x,
      y: inserted.position.y - 178,
    })
    const chain = [source, inserted]
    if (source.position.y === target.position.y) chain.push(target)
    if (reverse) chain.reverse()
    for (const [i, node] of chain.entries())
      if (i)
        expect(node.position.x).toBeGreaterThan(chain[i - 1]!.position.x + chain[i - 1]!.size.width)
    const edges = Object.values(elements).filter((el) => el.type === 'connector')
    expect(edges).toHaveLength(7)
    for (const [from, to] of [
      [source, inserted],
      [inserted, target],
    ]) {
      const edge = edges.find((el) => el.fromId === from!.id && el.toId === to!.id)!
      if (from!.position.y === to!.position.y)
        expect(new Set(routeEdge(edge, elements).map((p) => p.y)).size).toBe(1)
      else expect(edge).toMatchObject({ fromAnchor: 'bottom', toAnchor: 'top' })
    }
    for (const [i, id] of ids.slice(0, 7).entries()) {
      const node = elements[id]!
      const noteId = ids[i + 7]!
      expect(elements[noteId]!.position.x).toBe(node.position.x)
      if (node.position.y !== source.position.y) {
        expect(node).toEqual(before.elements[id])
        expect(elements[noteId]).toEqual(before.elements[noteId])
      }
    }
  },
)

async function setupLanes() {
  const session = await setup({
    layout: 'swimlane',
    elements: [
      ...Array.from({ length: 5 }, (_, i) => ({
        kind: 'text',
        text: '阶段' + i,
        tempId: 'tmp-title-' + i,
      })),
      ...Array.from({ length: 18 }, (_, i) => ({
        kind: 'shape',
        text: '单元格' + i,
        tempId: 'tmp-cell-' + i,
      })),
    ],
  })
  const rows = [0, 1, 2].map((i) => session.ids.slice(5 + 6 * i, 11 + 6 * i))
  return { ...session, rows }
}

it('泳道详情错列时标出出错位置及目标列各行的真实 ID，整批可复用原临时 ID 重试', async () => {
  const { registry, ctx, store, before, rows } = await setupLanes()
  const details = rows.flatMap((row, i) =>
    [0, 1].map((j) => ({
      kind: 'shape',
      text: '详情' + i + '-' + j,
      tempId: 'tmp-detail-' + i + '-' + j,
      anchorId: row[i === 2 ? 3 : 4],
    })),
  )
  const input = call({ insertMode: 'swimlane', elements: details })
  const preview = await registry.dryRun(input, ctx)
  const result = await registry.execute(input, ctx)
  if (result.ok) throw new Error('错列详情写入了画布')
  expect(result).toMatchObject({ code: 'invalid_params', path: '/elements/4/anchorId' })
  expect(preview).toEqual({ kind: 'error', error: result })
  expect(result.message).toContain('阶段3')
  expect(result.message).toContain('整批重试')
  rows.forEach((row, i) => expect(result.message).toContain('「单元格' + i * 6 + '」' + row[4]))
  expect(store.getDocument()).toBe(before)
  expect(store.getSnapshot().transactions).toHaveLength(1)
  for (const detail of details) expect(ctx.tempIds.resolve(detail.tempId).kind).toBe('unbound')
  for (const detail of details.slice(4)) detail.anchorId = rows[2]![4]
  const retry = await registry.execute(input, ctx)
  if (!retry.ok) throw new Error(retry.message)
  expect(store.getSnapshot().transactions).toHaveLength(2)
  const x = before.elements[rows[2]![4]!]!.position.x
  for (const id of retry.affectedIds.slice(0, 6))
    expect(store.getDocument().elements[id]!.position.x).toBe(x)
})

it('原第四列的 15 条详情随各自泳道展开，保持三层对应关系和原列间距', async () => {
  const session = await setupLanes()
  const { registry, ctx, store, rows, before } = session
  const details = Array.from({ length: 15 }, (_, i) => ({
    kind: 'shape',
    text: '详情' + i,
    tempId: 'tmp-detail-' + i,
    anchorId: rows[i % 3]![4],
  }))
  const input = call({ insertMode: 'swimlane', elements: details })
  const preview = await registry.dryRun(input, ctx)
  if (preview.kind !== 'plan') throw new Error(preview.error.message)
  expect(store.getDocument()).toBe(before)
  expect(preview.plan.updates).toHaveLength(12)
  const { elements, applied: result } = await insertAndRevert(session, input)
  expect(result.output).toMatchObject({ layoutWarnings: [] })
  for (const update of preview.plan.updates)
    expect(elements[update.id]!.position).toEqual(update.data!.position)
  for (const row of rows) {
    for (const id of row) {
      expect(elements[id]!.position.x).toBe(before.elements[id]!.position.x)
      expect(elements[id]!.position.y).toBe(elements[row[0]!]!.position.y)
    }
  }
  details.forEach((detail, i) => {
    const target = elements[detail.anchorId!]!
    const placed = elements[result.affectedIds[i]!]!
    expect(placed.position).toEqual(preview.plan.creates[i]!.data?.position)
    expect(placed.position.x).toBe(target.position.x)
    expect(placed.position.y).toBeGreaterThan(target.position.y + target.size.height)
    const next = rows[(i % 3) + 1]?.[0]
    if (next)
      expect(placed.position.y + placed.size.height).toBeLessThan(elements[next]!.position.y)
  })
})

it('同列分批展开时从旧详情末尾追加，后续泳道带着旧详情整行顺延', async () => {
  const { registry, ctx, store, rows, before } = await setupLanes()
  const stacks = rows.map((row) => [row[4]!])
  for (const [batch, indices] of [
    [0, 1, 2],
    [1, 1, 1],
    [0, 1, 2],
  ].entries()) {
    const previous = store.getDocument().elements
    const input = call({
      insertMode: 'swimlane',
      elements: indices.map((i, j) => ({
        kind: 'shape',
        anchorId: rows[i]![4],
        text: '详情' + batch + '-' + j,
        tempId: 'tmp-detail-' + batch + '-' + j,
      })),
    })
    const preview = await registry.dryRun(input, ctx)
    if (preview.kind !== 'plan') throw new Error(preview.error.message)
    const result = await registry.execute(input, ctx)
    if (!result.ok) throw new Error(result.message)
    expect(result.output).toMatchObject({ layoutWarnings: [] })
    const { elements } = store.getDocument()
    for (const update of preview.plan.updates)
      expect(elements[update.id]!.position).toEqual(update.data!.position)
    if (batch === 1)
      for (const id of [...rows[0]!, ...stacks[0]!]) expect(elements[id]).toEqual(previous[id])
    indices.forEach((i, j) => {
      const id = result.affectedIds[j]!
      expect(elements[id]!.position).toEqual(preview.plan.creates[j]!.data?.position)
      stacks[i]!.push(id)
    })
    for (const [i, row] of rows.entries()) {
      const anchor = elements[row[4]!]!
      for (const id of row)
        expect(elements[id]!.position).toEqual({
          x: before.elements[id]!.position.x,
          y: anchor.position.y,
        })
      let end = anchor.position.y + anchor.size.height
      for (const id of stacks[i]!.slice(1)) {
        const card = elements[id]!
        expect(card.position).toEqual({ x: anchor.position.x, y: end + 16 })
        end = card.position.y + card.size.height
      }
      const next = rows[i + 1]?.[0]
      if (next) expect(elements[next]!.position.y).toBeGreaterThanOrEqual(end + 24)
    }
  }
})

it('原行下方同列等宽卡片已有连线时保留原位，冲突时整批拒绝', async () => {
  const { registry, ctx, store, rows } = await setupLanes()
  const anchorId = rows[1]![4]!
  const detail = { kind: 'shape', anchorId, text: '详情', tempId: 'tmp-detail' }
  const first = await registry.execute(call({ insertMode: 'swimlane', elements: [detail] }), ctx)
  if (!first.ok) throw new Error(first.message)
  const link = await registry.execute(
    {
      toolName: 'connect_elements',
      callId: 'link',
      input: { connections: [{ fromId: anchorId, toId: first.affectedIds[0] }] },
    },
    ctx,
  )
  if (!link.ok) throw new Error(link.message)
  const before = store.getDocument()
  const input = call({ insertMode: 'swimlane', elements: [{ ...detail, tempId: 'tmp-next' }] })
  const preview = await registry.dryRun(input, ctx)
  const result = await registry.execute(input, ctx)
  expect(result).toMatchObject({ ok: false, code: 'invalid_params' })
  expect(preview).toEqual({ kind: 'error', error: result })
  expect(store.getDocument()).toBe(before)
})

it('无效锚点、局部写保护或不明确的插入关系不给出计划，修正后可复用临时 ID', async () => {
  const { registry, ctx, store, ids, before } = await setup(roadmap)
  const shape = { kind: 'shape', text: 'W6 PoC', tempId: 'tmp-poc', anchorId: ids[2] }
  for (const [insertMode, anchorId, restricted] of [
    ['roadmap', 'missing', false],
    ['swimlane', ids[1], false],
    ['roadmap', ids[2], true],
  ] as const) {
    const input = call({ insertMode, elements: [{ ...shape, anchorId }] })
    const scope = restricted ? createMentionScope('只改这里', [ids[2]!]) : undefined
    const options = { ...ctx, mentionScope: scope }
    const preview = await registry.dryRun(input, options)
    const result = await registry.execute(input, options)
    expect(result).toMatchObject({ ok: false, code: 'invalid_params' })
    expect(preview).toEqual({ kind: 'error', error: result })
    expect(store.getDocument()).toBe(before)
    expect(ctx.tempIds.resolve('tmp-poc').kind).toBe('unbound')
  }
  const retry = await registry.execute(call({ insertMode: 'roadmap', elements: [shape] }), ctx)
  expect(retry.ok).toBe(true)
})

it('普通自由布局插入同高的卡片不拆分已有连线', async () => {
  const { registry, ctx, store, ids, before } = await setup(roadmap)
  const target = before.elements[ids[3]!]!
  const input = call({
    avoidOverlap: true,
    elements: [
      {
        kind: 'shape',
        text: '独立说明',
        tempId: 'tmp-free',
        position: target.position,
        size: target.size,
      },
    ],
  })
  const result = await registry.execute(input, ctx)
  if (!result.ok) throw new Error(result.message)
  const elements = store.getDocument().elements
  expect(result.affectedIds).toHaveLength(1)
  expect(overlaps(target, elements[result.affectedIds[0]!]!)).toBe(false)
  for (const id of ids) expect(elements[id]).toEqual(before.elements[id])
})

it('branch 插入将新增分支放在父节点附近，不移动原图并验证撤销', async () => {
  const session = await setup({
    elements: [
      {
        kind: 'shape',
        tempId: 'tmp-parent',
        text: 'runBeforeToolCallWaterfall',
        position: { x: 560, y: 360 },
        size: { width: 280, height: 96 },
      },
      {
        kind: 'shape',
        tempId: 'tmp-sibling',
        text: 'runAfterToolCallWaterfall',
        position: { x: 560, y: 500 },
        size: { width: 280, height: 96 },
      },
      {
        kind: 'shape',
        tempId: 'tmp-neighbor',
        text: '插件结果映射',
        position: { x: 888, y: 360 },
        size: { width: 220, height: 96 },
      },
    ],
  })
  const { before, ids, registry, ctx } = session
  const input = call({
    insertMode: 'branch',
    elements: [
      {
        kind: 'shape',
        tempId: 'tmp-before-error',
        text: 'beforeToolCall 瀑布抛异常，进入失败汇合',
        anchorId: ids[0],
      },
    ],
  })
  const restricted = { ...ctx, mentionScope: createMentionScope('只改这里', [ids[1]!]) }
  expect((await registry.dryRun(input, restricted)).kind).toBe('error')
  expect((await registry.execute(input, restricted)).ok).toBe(false)
  const preview = await registry.dryRun(input, ctx)
  if (preview.kind !== 'plan') throw new Error(preview.error.message)
  const { elements, applied } = await insertAndRevert(session, input)
  expect(applied.affectedIds).toEqual(preview.plan.creates.map((n) => n.id))
  const inserted = elements[applied.affectedIds[0]!]!
  const parent = elements[ids[0]!]!
  expect(elements[applied.affectedIds[1]!]).toMatchObject({
    type: 'connector',
    fromId: parent.id,
    toId: inserted.id,
  })
  const distance = Math.hypot(
    inserted.position.x + inserted.size.width / 2 - (parent.position.x + parent.size.width / 2),
    inserted.position.y + inserted.size.height / 2 - (parent.position.y + parent.size.height / 2),
  )
  expect(distance).toBeLessThan(200)
  for (const siblingId of ids.slice(1)) {
    expect(overlaps(inserted, elements[siblingId]!)).toBe(false)
  }
  expect(elements[ids[1]!]).toEqual(before.elements[ids[1]!])
  expect(inserted.position).toEqual(preview.plan.creates[0]!.data?.position)
})

it.each([false, true])(
  'roadmap 插单同步首列短标题和末周批注，存在歧义时保留原题：%s',
  async (ambiguous) => {
    const heading = {
      kind: 'text',
      tempId: 'tmp-title',
      text: '商业化 12 周路线图',
      style: { fontSize: 22 },
    }
    const headers = ambiguous
      ? [heading, { ...heading, tempId: 'tmp-another', text: '渠道 12 周路线图' }]
      : [heading]
    const session = await setup({
      layout: 'roadmap',
      elements: [
        ...headers,
        ...roadmap.elements.map((item) =>
          item.tempId === 'tmp-note-5' ? { ...item, text: 'W12 复盘说明' } : item,
        ),
      ],
    })
    const { registry, ctx, ids, before } = session
    const first = headers.length
    const request = call({
      insertMode: 'roadmap',
      elements: [{ kind: 'shape', tempId: 'tmp-poc', text: 'W7-8 PoC', anchorId: ids[first + 2] }],
    })
    const preview = await registry.dryRun(request, ctx)
    if (preview.kind !== 'plan') throw new Error('插单预览失败')
    const { elements } = await insertAndRevert(session, request)
    expect(elements[ids[first + 5]!]).toMatchObject({ text: 'W13-14 复盘' })
    expect(elements[ids[first + 11]!]).toMatchObject({ text: 'W14 复盘说明' })
    if (ambiguous) {
      for (const id of ids.slice(0, first)) expect(elements[id]).toEqual(before.elements[id])
    } else {
      const titleId = ids[0]!
      expect(preview.plan.updates.find((item) => item.id === titleId)?.data?.text).toBe(
        '商业化 14 周路线图',
      )
      expect(elements[titleId]).toEqual({ ...before.elements[titleId], text: '商业化 14 周路线图' })
    }
  },
)

function manualRoadmap() {
  const cards = weeks.map((text, i) => ({
    kind: 'shape',
    text,
    tempId: 'tmp-stage-' + i,
    position: { x: i * 300, y: 220 },
    size: { width: 180, height: 80 },
  }))
  const edges = cards.slice(1).map((card, i) => ({
    kind: 'connector',
    tempId: 'tmp-dep-' + i,
    fromTempId: cards[i]!.tempId,
    toTempId: card.tempId,
    text: i === 3 ? 'W9 验收' : '',
  }))
  return [...cards, ...edges]
}

it.each(['其他计划', '普通说明'])('插单不改写首列上方的%s中的周数', async (source) => {
  const otherPlan = source === '其他计划'
  const title = {
    kind: 'text',
    tempId: 'tmp-title',
    text: '参考 12 周路线图',
    position: { x: 0, y: 40 },
    size: { width: 240, height: 46 },
    style: { fontSize: otherPlan ? 22 : 14 },
  }
  const unrelated = {
    kind: 'shape',
    tempId: 'tmp-other',
    text: 'W1-2 另一项目',
    position: { x: 0, y: 100 },
    size: { width: 180, height: 56 },
  }
  const session = await setup({
    elements: [title, ...manualRoadmap(), ...(otherPlan ? [unrelated] : [])],
  })
  const { elements } = await insertAndRevert(
    session,
    call({
      insertMode: 'roadmap',
      elements: [{ kind: 'shape', tempId: 'tmp-new', text: 'W7 PoC', anchorId: session.ids[3] }],
    }),
  )
  const titleId = session.ids[0]!
  expect(elements[titleId]).toEqual(session.before.elements[titleId])
  expect(elements[session.ids[6]!]).toMatchObject({ text: 'W13-14 复盘' })
})

it('插入双周阶段时同步总周数、上下批注和依赖边周次', async () => {
  const session = await setup({
    elements: [
      ...manualRoadmap(),
      {
        kind: 'text',
        tempId: 'tmp-title',
        text: '商业化 12 周路线图',
        position: { x: 0, y: 40 },
        size: { width: 1650, height: 60 },
      },
      ...[150, 330].map((y, i) => ({
        kind: 'text',
        tempId: 'tmp-label-' + i,
        text: 'W7 批注' + i,
        position: { x: 900, y },
        size: { width: 170, height: 44 },
      })),
    ],
  })
  const { elements } = await insertAndRevert(
    session,
    call({
      insertMode: 'roadmap',
      elements: [{ kind: 'shape', tempId: 'tmp-new', text: 'W7-8 PoC', anchorId: session.ids[2] }],
    }),
  )
  const labels = Object.values(elements).map((el) => ('text' in el ? el.text : ''))
  expect(labels).toEqual(
    expect.arrayContaining(['商业化 14 周路线图', 'W9 批注0', 'W9 批注1', 'W11 验收', 'W7-8 PoC']),
  )
})
