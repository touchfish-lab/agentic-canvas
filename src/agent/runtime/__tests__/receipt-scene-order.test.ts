import { expect, it } from 'vitest'
import { createCanvasStore } from '../../../canvas/store'
import { createBuiltinToolRegistry } from '../../../tools/builtin'
import { createTempIdScope } from '../../../tools/temp-id'
import { EditReceipt } from '../../quality/edit-receipt'
import { sceneChanged } from '../../quality/receipt-facts'
import { makeShape, makeConnector } from '../../../tools/__tests__/fixtures/health-regressions'

const timeline = {
  template: 'timeline',
  title: '发展史',
  events: [
    { year: '1997', detail: '立项' },
    { year: '2008', detail: '上线' },
  ],
}
const phased = {
  ...timeline,
  events: timeline.events.map((event, i) => ({ ...event, phase: i ? '运营期' : '筹备期' })),
}

async function setup(prompt = '把时间轴分段上色') {
  const store = createCanvasStore()
  const registry = createBuiltinToolRegistry()
  const read = () => store.getDocument()
  let sequence = 0
  const tempIds = createTempIdScope(() => 'element-' + ++sequence)
  async function call(toolName: string, input: Record<string, unknown>, receipt?: EditReceipt) {
    const result = await registry.execute(
      { toolName, input, callId: 'call-' + ++sequence },
      {
        actorId: 'agent',
        episode: receipt ? 'edit' : 'seed',
        tempIds,
        store: {
          getDocument: read,
          apply(tx) {
            const applied = store.applyTransaction(tx)
            receipt?.captureCommit(tx, applied.affectedIds)
            return applied
          },
        },
      },
    )
    if (!result.ok) throw new Error(result.message)
    receipt?.record(result)
    return result.affectedIds.find((id) => read().elements[id]?.type === 'scene')
  }

  const sceneId = await call('create_scene', timeline)
  if (!sceneId) throw new Error('未创建时间轴')
  const receipt = new EditReceipt(prompt, read, 'edit')
  return {
    receipt,
    sceneId,
    update: (spec: typeof timeline | typeof phased = phased) =>
      call('update_elements', { updates: [{ elementId: sceneId, spec }] }, receipt),
    reflow: (spec?: typeof phased) =>
      call('reflow_scene', spec ? { sceneId, spec } : { sceneId }, receipt),
    async markText() {
      const child = Object.values(read().elements).find(
        (el) => el.sceneId === sceneId && el.type === 'text',
      )
      if (!child) throw new Error('时间轴缺少文本子元素')
      const updates = [{ elementId: child.id, style: { foo: 'unrendered' } }]
      await call('update_elements', { updates }, receipt)
      return read().elements[child.id]
    },
    createOther: () =>
      call('create_scene', { ...phased, title: '另一张', placement: 'below' }, receipt),
    visible: () =>
      Object.values(read().elements).flatMap((element) =>
        element.sceneId === sceneId && 'text' in element ? [element.text] : [],
      ),
  }
}

type SceneTest = Awaited<ReturnType<typeof setup>>

function expectPending({ receipt, sceneId }: SceneTest) {
  const { repair } = receipt.finish('已完成')
  expect(repair).toEqual(expect.stringContaining('reflow_scene'))
  expect(repair).toContain(sceneId)
  const final = receipt.finish('已完成')
  expect(final.repair).toBeUndefined()
  expect(final.text).toContain('「发展史」')
  expect(final.text).toContain('图面未更新')
  return repair
}

function expectSettled({ receipt }: SceneTest) {
  const result = receipt.finish('已完成')
  expect(result.repair).toBeUndefined()
  expect(result.text).not.toContain('图面未更新')
}

it('先按旧配置重排再改规格，早先重建的子元素不能抵消缺口', async () => {
  const scene = await setup()
  await scene.reflow()
  await scene.update()
  expect(scene.visible()).not.toContain('筹备期')
  expectPending(scene)
})

it('禁止重排不能阻断独立的预算缺项补做', async () => {
  const scene = await setup('修改场景配置，不要重排，把预算改为 2000')
  await scene.update()
  const { repair } = scene.receipt.finish('已完成')
  expect(repair).toBeDefined()
  expect(repair).not.toContain('reflow_scene')
  expect(scene.receipt.finish('已完成').repair).toBeUndefined()
})

it('按图形文字和连线路径的实际渲染字段判断图面变化', () => {
  const shape = makeShape('item', '卡片', 0, 0, 'scene')
  const connector = { ...makeConnector('item', 'a', 'b'), sceneId: 'scene' }
  const changed = (item: typeof shape | typeof connector, style: Record<string, unknown>) =>
    sceneChanged('scene', { item }, { item: { ...item, style: { ...item.style, ...style } } }, [
      'item',
    ])
  const background = { ...shape, text: '' }
  expect(changed(background, { fontWeight: 700, textAlign: 'right', color: '#f00' })).toBe(false)
  expect(changed(background, { fill: '#f00' })).toBe(true)
  expect(changed(shape, { fontWeight: 700 })).toBe(true)
  expect(changed(shape, { textAlign: 'right' })).toBe(true)
  expect(changed(connector, { pathStyle: 'bezier' })).toBe(true)
  expect(changed(shape, { opacity: 0.5 })).toBe(false)
  expect(changed(connector, { opacity: 0.5 })).toBe(false)
})

it.each([false, true])('更新规格并重排后不再提示补做（同一事务 %s）', async (atomic) => {
  const scene = await setup()
  if (atomic) await scene.reflow(phased)
  else {
    await scene.update()
    await scene.reflow()
  }
  expect(scene.visible()).toEqual(expect.arrayContaining(['筹备期', '运营期']))
  expectSettled(scene)
})

it('其他场景新生成相同的阶段文字，不算当前场景已重排', async () => {
  const scene = await setup()
  await scene.update()
  const other = await scene.createOther()
  expect(other).toBeDefined()
  expect(scene.visible()).not.toContain('筹备期')
  expect(expectPending(scene)).not.toContain(other)
})

it('第一次分段已重排，之后又改了阶段名，仍须按最新配置重排', async () => {
  const scene = await setup()
  await scene.update()
  await scene.reflow()
  await scene.update({
    ...phased,
    events: phased.events.map((event, i) => (i ? event : { ...event, phase: '启动期' })),
  })
  expect(scene.visible()).toContain('筹备期')
  expect(scene.visible()).not.toContain('启动期')
  expectPending(scene)
})

it('重排后只把规格改回轮初值，图面仍显示中间版本', async () => {
  const scene = await setup()
  await scene.reflow(phased)
  await scene.update(timeline)
  expect(scene.visible()).toContain('筹备期')
  expectPending(scene)
})

it('重排后再次写入同一份规格，不要求重复重排', async () => {
  const scene = await setup()
  await scene.reflow(phased)
  await scene.update()
  expect(scene.visible()).toContain('筹备期')
  expectSettled(scene)
})

it('改规格后只写入未参与渲染的样式字段，不能抵消缺口', async () => {
  const scene = await setup()
  const before = scene.visible()
  await scene.update()
  expect(await scene.markText()).toMatchObject({ style: { foo: 'unrendered' } })
  expect(scene.visible()).toEqual(before)
  expectPending(scene)
})

it('未重排就撤回规格变化，另一张图的写入不应引发原图重排', async () => {
  const scene = await setup()
  const before = scene.visible()
  await scene.update()
  await scene.update(timeline)
  await scene.createOther()
  expect(scene.visible()).toEqual(before)
  expectSettled(scene)
})
