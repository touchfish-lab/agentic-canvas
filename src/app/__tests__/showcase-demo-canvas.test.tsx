/**
 * 展示页「加载系统架构图演示」与离开展示页后的地址栏(issue #151):
 * - 画布为空 / 非空时点「加载系统架构图演示」都新建并打开一张演示画布,元素数等于模板元素数;
 * - 原画布留在左侧「最近画布」里且元素数不变,并出现一次轻提示说明已新建演示画布;
 * - 加载后视图按内容适配;
 * - 离开展示页的任一路径都去掉地址栏里的 `view=showcase`,其余参数与历史记录保持不变;
 * - 「继续编辑当前画布」与点击主题按钮不改变画布内容;
 * - 协同模式下模板只发往演示画布自己的房间,不会发到原画布所在的房间。
 *
 * 真机回归见 e2e/specs/f9-ux-audit/issue-151-showcase-demo-canvas.spec.ts。
 *
 * jsdom 没有布局:「按内容适配」用例给舞台与画板装上与 1440×900 窗口实测一致的布局
 * (与 viewport-follow-and-content-fit.test.tsx 相同):
 *   舞台 836×836 位于 (248, 64),上内边距 62、下内边距 84,画板未变换时 (0,0) 位于 (67, 131)
 * 并把模板整体平移到画板之外——当前模板都在画板内,「适应」的结果与刚进入工作区时的默认视图相同,
 * 只有内容超出画板时才能分辨「确实做过一次适应」与「只是默认视图」。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { App } from '../App'
import { saveCollabModePreference } from '../../canvas/collab/client'
import {
  CANVAS_SESSIONS_STORAGE_KEY,
  type CanvasSession,
  type CanvasSessionState,
} from '../canvasSessions'
import { createTemplateElements, type TemplateId } from '../templates'
import type { CanvasVisualTheme } from '../../canvas/renderer/theme'
import type { AttributedTransaction } from '../../shared/transaction'
import { collectContentBox, fitViewportToContent, type StageLayout } from '../viewportFit'

/** 模板向右平移的距离:平移后内容整体落在画板(宽 1200)之外 */
const TEMPLATE_SHIFT_X = 1500

/** 只在「按内容适配」用例里平移模板,其余用例仍用真实模板 */
let shiftTemplateOutsideArtboard = false

vi.mock('../templates', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../templates')>()
  return {
    ...actual,
    createTemplateElements: (template: TemplateId, theme?: CanvasVisualTheme) =>
      actual.createTemplateElements(template, theme).map((element) =>
        shiftTemplateOutsideArtboard
          ? {
              ...element,
              position: { x: element.position.x + TEMPLATE_SHIFT_X, y: element.position.y },
            }
          : element,
      ),
  }
})

const STAGE = { x: 248, y: 64, width: 836, height: 836 }

/** 与 installStageLayout 装出来的布局等价的纯数据 */
const LAYOUT: StageLayout = {
  stageRect: STAGE,
  paddingTop: 62,
  paddingBottom: 84,
  canvasOrigin: { x: 67, y: 131 },
  transformOrigin: { x: 599, y: -1 },
}

const ARTBOARD_SCALE = 764 / 1200

/** 协同连接上客户端发出的消息帧(只取断言用得到的字段) */
interface SentFrame {
  readonly type: string
  readonly roomId?: string
  readonly transaction?: AttributedTransaction
}

/** 协同连接上客户端发出的全部消息帧,按发出顺序 */
let sentFrames: SentFrame[] = []

/** 假的协同连接:建连后立刻打开,并把客户端发出的每一帧记下来 */
class FakeWebSocket {
  static readonly OPEN = 1
  readyState = 0
  onopen: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  onclose: (() => void) | null = null
  onerror: (() => void) | null = null

  constructor() {
    // 客户端在构造之后才挂上 onopen,所以放到微任务里再「建连成功」
    queueMicrotask(() => {
      this.readyState = FakeWebSocket.OPEN
      this.onopen?.()
    })
  }

  send(data: string) {
    sentFrames.push(JSON.parse(data) as SentFrame)
  }

  close() {
    this.readyState = 3
  }
}

/** 演示画布的名称:左侧「最近画布」与轻提示里用的都是它 */
const DEMO_TITLE = '系统架构图演示'

/** 画布上渲染出来的元素数量(连线与场景容器不计) */
function renderedElementCount(): number {
  return document.querySelectorAll('.canvas-frame svg g[data-element-id]').length
}

function readSessions(): CanvasSessionState {
  const raw = window.localStorage.getItem(CANVAS_SESSIONS_STORAGE_KEY)
  expect(raw, '画布会话应已写入本地存储').not.toBeNull()
  return JSON.parse(raw!) as CanvasSessionState
}

function elementCountOf(session: CanvasSession | undefined): number {
  return Object.keys(session?.document.elements ?? {}).length
}

/** 左侧「最近画布」列表里的全部条目 */
function recentItems(): HTMLElement[] {
  return Array.from(document.querySelectorAll<HTMLElement>('.recent-item'))
}

function recentItemOf(canvasId: string): HTMLElement {
  const item = recentItems().find((candidate) => candidate.dataset.canvasId === canvasId)
  expect(item, `「最近画布」里应有画布 ${canvasId}`).not.toBeUndefined()
  return item!
}

function renderApp() {
  return render(<App autoSyncProviderSettings={false} />)
}

/** 进入空白画布工作区并新建指定数量的矩形 */
async function enterWorkspaceWithElements(count: number): Promise<void> {
  renderApp()
  fireEvent.click(await screen.findByRole('button', { name: '从空白画布开始' }))
  await screen.findByTestId('right-workbench')
  for (let index = 0; index < count; index += 1) {
    fireEvent.click(screen.getByTestId('toolbar-create-rectangle'))
  }
  await waitFor(() => expect(renderedElementCount()).toBe(count))
}

/** 从顶栏「更多画布操作」菜单打开展示页 */
async function openShowcaseFromMenu(): Promise<void> {
  fireEvent.click(screen.getByTestId('canvas-more-btn'))
  fireEvent.click(await screen.findByTestId('open-showcase-menu-item'))
  await screen.findByTestId('showcase-page')
}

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

/** 给舞台与画板装上布局(jsdom 本身没有布局),并触发一次重算 */
function installStageLayout(): void {
  const stage = document.querySelector<HTMLElement>('.canvas-stage')!
  const frame = stage.querySelector<HTMLElement>('.canvas-frame')!
  stage.getBoundingClientRect = () => rectOf(STAGE)
  frame.getBoundingClientRect = () => rectOf({ x: 284, y: 130, width: 764, height: 509.3 })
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

/** 画板内联样式里的视图状态:translate(x, y) scale(s) */
function readView(): { x: number; y: number; scale: number } {
  const frame = document.querySelector<HTMLElement>('.canvas-frame')!
  const match = /translate\(([-\d.]+)px, ([-\d.]+)px\) scale\(([\d.]+)\)/.exec(
    frame.style.transform,
  )
  expect(match, `画板 transform: ${frame.style.transform}`).not.toBeNull()
  return { x: Number(match![1]), y: Number(match![2]), scale: Number(match![3]) }
}

/** 等指定数量的动画帧:工作台在下一帧执行的「适应」在这期间落地 */
async function nextFrames(count: number): Promise<void> {
  await act(async () => {
    for (let index = 0; index < count; index += 1) {
      await new Promise<void>((resolve) => window.requestAnimationFrame(() => resolve()))
    }
  })
}

/** 断言加载演示后的状态:演示画布已打开、会话数 +1、原画布不变、轻提示出现一次 */
function expectDemoLoaded(before: CanvasSessionState, originalElementCount: number): void {
  const templateCount = createTemplateElements('architecture').length
  expect(templateCount).toBeGreaterThan(0)
  expect(renderedElementCount()).toBe(templateCount)

  const after = readSessions()
  expect(after.sessions).toHaveLength(before.sessions.length + 1)
  const demo = after.sessions.find((session) => session.id === after.activeId)
  expect(demo?.title).toBe(DEMO_TITLE)
  expect(elementCountOf(demo)).toBe(templateCount)

  // 原画布仍在,元素数不变
  const originalId = before.activeId
  const original = after.sessions.find((session) => session.id === originalId)
  expect(original, '原画布应仍在会话列表里').not.toBeUndefined()
  expect(elementCountOf(original)).toBe(originalElementCount)

  // 左侧「最近画布」:两张都在,原画布标着元素数,演示画布是当前画布
  expect(recentItems()).toHaveLength(before.sessions.length + 1)
  expect(recentItemOf(originalId).textContent).toContain(`${originalElementCount} 项`)
  expect(recentItemOf(after.activeId).textContent).toContain('当前')

  // 只出现一次轻提示,说明已新建演示画布
  expect(screen.getAllByTestId('app-global-toast')).toHaveLength(1)
  expect(screen.getByTestId('app-global-toast')).toHaveTextContent(
    `已新建演示画布「${DEMO_TITLE}」`,
  )
}

/** 展示页的三个离开展示页的入口(「加载演示」在另外的用例里覆盖) */
const EXIT_PATHS = [
  { label: '页眉的「返回当前画布 / 进入工作台」', testId: 'showcase-enter-workspace' },
  { label: '「继续编辑当前画布 / 立即进入工作台」', testId: 'showcase-start-blank' },
  { label: '主题预览卡', testId: 'showcase-preset-obsidian-focus' },
] as const

describe('展示页「加载系统架构图演示」(issue #151)', () => {
  beforeEach(() => {
    window.localStorage.clear()
    window.sessionStorage.clear()
    window.history.replaceState({}, '', '/')
    sentFrames = []
    vi.stubEnv('VITE_AGENT_PROVIDER', 'mock')
    vi.stubEnv('VITE_AGENT_MODEL', '')
  })

  afterEach(() => {
    cleanup()
    shiftTemplateOutsideArtboard = false
    window.history.replaceState({}, '', '/')
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it('画布非空时点「加载系统架构图演示」:新建并打开演示画布,会话数 +1,原画布元素数不变', async () => {
    await enterWorkspaceWithElements(2)
    const before = readSessions()
    expect(elementCountOf(before.sessions[0])).toBe(2)

    await openShowcaseFromMenu()
    // 画布非空时,「继续编辑」按钮的文案说明它会回到当前画布
    expect(screen.getByTestId('showcase-start-blank')).toHaveTextContent('继续编辑当前画布')

    fireEvent.click(screen.getByTestId('showcase-demo-arch'))
    await screen.findByTestId('right-workbench')
    expect(screen.queryByTestId('showcase-page')).toBeNull()
    expectDemoLoaded(before, 2)

    // 两张画布互不覆盖:切回原画布还是 2 个元素,再切回演示画布是完整的模板
    const demoId = readSessions().activeId
    fireEvent.click(recentItemOf(before.activeId))
    await waitFor(() => expect(renderedElementCount()).toBe(2))
    fireEvent.click(recentItemOf(demoId))
    await waitFor(() =>
      expect(renderedElementCount()).toBe(createTemplateElements('architecture').length),
    )
  })

  it('画布为空时经地址栏进入展示页再点「加载系统架构图演示」:同样新建演示画布,并清掉地址栏里的 view=showcase', async () => {
    window.history.replaceState({}, '', '/?view=showcase')
    renderApp()
    await screen.findByTestId('showcase-page')
    expect(screen.getByTestId('showcase-start-blank')).toHaveTextContent('立即进入工作台')
    const before = readSessions()
    expect(elementCountOf(before.sessions[0])).toBe(0)

    const historyLength = window.history.length
    fireEvent.click(screen.getByTestId('showcase-demo-arch'))
    await screen.findByTestId('right-workbench')
    expectDemoLoaded(before, 0)

    // 地址栏与实际页面一致:没有展示页参数,也没有新增历史记录
    expect(window.location.search).toBe('')
    expect(window.location.pathname).toBe('/')
    expect(window.history.length).toBe(historyLength)

    // 按当前地址重新打开应用(等同刷新):进入的是工作区,不再回到展示页
    cleanup()
    renderApp()
    await screen.findByTestId('right-workbench')
    expect(screen.queryByTestId('showcase-page')).toBeNull()
    expect(recentItemOf(readSessions().activeId).textContent).toContain(DEMO_TITLE)
    expect(renderedElementCount()).toBe(createTemplateElements('architecture').length)
  })

  it.each(EXIT_PATHS)(
    '经$label 离开展示页:地址栏去掉 view=showcase,其余参数与历史记录保持不变',
    async ({ testId }) => {
      await enterWorkspaceWithElements(2)
      cleanup()

      // 经地址栏进入展示页,并带上一个与展示页无关的参数
      window.history.replaceState({}, '', '/?view=showcase&trace=1')
      const historyLength = window.history.length
      renderApp()
      await screen.findByTestId('showcase-page')

      fireEvent.click(screen.getByTestId(testId))
      await screen.findByTestId('right-workbench')
      expect(screen.queryByTestId('showcase-page')).toBeNull()
      expect(window.location.search).not.toContain('view=showcase')
      expect(window.location.search).toBe('?trace=1')
      expect(window.location.pathname).toBe('/')
      expect(window.history.length).toBe(historyLength)
      await waitFor(() => expect(renderedElementCount()).toBe(2))

      // 按当前地址重新打开应用(等同刷新):停留在工作区,不再回到展示页
      cleanup()
      renderApp()
      await screen.findByTestId('right-workbench')
      expect(screen.queryByTestId('showcase-page')).toBeNull()
      await waitFor(() => expect(renderedElementCount()).toBe(2))
      expect(window.location.search).toBe('?trace=1')
    },
  )

  it('「继续编辑当前画布」与点击主题按钮都不改变画布内容,也不新建画布', async () => {
    await enterWorkspaceWithElements(2)
    const before = readSessions()

    await openShowcaseFromMenu()
    fireEvent.click(screen.getByTestId('showcase-start-blank'))
    await screen.findByTestId('right-workbench')
    expect(renderedElementCount()).toBe(2)
    expect(readSessions()).toEqual(before)

    await openShowcaseFromMenu()
    fireEvent.click(screen.getByTestId('showcase-preset-obsidian-focus'))
    await screen.findByTestId('right-workbench')
    expect(document.querySelector('.app-shell')?.getAttribute('data-preset')).toBe('obsidian-focus')
    expect(renderedElementCount()).toBe(2)
    expect(readSessions()).toEqual(before)

    // 没有新建画布,也就没有「已新建演示画布」的轻提示
    expect(screen.queryByTestId('app-global-toast')).toBeNull()
    expect(recentItems()).toHaveLength(1)
  })

  it('演示画布加载后视图按内容适配:内容超出画板时,与对同一内容点「适应」的结果一致', async () => {
    shiftTemplateOutsideArtboard = true
    renderApp()
    fireEvent.click(await screen.findByTestId('open-showcase-btn'))
    await screen.findByTestId('showcase-page')

    fireEvent.click(screen.getByTestId('showcase-demo-arch'))
    // 工作台已挂载:给舞台装上布局,下一帧执行的「适应」就能量到舞台
    installStageLayout()

    const contentBox = collectContentBox(createTemplateElements('architecture'))!
    const expected = fitViewportToContent({
      layout: LAYOUT,
      contentBox,
      canvasSize: { width: 1200, height: 800 },
      minScale: 0.25,
      maxScale: 2.5,
    })!
    // 前提:平移后的内容超出画板,「适应」的结果与默认的按画板适配不同
    expect(expected.exceedsArtboard).toBe(true)
    expect(expected.scale).not.toBeCloseTo(ARTBOARD_SCALE, 3)

    await nextFrames(3)
    expect(readView()).toEqual({ x: expected.pan.x, y: expected.pan.y, scale: expected.scale })
    expect(screen.getByTestId('zoom-fit-btn').className).toContain('active')
  })

  it('协同模式下加载演示:模板只发往演示画布自己的房间,不会发到原画布所在的房间', async () => {
    saveCollabModePreference('collab')
    vi.stubGlobal('WebSocket', FakeWebSocket)
    await enterWorkspaceWithElements(2)
    // 协同连接已建立,并已加入原画布的房间
    await waitFor(() => expect(sentFrames.filter((frame) => frame.type === 'join')).toHaveLength(1))
    const originalId = readSessions().activeId

    await openShowcaseFromMenu()
    fireEvent.click(screen.getByTestId('showcase-demo-arch'))
    await screen.findByTestId('right-workbench')
    const demoId = readSessions().activeId
    expect(demoId).not.toBe(originalId)

    // 加入房间的顺序:原画布的房间 → 演示画布的房间
    expect(
      sentFrames.filter((frame) => frame.type === 'join').map((frame) => frame.roomId),
    ).toEqual([originalId, demoId])

    // 模板事务只发往演示画布的房间
    const txFrames = sentFrames.filter((frame) => frame.type === 'tx')
    const templateSize = createTemplateElements('architecture').length
    const templateFrames = txFrames.filter(
      (frame) => (frame.transaction?.operations.length ?? 0) === templateSize,
    )
    expect(templateFrames).toHaveLength(1)
    expect(templateFrames[0]?.roomId).toBe(demoId)

    // 原画布所在的房间只收到过原画布上的两次改动(各 1 个操作)
    expect(
      txFrames
        .filter((frame) => frame.roomId === originalId)
        .map((frame) => frame.transaction?.operations.length),
    ).toEqual([1, 1])
  })
})
