/**
 * 生成内容视野跟随与「适应」按内容缩放在工作台层面的回归(#146):
 * - 首轮生成和追问越界时按全部内容适配；只读轮次保留视角
 * - 生成过程中正在输入 / 按住指针时, 跟随延迟到操作结束
 * - 手工新建、拖动元素不触发视图跳变
 * - 「适应」: 非空画布按内容缩放并随舞台尺寸重算，空画布按画板适配
 *
 * jsdom 没有布局, 这里给舞台与画板装上与 1440×900 窗口实测一致的布局(1440×900 下的真机回归见
 * e2e/specs/f9-ux-audit/issue-146-content-fit-and-follow.spec.ts):
 *   舞台 836×836 位于 (248, 64), 上内边距 62、下内边距 84 → 安全区 y 126..816
 *   画板未变换时 (0,0) 位于 (67, 131), 变换原点为画板顶部中点
 *   按画板适配的缩放 = min((836 - 72) / 1200, (836 - 150) / 800) = 0.636666…
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { App } from '../App'
import { centerViewportOnBox, type StageLayout, type ViewportCenterRequest } from '../viewportFit'

type StageBox = NonNullable<ViewportCenterRequest['target']>

const STAGE = { x: 248, y: 64, width: 836, height: 836 }

/** 与 installStageLayout 装出来的布局等价的纯数据, 用来按需推导期望值 */
const LAYOUT: StageLayout = {
  stageRect: STAGE,
  paddingTop: 62,
  paddingBottom: 84,
  canvasOrigin: { x: 67, y: 131 },
  transformOrigin: { x: 599, y: -1 },
}

const ARTBOARD_SCALE = 764 / 1200

/** 统一指令栏底部常驻态空闲时的占位文案; Agent 运行中与等待确认时都会换成别的提示 */
const IDLE_PLACEHOLDER = '输入修改要求或继续添加内容，输入 @ 引用元素，/ 选择技能…'
const LAUNCHER_IDLE_PLACEHOLDER = '描述想画的流程图、架构图或思维导图，也可直接粘贴文档内容…'

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

function rectOf(box: { x: number; y: number; width: number; height: number }): DOMRect {
  return {
    ...box,
    top: box.y,
    left: box.x,
    right: box.x + box.width,
    bottom: box.y + box.height,
    toJSON: () => ({}),
  } as DOMRect
}

/** 给舞台与画板装上布局(jsdom 本身没有布局), 并触发一次重算 */
function installStageLayout(): void {
  const stage = document.querySelector<HTMLElement>('.canvas-stage')!
  const frame = stage.querySelector<HTMLElement>('.canvas-frame')!
  stage.getBoundingClientRect = () => rectOf(STAGE)
  frame.getBoundingClientRect = () => rectOf({ x: 284, y: 130, width: 764, height: 509.3 })
  // 画板在舞台内水平居中: 舞台内容宽 776, 画板 1200 → 左溢出 212, 加 30 内边距
  Object.defineProperty(frame, 'offsetLeft', { configurable: true, get: () => -182 })
  Object.defineProperty(frame, 'offsetTop', { configurable: true, get: () => 66 })
  Object.defineProperty(frame, 'offsetParent', { configurable: true, get: () => stage })
  Object.defineProperty(frame, 'clientLeft', { configurable: true, get: () => 1 })
  Object.defineProperty(frame, 'clientTop', { configurable: true, get: () => 1 })
  const real = window.getComputedStyle
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element) => {
    const style = real(element)
    if (element !== stage && element !== frame) return style
    return {
      ...style,
      paddingTop: '62px',
      paddingBottom: '84px',
      transformOrigin: '600px 0px',
    } as unknown as CSSStyleDeclaration
  })
  fireEvent(window, new Event('resize'))
}

function frameElement(): HTMLElement {
  return document.querySelector<HTMLElement>('.canvas-frame')!
}

/** 画板内联样式里的视图状态: translate(x, y) scale(s) */
function readView(): { x: number; y: number; scale: number } {
  const match = /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\((([\d.]+))\)/.exec(
    frameElement().style.transform,
  )
  expect(match, `画板 transform: ${frameElement().style.transform}`).not.toBeNull()
  return { x: Number(match![1]), y: Number(match![2]), scale: Number(match![4]) }
}

function elementGroups(): Element[] {
  return Array.from(document.querySelectorAll('.canvas-frame svg g[data-element-id]'))
}

function rightWorkbench(): HTMLElement {
  return screen.getByTestId('right-workbench')
}

async function openWorkspace(): Promise<void> {
  render(<App />)
  fireEvent.click(screen.getByTestId('toggle-right-workbench-btn'))
  await screen.findByTestId('right-workbench')
  installStageLayout()
  // 按画板适配的缩放已生效: 默认视图, 平移归零
  await waitFor(() => expect(readView().scale).toBeCloseTo(ARTBOARD_SCALE, 10))
  expect(readView()).toMatchObject({ x: 0, y: 0 })
}

function composerInput(): HTMLTextAreaElement {
  return screen.getByLabelText('指令输入') as HTMLTextAreaElement
}

function sendPrompt(prompt: string): void {
  const input = composerInput()
  fireEvent.change(input, { target: { value: prompt } })
  fireEvent.keyDown(input, { key: 'Enter' })
}

/**
 * 等 Agent 这一轮结束并落定。Mock 一轮没有定时器, 在 act 内的微任务里就会跑完, 所以不能先等
 * 「运行中」再等「空闲」(往往根本观察不到运行中); 改为等输入框回到空闲(运行中与等待确认时占位
 * 文案都会变), 再多等一拍让回合结束后的收尾(含视图跟随)落地。
 */
async function waitForTurnEnd(): Promise<void> {
  await waitFor(() => {
    const ph = composerInput().placeholder
    expect(
      ph === '输入指令，输入 @ 引用画布元素，或 / 选择技能…' ||
        ph === IDLE_PLACEHOLDER ||
        ph === LAUNCHER_IDLE_PLACEHOLDER,
    ).toBe(true)
  })
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 40))
  })
  expect(screen.queryByRole('button', { name: '停止' })).toBeNull()
}

/** 发送一条指令并等这一轮结束 */
async function generateOnce(expectedCount: number): Promise<void> {
  sendPrompt('生成示例流程图')
  await waitFor(() => expect(elementGroups()).toHaveLength(expectedCount))
  await waitForTurnEnd()
}

/** 等待并断言视图进入指定状态(跟随通过 220ms 过渡生效, 状态本身在下一次提交里就位) */
async function expectView(expected: { x: number; y: number; scale: number }): Promise<void> {
  await waitFor(() => {
    const view = readView()
    expect(view.x).toBe(expected.x)
    expect(view.y).toBe(expected.y)
    expect(view.scale).toBeCloseTo(expected.scale, 10)
  })
}

/** 示例首行在 y=70，宽度 880，安全区中心 (666,471)，各边预留 14px。 */
function expectedFit(bottom: number) {
  const scale = Math.min((836 - 28) / 880, (690 - 28) / (bottom - 70))
  return {
    x: Math.round(-scale) + 0,
    y: Math.round(471 - 130 - ((bottom + 70) / 2 + 1) * scale),
    scale,
  }
}

describe('视图跟随(#146)', () => {
  it('连续 4 轮生成: 每次扩展内容后完整适配全部节点', async () => {
    await openWorkspace()

    await generateOnce(6)
    await expectView(expectedFit(284))
    await generateOnce(12)
    await expectView(expectedFit(594))
    await generateOnce(18)
    await expectView(expectedFit(1110))
    await generateOnce(24)
    await expectView(expectedFit(1420))
  })

  it('只读轮次保留手动平移后的视图', async () => {
    await openWorkspace()
    await generateOnce(6)
    const initial = expectedFit(284)
    await expectView(initial)
    const manual = { ...initial, y: initial.y - 160 }

    // 先把视图平移到别处: 只读总结类的一轮不产生新元素, 视图不应被拉动
    fireEvent.wheel(document.querySelector('.canvas-stage')!, { deltaY: 160 })
    await expectView(manual)

    sendPrompt('总结一下当前谁改了什么')
    await waitForTurnEnd()

    expect(elementGroups()).toHaveLength(6)
    await expectView(manual)
  })

  it('手工新建与拖动元素不触发视图跳变', async () => {
    await openWorkspace()
    const stage = document.querySelector<HTMLElement>('.canvas-stage')!

    fireEvent.doubleClick(screen.getByTestId('toolbar-create-rectangle'))
    expect(elementGroups()).toHaveLength(1)
    await expectView({ x: 0, y: 0, scale: ARTBOARD_SCALE })

    // 拖动这个矩形: 元素位置改变, 视图不动
    const group = elementGroups()[0]!
    const svg = document.querySelector('.canvas-stage')!.querySelector('svg')!
    const readX = () => Number(group.querySelector('rect')!.getAttribute('x'))
    const beforeX = readX()
    const rect = group.querySelector('rect')!
    fireEvent.pointerDown(rect, { clientX: 300, clientY: 300, pointerId: 1, button: 0 })
    fireEvent.pointerMove(svg, { clientX: 340, clientY: 320, pointerId: 1 })
    fireEvent.pointerUp(svg, { clientX: 340, clientY: 320, pointerId: 1 })
    await waitFor(() => expect(readX()).toBe(beforeX + 40))
    await expectView({ x: 0, y: 0, scale: ARTBOARD_SCALE })

    // 舞台上按住指针(拖拽 / 平移)本身也不改变视图
    fireEvent.pointerDown(stage, { clientX: 500, clientY: 500, pointerId: 2, button: 0 })
    fireEvent.pointerUp(window, { clientX: 500, clientY: 500, pointerId: 2 })
    await expectView({ x: 0, y: 0, scale: ARTBOARD_SCALE })
  })

  /**
   * 前两次生成的内容本来可见, 第三次追加到画板之下需要跟随。
   * 先在指令框填入待发文本但不提交，等就地编辑或按住指针就绪后再点击发送按钮触发自动应用生成，
   * 从而精确覆盖「生成结束但用户仍在输入 / 按住指针时延迟跟随」。
   */
  async function armPendingGeneration(): Promise<void> {
    await openWorkspace()
    await generateOnce(6)
    await generateOnce(12)
    await expectView(expectedFit(594))
    fireEvent.change(composerInput(), { target: { value: '生成示例流程图' } })
    expect(elementGroups()).toHaveLength(12)
  }

  async function approveAndSettle(): Promise<void> {
    fireEvent.click(screen.getByRole('button', { name: '发送' }))
    await waitFor(() => expect(elementGroups()).toHaveLength(18))
    await waitForTurnEnd()
    // 留出视图跟随本该发生的时间(过渡 220ms)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400))
    })
  }

  it('生成过程中正在输入时, 跟随延迟到输入结束', async () => {
    await armPendingGeneration()

    // 双击画布空白处进入就地编辑, 输入了一半
    fireEvent.dblClick(document.querySelector('[data-role="canvas-background"]')!, {
      clientX: 300,
      clientY: 260,
    })
    const editor = screen.getByTestId('inline-text-editor')
    editor.focus()
    fireEvent.change(editor, { target: { value: '还没写完的文字' } })

    await approveAndSettle()
    // 这一轮已经结束、新增元素在视野之外, 但用户还在输入: 视图不动
    await expectView(expectedFit(594))

    // 焦点仍在编辑框里时保持不动; 清空草稿(输入结束)后才跟随
    expect(document.activeElement).toBe(editor)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 350))
    })
    await expectView(expectedFit(594))

    fireEvent.change(editor, { target: { value: '' } })
    await expectView(expectedFit(1110))
  })

  it('首击期间新一轮生成完成，直到指针离开才按最新节点重新适配', async () => {
    await armPendingGeneration()
    const pointer = { button: 0, pointerId: 1, clientX: 300, clientY: 300 }
    fireEvent.pointerDown(elementGroups()[0]!, pointer)
    fireEvent.pointerUp(window, pointer)
    await approveAndSettle()
    await expectView(expectedFit(594))
    fireEvent.pointerMove(window, { ...pointer, clientX: 380 })
    await expectView(expectedFit(1110))
  })

  it('生成过程中按住指针时, 跟随延迟到松开', async () => {
    await armPendingGeneration()
    const stage = document.querySelector<HTMLElement>('.canvas-stage')!

    // 用户在画布上按住了指针(拖拽元素 / 平移画布 / 框选)
    fireEvent.pointerDown(stage, { clientX: 500, clientY: 400, pointerId: 5, button: 0 })

    await approveAndSettle()
    await expectView(expectedFit(594))

    fireEvent.pointerUp(window, { clientX: 500, clientY: 400, pointerId: 5 })
    await expectView(expectedFit(1110))
  })
})

describe('「适应」按内容缩放(#146)', () => {
  function resizeStage(width: number): void {
    const stage = document.querySelector<HTMLElement>('.canvas-stage')!
    stage.getBoundingClientRect = () => rectOf({ ...STAGE, width })
    fireEvent(window, new Event('resize'))
  }

  it('空画板输入期间也保持缩放，取消后再适应最新宽度', async () => {
    await openWorkspace()
    fireEvent.dblClick(document.querySelector('[data-role="canvas-background"]')!, {
      clientX: 300,
      clientY: 260,
    })
    const editor = screen.getByTestId('inline-text-editor')
    resizeStage(680)
    fireEvent.change(editor, { target: { value: '继续输入' } })
    resizeStage(560)
    expect(readView().scale).toBeCloseTo(ARTBOARD_SCALE, 10)
    fireEvent.keyDown(editor, { key: 'Escape' })
    await waitFor(() => expect(readView().scale).toBe(0.5))
  })

  it('新打开的空行内编辑器保持原位，清空草稿和结束编辑都能恢复最后一次适配', async () => {
    await openWorkspace()
    await generateOnce(6)
    await expectView(expectedFit(284))
    const before = readView()
    fireEvent.dblClick(document.querySelector('[data-role="canvas-background"]')!, {
      clientX: 300,
      clientY: 260,
    })
    const editor = screen.getByTestId('inline-text-editor')
    expect(editor).toHaveValue('')
    resizeStage(680)
    expect(readView()).toEqual(before)
    fireEvent.change(editor, { target: { value: '输入中' } })
    resizeStage(560)
    expect(readView()).toEqual(before)
    fireEvent.change(editor, { target: { value: '' } })
    await waitFor(() => expect(readView().scale).toBeCloseTo((560 - 28) / 880, 10))
    fireEvent.change(editor, { target: { value: '继续编辑' } })
    resizeStage(STAGE.width)
    expect(readView().scale).toBeCloseTo((560 - 28) / 880, 10)
    fireEvent.keyDown(editor, { key: 'Escape' })
    await expectView(before)
  })

  it('指令框草稿延后舞台适配，清空后无需再次调整窗口', async () => {
    await openWorkspace()
    await generateOnce(6)
    await expectView(expectedFit(284))
    const input = composerInput()
    input.focus()
    fireEvent.change(input, { target: { value: '还未发送' } })
    resizeStage(560)
    expect(readView().scale).toBeCloseTo(expectedFit(284).scale, 10)
    fireEvent.change(input, { target: { value: '' } })
    await waitFor(() => expect(readView().scale).toBeCloseTo((560 - 28) / 880, 10))
  })

  it('指令框草稿提交为只读轮次后，恢复并保持舞台适配', async () => {
    await openWorkspace()
    await generateOnce(6)
    await expectView(expectedFit(284))
    const input = composerInput()
    input.focus()
    fireEvent.change(input, { target: { value: '总结一下当前谁改了什么' } })
    resizeStage(560)
    expect(readView().scale).toBeCloseTo(expectedFit(284).scale, 10)
    fireEvent.keyDown(input, { key: 'Enter' })
    await waitForTurnEnd()
    expect(elementGroups()).toHaveLength(6)
    await waitFor(() => expect(readView().scale).toBeCloseTo((560 - 28) / 880, 10))
    resizeStage(660)
    expect(readView().scale).toBeCloseTo((660 - 28) / 880, 10)
  })

  it.each(['平移', '缩放'])('画布首击后手动%s取消等待，重新适应不继承旧的手势', async (action) => {
    await openWorkspace()
    await generateOnce(6)
    await expectView(expectedFit(284))
    const node = elementGroups()[0]!
    const pointer = { button: 0, pointerId: 1, clientX: 300, clientY: 300 }
    const before = readView()
    fireEvent.pointerDown(node, pointer)
    resizeStage(560)
    fireEvent.pointerUp(window, pointer)
    expect(readView()).toEqual(before)
    if (action === '缩放') fireEvent.click(screen.getByTestId('zoom-in-btn'))
    else fireEvent.wheel(document.querySelector('.canvas-stage')!, { deltaY: 120 })
    await waitFor(() => expect(readView()).not.toEqual(before))
    const manual = readView()
    fireEvent.pointerMove(window, { ...pointer, clientX: 420 })
    resizeStage(660)
    expect(readView()).toEqual(manual)
    fireEvent.click(screen.getByTestId('zoom-fit-btn'))
    expect(readView().scale).toBeCloseTo((660 - 28) / 880, 10)
    resizeStage(760)
    expect(readView().scale).toBeCloseTo((760 - 28) / 880, 10)
  })

  it('画布为空时与原先一致: 放大并平移后点「适应」, 回到按画板适配、平移归零', async () => {
    await openWorkspace()

    fireEvent.click(screen.getByTestId('zoom-in-btn'))
    fireEvent.click(screen.getByTestId('zoom-in-btn'))
    fireEvent.wheel(document.querySelector('.canvas-stage')!, { deltaY: 160 })
    // 每次点「+」放大 10% 并取整到 5%: 64% → 75% → 85%
    await waitFor(() => expect(readView().scale).toBe(0.85))
    await waitFor(() => expect(readView().y).toBe(-160))

    fireEvent.click(screen.getByTestId('zoom-fit-btn'))
    await expectView({ x: 0, y: 0, scale: ARTBOARD_SCALE })
    expect(screen.getByTestId('zoom-reset-btn').textContent).toBe(
      `${Math.round(ARTBOARD_SCALE * 100)}%`,
    )
    expect(screen.getByTestId('zoom-fit-btn').className).toContain('active')
  })

  it('画板内的内容按可用宽度居中', async () => {
    await openWorkspace()
    await generateOnce(6)
    await generateOnce(12)

    fireEvent.click(screen.getByTestId('zoom-fit-btn'))
    // 画板中心横坐标为 666，安全区中心为 (666,471)，内容中心为 (600,332)。
    const scale = (836 - 28) / 880
    await expectView({ x: Math.round(-scale), y: Math.round(471 - 130 - 333 * scale), scale })
  })

  it('元素超出画板时按内容缩放并居中, 舞台尺寸变化后重新适配', async () => {
    await openWorkspace()
    for (let round = 1; round <= 4; round += 1) await generateOnce(round * 6)

    // 全部元素的包围盒: x 160..1040, y 70..1420(第 3、4 组在画板之下)
    // 逐边计算目标投影，取整误差由平移量吸收。内容中心 y=745。
    const expected = (height: number) => {
      const scale = (height - 28) / 1350
      return { x: 0, y: Math.round(126 + height / 2 - 130 - 746 * scale), scale }
    }
    fireEvent.click(screen.getByTestId('zoom-fit-btn'))
    await expectView(expected(690))
    expect(screen.getByTestId('zoom-fit-btn').className).toContain('active')

    // 窗口变矮(浏览器窗口缩小等): 内容适配态下随之重新适配
    const stage = document.querySelector<HTMLElement>('.canvas-stage')!
    const shorter = { ...STAGE, height: 700 }
    stage.getBoundingClientRect = () => rectOf(shorter)
    const resized = expected(554)
    await act(async () => {
      fireEvent(window, new Event('resize'))
    })
    await expectView(resized)

    // 用户主动缩放后退出内容适配态: 从当前视图出发, 不会跳回按画板适配
    fireEvent.click(screen.getByTestId('zoom-in-btn'))
    await waitFor(() =>
      expect(readView().scale).toBeCloseTo(Math.round((resized.scale + 0.1) * 20) / 20, 10),
    )
    expect(screen.getByTestId('zoom-fit-btn').className).not.toContain('active')
    // 主动缩放保持安全区中心下方的内容坐标不变。
    const anchor =
      shorter.y +
      LAYOUT.paddingTop +
      (shorter.height - LAYOUT.paddingTop - LAYOUT.paddingBottom) / 2 -
      LAYOUT.canvasOrigin.y -
      LAYOUT.transformOrigin.y
    expect((anchor - readView().y) / readView().scale).toBeCloseTo(
      (anchor - resized.y) / resized.scale,
      8,
    )
  })
})

describe('画板外的内容可达(#146)', () => {
  /** 左上角 y 等于指定画板坐标的最靠左的节点: 返回它的元素 ID 与画板坐标下的包围盒(SVG 属性即画板坐标) */
  function nodeAtCanvasY(y: number): { id: string; box: StageBox } {
    const bodies = elementGroups()
      .map((group) => ({ group, body: group.querySelector('rect, foreignObject') }))
      .filter(
        (item): item is { group: Element; body: Element } =>
          item.body !== null && Number(item.body.getAttribute('y')) === y,
      )
      .sort(
        (left, right) => Number(left.body.getAttribute('x')) - Number(right.body.getAttribute('x')),
      )
    expect(bodies.length, `应当存在 y=${y} 的节点`).toBeGreaterThan(0)
    const { group, body } = bodies[0]!
    return {
      id: group.getAttribute('data-element-id')!,
      box: {
        x: Number(body.getAttribute('x')),
        y,
        width: Number(body.getAttribute('width')),
        height: Number(body.getAttribute('height')),
      },
    }
  }

  it('滚轮平移范围随内容放大: 能滚到画板下方很远的元素, 到头时内容不会整块移丢', async () => {
    await openWorkspace()
    // 第 3 组起每组顺延 310: 第 6 组的步骤框在 y 1956..2040
    for (let round = 1; round <= 6; round += 1) await generateOnce(round * 6)
    fireEvent.click(screen.getByTestId('zoom-reset-btn'))
    const followed = readView()

    fireEvent.wheel(document.querySelector('.canvas-stage')!, { deltaY: 1600 })
    // 原先写死的下限是 -600; 现在可以继续向下滚到内容底部附近
    await waitFor(() => expect(readView().y).toBeLessThan(-1200))
    const scrolled = readView()
    expect(scrolled.x).toBe(followed.x)
    expect(scrolled.scale).toBe(1)
    // 到头时内容底部仍留在安全区顶边之下至少 80px
    const contentBottomOnPage = 131 + 2040
    expect(contentBottomOnPage + scrolled.y).toBeGreaterThanOrEqual(126 + 80 - 0.5)
  })

  it('点击执行记录里的元素引用: 画板外的元素被定位到可视区域中央并高亮', async () => {
    await openWorkspace()
    for (let round = 1; round <= 6; round += 1) await generateOnce(round * 6)

    // 第 6 组的第一个步骤框远在画板之下
    fireEvent.click(screen.getByTestId('zoom-reset-btn'))
    const target = nodeAtCanvasY(1956)
    const before = readView()
    const expected = centerViewportOnBox({
      source: { ...LAYOUT, pan: { x: before.x, y: before.y }, scale: before.scale },
      target: target.box,
    })!
    // 把它居中需要的纵向平移超过了原先 ±500 的夹取
    expect(Math.abs(expected.y)).toBeGreaterThan(500)

    // 先展开第 6 轮折叠摘要，再点击该轮执行记录中的元素引用 Chip（#197）
    const summaries = within(rightWorkbench()).getAllByTestId('exec-episode-summary')
    fireEvent.click(summaries.at(-1)!)
    fireEvent.click(within(rightWorkbench()).getByTitle(target.id))
    await expectView({ x: expected.x, y: expected.y, scale: before.scale })
    expect(
      document.querySelector(`g[data-element-id="${target.id}"]`)!.getAttribute('data-highlighted'),
    ).toBe('true')
  })
})

describe('工作台操作连续性 #270', () => {
  it('程序缩放自动停止过渡，滚轮立即接管，减弱动态效果时跳过', async () => {
    await openWorkspace()
    const zoom = () => fireEvent.click(screen.getByTestId('zoom-in-btn'))
    zoom()
    expect(frameElement()).toHaveClass('is-smooth-zoom')
    await waitFor(() => expect(frameElement()).not.toHaveClass('is-smooth-zoom'))
    zoom()
    expect(frameElement()).toHaveClass('is-smooth-zoom')
    fireEvent.wheel(document.querySelector('.canvas-stage')!, { deltaY: 5 })
    expect(frameElement()).not.toHaveClass('is-smooth-zoom')
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    try {
      zoom()
      expect(frameElement()).not.toHaveClass('is-smooth-zoom')
    } finally {
      vi.unstubAllGlobals()
    }
  })
  it('撤销上一轮后收起原地回执', async () => {
    await openWorkspace()
    sendPrompt('生成示例流程图')
    await screen.findByTestId('change-receipt')
    fireEvent.keyDown(document.body, { ctrlKey: true, key: 'z', code: 'KeyZ' })
    await waitFor(() => expect(screen.queryByTestId('change-receipt')).toBeNull())
  })
})
