import { StrictMode } from 'react'
import { describe, expect, it, afterEach, beforeEach, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { App } from '../App'
import { LocalStorageNamespaceAdapter } from '../../shared/persistence'
import { AGENT_MODE_KEY } from '../modePreference'

afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
})
beforeEach(() => {
  window.localStorage.clear()
})

function enterWorkspace(): void {
  expect(document.querySelector('.canvas-stage')).not.toBeNull()
}

function openDrawer(): HTMLElement {
  if (screen.queryByTestId('right-workbench') === null) {
    fireEvent.click(screen.getByTestId('toggle-right-workbench-btn'))
  }
  return screen.getByTestId('right-workbench')
}

describe('App 组装冒烟(M1 任务 5.3/6.3/6.4 & #191 画布即主界面)', () => {
  it('冷启动直接进入画布工作台, 不渲染首页 LandingHero, 抽屉默认收起', () => {
    render(<App />)

    expect(document.querySelector('main.landing')).toBeNull()
    expect(screen.queryByText('画成一张图')).toBeNull()
    expect(document.querySelector('[data-component="canvas-view"]')).not.toBeNull()
    expect(screen.queryByTestId('right-workbench')).toBeNull()
  })

  it('顶栏展开 AI 助手并聚焦输入框', async () => {
    render(<App />)

    fireEvent.click(screen.getByTestId('toggle-right-workbench-btn'))

    expect(screen.getByTestId('right-workbench')).toBeTruthy()
    await waitFor(() => {
      expect(screen.getByLabelText('指令输入')).toHaveFocus()
    })
  })

  it('未配置时仅当前输入区显示 Mock 选择器', () => {
    // 开发者本地可能已有 .env(vitest 会加载),必须显式置空才能锁定「未配置」分支
    vi.stubEnv('VITE_AGENT_PROVIDER', 'mock')
    vi.stubEnv('VITE_AGENT_MODEL', '')
    render(<App />)

    expect(screen.queryByRole('combobox', { name: 'Agent 模式' })).toBeNull()
    expect(screen.queryByTestId('topbar-model-setup-btn')).toBeNull()
    expect(screen.getByTestId('model-config-trigger')).toHaveTextContent('Mock（离线演示）')
    expect(document.querySelector('.composer-model-readout')).toBeNull()
    openDrawer()
    expect(within(screen.getByTestId('right-workbench')).getByTestId('model-config-trigger')).toBe(
      screen.getByTestId('model-config-trigger'),
    )
    expect(document.querySelector('.composer-model-readout')).toBeNull()
  })

  it('画布视图: 输入区可切换模式, Inspector 同步更新', () => {
    vi.stubEnv('VITE_AGENT_PROVIDER', 'openai-compatible')
    vi.stubEnv('VITE_AGENT_MODEL', 'gpt-4o-mini')
    const { container } = render(<App />)
    enterWorkspace()

    fireEvent.click(screen.getByTestId('model-config-trigger'))
    fireEvent.click(screen.getByRole('option', { name: /gpt-4o-mini/ }))
    expect(window.localStorage.getItem(AGENT_MODE_KEY)).toBe('real')
    // 展开抽屉切到检查器:模式标签与输入区取自同一 runtimeLabel,切换后应同步为 OpenAI
    openDrawer()
    fireEvent.click(screen.getByTestId('right-tab-inspector'))
    const inspector = container.querySelector('.inspector')
    expect(inspector?.textContent ?? container.textContent ?? '').toContain('OpenAI')
  })

  it('配置真实 provider 后可切换模式并持久化选择', async () => {
    vi.stubEnv('VITE_AGENT_PROVIDER', 'openai-compatible')
    vi.stubEnv('VITE_AGENT_MODEL', 'gpt-4o-mini')
    render(<App />)
    enterWorkspace()

    expect(screen.getByTestId('model-config-trigger')).toHaveTextContent('Mock（离线演示）')
    fireEvent.click(screen.getByTestId('model-config-trigger'))
    fireEvent.click(screen.getByRole('option', { name: /gpt-4o-mini/ }))
    await waitFor(() =>
      expect(screen.getByTestId('model-config-trigger')).toHaveTextContent('gpt-4o-mini'),
    )
    expect(window.localStorage.getItem(AGENT_MODE_KEY)).toBe('real')
  })

  it('空画布启动: 工具栏与画布渲染, 无恢复提示', () => {
    const { getByTestId } = render(<App />)
    enterWorkspace()

    expect(getByTestId('toolbar-create-text')).toBeTruthy()
    expect(screen.queryByText('元素 0')).toBeNull()
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(0)
    expect(document.querySelector('[data-component="canvas-view"] svg')).not.toBeNull()
    expect(document.querySelector('[data-testid="restore-warning"]')).toBeNull()
  })

  it('统一画布指令栏支持粘贴图片并显示缩略图', async () => {
    render(<App />)
    enterWorkspace()
    const file = new File([new Uint8Array([1, 2, 3])], 'canvas-pasted.png', {
      type: 'image/png',
    })
    const commandBar = screen.getByTestId('command-bar-launcher')
    fireEvent.paste(within(commandBar).getByLabelText('指令输入'), {
      clipboardData: {
        items: [{ kind: 'file', type: 'image/png', getAsFile: () => file }],
        files: [file],
      },
    })
    expect(await within(commandBar).findByAltText('canvas-pasted.png')).toBeInTheDocument()
  })

  it('从连接点拖到已有图形创建连线', () => {
    const { getByTestId } = render(<App />)
    enterWorkspace()
    fireEvent.doubleClick(getByTestId('toolbar-create-rectangle'))
    fireEvent.doubleClick(getByTestId('toolbar-create-rectangle'))
    const first = document.querySelectorAll('[data-type="shape"]')[0] as SVGGElement
    fireEvent.click(first)
    const port = document.querySelector(
      '[data-role="connection-port"][data-anchor="right"]',
    ) as SVGCircleElement
    expect(port).not.toBeNull()
    const svg = document.querySelector('[data-component="canvas-view"] svg') as SVGSVGElement

    // 连线终点取第二个矩形的中心: 新建落点默认跟随视口(无布局时回退画板中心并级联错开),
    // 不再是固定的左上角坐标, 因此按元素实际几何取点
    const secondBody = document.querySelectorAll('[data-type="shape"]')[1]?.querySelector('rect')
    expect(secondBody).not.toBeNull()
    const dropX =
      Number(secondBody!.getAttribute('x')) + Number(secondBody!.getAttribute('width')) / 2
    const dropY =
      Number(secondBody!.getAttribute('y')) + Number(secondBody!.getAttribute('height')) / 2
    expect(dropX).toBeGreaterThan(0)
    expect(dropY).toBeGreaterThan(0)

    fireEvent.pointerDown(port, { clientX: 220, clientY: 120, pointerId: 3 })
    fireEvent.pointerMove(svg, { clientX: dropX, clientY: dropY, pointerId: 3 })
    fireEvent.pointerUp(svg, { clientX: dropX, clientY: dropY, pointerId: 3 })

    expect(document.querySelectorAll('[data-type="connector"]')).toHaveLength(1)
  })

  it('工具栏创建文本: 元素出现在画布并写入 localStorage', () => {
    const { getByTestId, getByText } = render(<App />)
    enterWorkspace()

    fireEvent.doubleClick(getByTestId('toolbar-create-text'))

    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(1)
    expect(getByText('元素 1')).toBeTruthy()
    expect(window.localStorage.getItem('ac::canvas::agentic_canvas_doc')).toContain('文本')
  })

  it('双击空白输入文本创建元素, 位置为双击坐标', () => {
    const { getByTestId } = render(<App />)
    enterWorkspace()

    const background = document.querySelector('[data-role="canvas-background"]') as Element
    fireEvent.dblClick(background, { clientX: 260, clientY: 180 })

    const input = getByTestId('inline-text-editor') as HTMLInputElement
    fireEvent.change(input, { target: { value: '双击创建的文本' } })
    fireEvent.keyDown(input, { key: 'Enter' })

    const group = document.querySelector('[data-element-id]')
    expect(group).not.toBeNull()
    const foreignObject = group?.querySelector('foreignObject')
    expect(foreignObject?.getAttribute('x')).toBe('260')
    expect(foreignObject?.getAttribute('y')).toBe('180')
    expect(foreignObject?.querySelector('div')?.textContent).toBe('双击创建的文本')
  })

  it('重新挂载(模拟刷新)后画布从 localStorage 恢复', () => {
    const first = render(<App />)
    enterWorkspace()
    fireEvent.doubleClick(first.getByTestId('toolbar-create-text'))
    fireEvent.doubleClick(first.getByTestId('toolbar-create-rectangle'))
    expect(first.getByText('元素 2')).toBeTruthy()
    first.unmount()

    // 模拟页面刷新: 有恢复内容时直接进入编辑器, 不再先落回首页
    const second = render(<App />)
    expect(second.getByText('元素 2')).toBeTruthy()
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(2)
    expect(second.queryByTestId('restore-warning')).toBeNull()
  })

  it('创建元素后可以撤销/重做', async () => {
    const { getByTestId, getByRole } = render(<App />)
    enterWorkspace()
    fireEvent.doubleClick(getByTestId('toolbar-create-text'))
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(1)

    const undo = getByRole('button', { name: '撤销' })
    await waitFor(() => expect((undo as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(undo)
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(0)

    const redo = getByRole('button', { name: '重做' })
    await waitFor(() => expect((redo as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(redo)
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(1)
  })

  it('关闭当前画布后换上空白画布,并删除该画布会话', async () => {
    const { getByTestId } = render(<App />)
    enterWorkspace()
    fireEvent.doubleClick(getByTestId('toolbar-create-text'))
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(1)

    fireEvent.click(screen.getByTestId('canvas-more-btn'))
    fireEvent.click(screen.getByTestId('close-canvas-menu-item'))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: '关闭画布' }))

    expect(screen.getByTestId('workbench-shell')).toBeTruthy()
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(0)
  })

  it('新建画布直接打开新空白画布', async () => {
    const { getByTestId, getByText } = render(<App />)
    enterWorkspace()
    fireEvent.doubleClick(getByTestId('toolbar-create-text'))
    expect(getByText('元素 1')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '新建画布' }))

    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: '新建画布' }))

    expect(screen.getByTestId('workbench-shell')).toBeTruthy()
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(0)
  })

  it('新建画布后, 左侧仍保留旧画布入口', async () => {
    const { getByTestId } = render(<App />)
    enterWorkspace()
    fireEvent.doubleClick(getByTestId('toolbar-create-text'))
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(1)

    fireEvent.click(screen.getByRole('button', { name: '新建画布' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: '新建画布' }))

    expect(screen.getByTestId('workbench-shell')).toBeTruthy()
    expect(document.querySelectorAll('.recent-item').length).toBeGreaterThanOrEqual(2)
    // 列表按更新时间倒序,当前项不一定在首位:挑旧画布(非当前项)切回去
    const oldCanvas = Array.from(document.querySelectorAll<HTMLElement>('.recent-item')).find(
      (item) => !item.classList.contains('active'),
    ) as HTMLElement
    fireEvent.click(oldCanvas)
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(1)
  })

  it('最近画布列表可以切换回上一张画布', () => {
    const { getByTestId, getByText } = render(<App />)
    enterWorkspace()
    fireEvent.doubleClick(getByTestId('toolbar-create-text'))

    fireEvent.click(screen.getByRole('button', { name: '新建画布' }))
    const dialog = screen.getByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: '新建画布' }))
    enterWorkspace()
    expect(screen.queryByText('元素 0')).toBeNull()
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(0)

    fireEvent.doubleClick(getByTestId('toolbar-create-rectangle'))
    expect(getByText('元素 1')).toBeTruthy()

    // 列表按更新时间倒序,当前画布不一定在首位:按是否为当前项挑选要切过去的画布
    const otherCanvas = () =>
      Array.from(document.querySelectorAll<HTMLElement>('.recent-item')).find(
        (item) => !item.classList.contains('active'),
      ) as HTMLElement
    fireEvent.click(otherCanvas())

    expect(getByText('元素 1')).toBeTruthy()
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(1)
    expect(document.querySelector('[data-element-id][data-type="text"]')).not.toBeNull()
    expect(document.querySelector('.recent-item.active')?.textContent).toContain('未命名画布')

    // 再切回新画布:确认旧/新文档没有在 reset 事件中互相覆盖
    fireEvent.click(otherCanvas())
    expect(getByText('元素 1')).toBeTruthy()
    expect(document.querySelector('[data-element-id][data-type="shape"]')).not.toBeNull()
  })

  it('切换画布时内联编辑器收起, 不会把旧画布的输入带到新画布', () => {
    const { getByTestId } = render(<App />)
    enterWorkspace()
    fireEvent.doubleClick(getByTestId('toolbar-create-text'))

    fireEvent.click(screen.getByRole('button', { name: '新建画布' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '新建画布' }))
    enterWorkspace()

    const background = document.querySelector('[data-role="canvas-background"]') as Element
    fireEvent.dblClick(background, { clientX: 220, clientY: 160 })
    expect(getByTestId('inline-text-editor')).toBeTruthy()

    // 编辑器还开着时切回上一张画布:编辑器必须收起,否则提交会命中「未找到目标元素」
    // 列表按更新时间倒序,当前项不一定在首位:挑旧画布(非当前项)切回去
    const previousCanvas = Array.from(document.querySelectorAll<HTMLElement>('.recent-item')).find(
      (item) => !item.classList.contains('active'),
    ) as HTMLElement
    fireEvent.click(previousCanvas)

    expect(screen.queryByTestId('inline-text-editor')).toBeNull()
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(1)
  })

  it('执行历史入口打开右侧操作日志标签 (issue #155)', () => {
    render(<App />)
    enterWorkspace()

    openDrawer()
    fireEvent.click(screen.getByTestId('right-tab-audit'))

    // 不再进入全屏对话视图:停在画布同屏视图并直接切到「操作日志」标签
    expect(screen.getByTestId('audit-timeline')).toBeTruthy()
    expect(screen.getByTestId('right-tab-audit').getAttribute('aria-selected')).toBe('true')
    expect(document.querySelector('.feed-shell')).toBeNull()
  })

  it('统一画布指令栏提交后直接在画布同屏执行并同步到抽屉', async () => {
    render(<App />)
    enterWorkspace()

    const dock = openDrawer()
    const commandBar = screen.getByTestId('right-workbench')
    fireEvent.change(within(commandBar).getByLabelText('指令输入'), {
      target: { value: '帮我调整当前画布' },
    })
    fireEvent.click(within(commandBar).getByRole('button', { name: '发送' }))

    expect(await within(dock).findByText(/帮我调整当前画布/)).toBeTruthy()
    expect(document.querySelector('[data-component="canvas-view"]')).not.toBeNull()
  })

  it('存储数据损坏时空画布兜底并显示提示 (issue #33: 首页也要可见, 不应静默丢失)', () => {
    const adapter = new LocalStorageNamespaceAdapter(window.localStorage)
    adapter.setRawItem('canvas', 'agentic_canvas_doc', '{ corrupt-data ')

    // 不主动调用 enterWorkspace:验证真实用户路径——损坏后停在首页也必须看到提示
    const { getByTestId } = render(<App />)

    expect(getByTestId('restore-warning')).toBeTruthy()
    expect(screen.queryByText('元素 0')).toBeNull()
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(0)
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(0)
  })

  it('直接向最终键写入损坏文本后刷新, 恢复提示出现且画布为空 (issue #22 真实损坏路径)', () => {
    // 绕过适配器, 模拟浏览器中数据被写坏的实际情况
    window.localStorage.setItem('ac::canvas::agentic_canvas_doc', '{ corrupt-data ')

    const { getByTestId } = render(<App />)

    expect(getByTestId('restore-warning')).toBeTruthy()
    expect(screen.queryByText('元素 0')).toBeNull()
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(0)
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(0)
  })

  it('会话键内文档缺 style 时不白屏, 坏会话被跳过并给出提示 (issue #33)', () => {
    // 绕过 store 直接写坏会话快照:此前会在 effect 里抛 StoreInvariantError 并卸载整棵树
    window.localStorage.setItem(
      'ac::canvas::sessions::v1',
      JSON.stringify({
        sessions: [
          {
            id: 'bad-session',
            title: '坏画布',
            updatedAt: Date.now(),
            document: {
              schemaVersion: 1,
              id: 'bad-doc',
              title: '坏画布',
              createdAt: Date.now(),
              updatedAt: Date.now(),
              elements: {
                e1: {
                  id: 'e1',
                  type: 'text',
                  position: { x: 0, y: 0 },
                  size: { width: 10, height: 10 },
                  text: 'x',
                  // 故意缺 style:渲染层会 TypeError, store 结构不变量会拒绝
                },
              },
            },
          },
        ],
        activeId: 'bad-session',
      }),
    )

    const { getByTestId } = render(<App />)

    // 页面仍在(未白屏), bad session 被跳过, 以空画布继续
    expect(getByTestId('sessions-warning')).toBeTruthy()
    expect(screen.queryByText('元素 0')).toBeNull()
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(0)
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(0)
    expect(document.querySelector('.app-shell')).not.toBeNull()
  })

  it('会话键不是合法 JSON 时兜底为空画布并提示, 不白屏 (issue #33)', () => {
    window.localStorage.setItem('ac::canvas::sessions::v1', '{ broken')

    const { getByTestId } = render(<App />)

    expect(getByTestId('sessions-warning')).toBeTruthy()
    expect(document.querySelector('.app-shell')).not.toBeNull()
  })

  it('合法会话数据不受影响: 坏会话被跳过, 好会话仍可恢复 (issue #33)', () => {
    window.localStorage.setItem(
      'ac::canvas::sessions::v1',
      JSON.stringify({
        sessions: [
          {
            id: 'bad-session',
            title: '坏画布',
            updatedAt: Date.now(),
            document: { schemaVersion: 1, elements: { e1: { id: 'e1' } } },
          },
          {
            id: 'good-session',
            title: '好画布',
            updatedAt: Date.now(),
            document: {
              schemaVersion: 1,
              id: 'good-doc',
              title: '好画布',
              createdAt: Date.now(),
              updatedAt: Date.now(),
              elements: {
                e2: {
                  id: 'e2',
                  type: 'text',
                  position: { x: 10, y: 20 },
                  size: { width: 120, height: 40 },
                  text: '保留的文本',
                  style: {},
                },
              },
            },
          },
        ],
        activeId: 'bad-session',
      }),
    )

    const { getByTestId } = render(<App />)

    expect(getByTestId('sessions-warning')).toBeTruthy()
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(1)
    // 画布与检查器会各渲染一份文本,这里只断言确实恢复出了该元素
    expect(screen.getAllByText('保留的文本').length).toBeGreaterThan(0)
  })

  it('空画布模板: 点击流程图模板写入一组示例元素', () => {
    render(<App />)
    enterWorkspace()

    fireEvent.click(screen.getByTestId('template-flow'))

    expect(screen.getByText('元素 6')).toBeTruthy()
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(6)
    expect(screen.queryByTestId('template-flow')).toBeNull()
  })

  it('对话流可打开完整画布, 切换视图不会重复执行 Agent', async () => {
    render(<App />)

    // 从「更多」进入全屏对话视图
    fireEvent.click(screen.getByTestId('canvas-more-btn'))
    fireEvent.click(screen.getByTestId('open-feed-view-menu-item'))
    const feedShell = document.querySelector<HTMLElement>('.feed-shell')!

    fireEvent.change(within(feedShell).getByLabelText('指令输入'), {
      target: { value: '画一个三层架构图' },
    })
    fireEvent.click(within(feedShell).getByRole('button', { name: '发送' }))

    expect(await within(feedShell).findByTestId('exec-episode-summary')).toHaveTextContent(
      '1 次工具调用 · 影响 6 个元素',
    )
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(6)

    fireEvent.click(document.querySelector('.view-toggle') as HTMLElement)
    expect(screen.getByTestId('workbench-shell')).toBeTruthy()
    expect(document.querySelectorAll('[data-element-id]')).toHaveLength(6)
    expect(screen.getByText('元素 6')).toBeTruthy()

    // 通过顶栏更多菜单切回全屏对话视图(入口与页面标题统一叫「AI 助手」, issue #155):
    // Agent 消息与执行摘要仍在, 不因切换视图丢状态
    fireEvent.click(screen.getByTestId('canvas-more-btn'))
    fireEvent.click(screen.getByRole('menuitem', { name: /^AI 助手/ }))
    const reopenedFeedShell = document.querySelector<HTMLElement>('.feed-shell')!
    expect(await within(reopenedFeedShell).findByTestId('exec-episode-summary')).toHaveTextContent(
      '1 次工具调用 · 影响 6 个元素',
    )
    expect(within(reopenedFeedShell).getByText('画一个三层架构图')).toBeTruthy()
    expect(screen.getByRole('heading', { level: 2, name: 'AI 助手' })).toBeTruthy()
  })

  it('StrictMode 下首轮 prompt 不会被 cleanup 误取消', async () => {
    render(
      <StrictMode>
        <App />
      </StrictMode>,
    )

    const dock = openDrawer()
    const commandBar = screen.getByTestId('right-workbench')
    fireEvent.change(within(commandBar).getByLabelText('指令输入'), {
      target: { value: '画一个三层架构图' },
    })
    fireEvent.click(within(commandBar).getByRole('button', { name: '发送' }))

    expect(await within(dock).findByTestId('exec-episode-summary')).toHaveTextContent(
      '1 次工具调用 · 影响 6 个元素',
    )
    await waitFor(() => {
      expect(document.querySelectorAll('[data-element-id]')).toHaveLength(6)
    })
  })

  it('Mock 指令经真实 registry 创建元素, 面板显示成功记录(#27)', async () => {
    render(<App />)

    // 未命中规则的指令不再创建元素（issue #149），这里改用离线演示明确支持的示例流程
    const dock = openDrawer()
    const commandBar = screen.getByTestId('right-workbench')
    fireEvent.change(within(commandBar).getByLabelText('指令输入'), {
      target: { value: '生成示例流程图' },
    })
    fireEvent.click(within(commandBar).getByRole('button', { name: '发送' }))

    // 面板执行记录折叠为摘要，展开后可见成功记录(说明 registry.execute 真实执行了 create_elements)
    const summary = await within(dock).findByTestId('exec-episode-summary')
    expect(summary).toHaveTextContent('1 次工具调用 · 影响 6 个元素')
    fireEvent.click(summary)
    expect(await within(dock).findByText('已创建 6 个元素')).toBeTruthy()
    expect(screen.queryByText(/unknown_tool/)).toBeNull()

    // 画布出现文本 + 图形 + 连线三个元素, 与面板共用同一个 store
    await waitFor(() => {
      expect(document.querySelectorAll('[data-element-id]')).toHaveLength(6)
    })
    expect(screen.getByText('元素 6')).toBeTruthy()
  })
})
