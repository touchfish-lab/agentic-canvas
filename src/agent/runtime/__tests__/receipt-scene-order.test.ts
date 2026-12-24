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

async function setup() {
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
  const receipt = new EditReceipt({ read, episode: 'edit' })
  return {
    receipt,
    sceneId,
    update: (spec: typeof timeline | typeof phased = phased) =>
      call('update_elements', { updates: [{ elementId: sceneId, spec }] }, receipt),
    reflow: (spec?: typeof phased) =>
      call('reflow_scene', spec ? { sceneId, spec } : { sceneId }, receipt),
    visible: () =>
      Object.values(read().elements).flatMap((element) =>
        element.sceneId === sceneId && 'text' in element ? [element.text] : [],
      ),
  }
}

it('按元素快照准确判断场景子元素在提交前后的变更', () => {
  const shape = makeShape('item', '卡片', 0, 0, 'scene')
  const connector = { ...makeConnector('item', 'a', 'b'), sceneId: 'scene' }
  const changed = (item: typeof shape | typeof connector, style: Record<string, unknown>) =>
    sceneChanged('scene', { item }, { item: { ...item, style: { ...item.style, ...style } } }, [
      'item',
    ])
  expect(changed(shape, { fontWeight: 700 })).toBe(true)
  expect(changed(shape, { textAlign: 'right' })).toBe(true)
  expect(changed(connector, { pathStyle: 'bezier' })).toBe(true)
  expect(sceneChanged('scene', { item: shape }, { item: shape }, ['item'])).toBe(false)
})

it.each([false, true])(
  '更新规格并重排后 EditReceipt 准确记录真实变更且保留助手原文（同一事务 %s）',
  async (atomic) => {
    const scene = await setup()
    if (atomic) await scene.reflow(phased)
    else {
      await scene.update()
      await scene.reflow()
    }
    expect(scene.visible()).toEqual(expect.arrayContaining(['筹备期', '运营期']))
    const verdict = scene.receipt.finish('已将时间轴按筹备期与运营期分段上色并重排。')
    expect(verdict.text).toBe('已将时间轴按筹备期与运营期分段上色并重排。')
    expect(verdict.summary.changed).toBe(true)
    expect(verdict.summary.changes.length).toBeGreaterThan(0)
  },
)
