/**
 * issue #150：内部代号与术语不再外露到用户界面。
 * 1) 主题选择器、起始页徽标、命令面板、顶栏按钮、展示页与设置抽屉只显示主题名，不出现「2A / 2B」这类编号；
 * 2) 图层列表、@ 提及选择器与命令面板不显示元素 ID，三个无标题矩形可分辨并正确定位；
 * 3) 导出菜单默认不出现故障复现包，入口收在默认收起的「开发者」分组里且功能保留；
 * 4) 展示页文案不含内部术语；
 * 5) 工作区各界面的可见文案、悬停提示与占位符中检索不到元素 ID（Agent 回复不在本用例范围）。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { App } from '../App'
import { THEME_PRESETS, getThemePreset } from '../themePresets'
import { CommandPalette } from '../ui/CommandPalette'
import { Inspector } from '../ui/Inspector'
import { ShowcaseView } from '../ui/ShowcaseView'
import { ThemePickerPopover } from '../ui/ThemePickerPopover'
import { describeElements } from '../../canvas/elementDisplayName'
import { createEmptyCanvasDocument, type CanvasElement } from '../../shared/element'

const FORBIDDEN_SHOWCASE_WORDS = [
  'HLC',
  'Harness',
  'LWW',
  '/ws/collab',
  '能力巡礼',
  '去噪耐看',
] as const

/** 主题编号只在前后为空白或字符串边界时才算出现，避免误伤普通文案 */
const PRESET_CODE_PATTERN = new RegExp(
  `(^|\\s)(${THEME_PRESETS.map((preset) => preset.code).join('|')})(\\s|$)`,
)

function mockPrefersColorScheme(prefersDark: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    configurable: true,
    value: vi.fn((query: string) => ({
      matches: query === '(prefers-color-scheme: dark)' ? prefersDark : false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(() => false),
    })),
  })
}

async function enterBlankWorkspace() {
  const rendered = render(<App autoSyncProviderSettings={false} />)
  fireEvent.click(await screen.findByRole('button', { name: /从空白画布开始/ }))
  await screen.findByTestId('right-workbench')
  return rendered
}

function openCommandPalette(query: string): HTMLElement {
  fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
  const palette = screen.getByTestId('command-palette')
  fireEvent.change(within(palette).getByLabelText('搜索命令或画布元素'), {
    target: { value: query },
  })
  return palette
}

function closeCommandPalette(): void {
  fireEvent.keyDown(window, { key: 'Escape' })
  expect(screen.queryByTestId('command-palette')).toBeNull()
}

/** 图层行的副标题（可读名称）与悬停提示 */
function layerRows(): HTMLButtonElement[] {
  return Array.from(document.querySelectorAll<HTMLButtonElement>('.inspector-element'))
}

function layerSubtitle(row: HTMLElement): string {
  return row.querySelector('.inspector-element-text > span')?.textContent ?? ''
}

/** 汇总界面上用户可能读到的文案：文本内容，以及 title / placeholder / aria-label 属性 */
function collectUserVisibleCopy(): string {
  const parts: string[] = [document.body.textContent ?? '']
  for (const el of document.querySelectorAll<HTMLElement>('[title], [placeholder], [aria-label]')) {
    for (const attribute of ['title', 'placeholder', 'aria-label']) {
      parts.push(el.getAttribute(attribute) ?? '')
    }
  }
  return parts.join('\n')
}

/** 用工具条创建 n 个无标题矩形，返回画布上按创建顺序排列的元素 ID */
function createRectangles(count: number): string[] {
  for (let index = 0; index < count; index += 1) {
    fireEvent.click(screen.getByTestId('toolbar-create-rectangle'))
  }
  const groups = Array.from(
    document.querySelectorAll<SVGGElement>('.canvas-frame svg g[data-type="shape"]'),
  )
  expect(groups).toHaveLength(count)
  return groups.map((group) => group.getAttribute('data-element-id')!)
}

function makeRectangle(id: string, x: number, y: number, text = '') {
  return {
    id,
    type: 'shape' as const,
    shapeKind: 'rectangle' as const,
    position: { x, y },
    size: { width: 140, height: 80 },
    text,
    style: {},
  } satisfies CanvasElement
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  window.history.replaceState({}, '', '/')
  vi.stubEnv('VITE_AGENT_PROVIDER', 'mock')
  vi.stubEnv('VITE_AGENT_MODEL', '')
  mockPrefersColorScheme(false)
})

afterEach(() => {
  cleanup()
  window.history.replaceState({}, '', '/')
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('主题只显示名称，不出现内部编号', () => {
  it('主题选择器每张卡片只渲染主题名，副标题为英文名与默认标记', () => {
    render(
      <ThemePickerPopover
        themeMode="light"
        onThemeModeChange={() => {}}
        activePresetId="swiss-daylight"
        onSelectPreset={() => {}}
      />,
    )
    const cards = document.querySelectorAll<HTMLElement>('.theme-preset-card')
    expect(cards).toHaveLength(THEME_PRESETS.length)
    for (const preset of THEME_PRESETS) {
      const card = screen.getByTestId(`theme-preset-${preset.id}`)
      expect(card.querySelector('strong')?.textContent).toBe(preset.name)
      expect(card.textContent).not.toMatch(PRESET_CODE_PATTERN)
      // code 字段保留在数据里，供规格与测试使用
      expect(preset.code).toMatch(/^[1-6][A-C]$/)
    }
  })

  it('起始页徽标、顶栏按钮提示、设置抽屉与命令面板的主题项均不含编号', async () => {
    // 1) 起始页右上角徽标只显示当前主题名
    render(<App autoSyncProviderSettings={false} />)
    const defaultLight = getThemePreset('swiss-daylight')
    await screen.findByRole('button', { name: /从空白画布开始/ })
    const badge = document.querySelector('.landing-preset-badge')
    expect(badge?.textContent).toBe(defaultLight.name)
    expect(badge?.textContent).not.toMatch(PRESET_CODE_PATTERN)
    fireEvent.click(screen.getByRole('button', { name: /从空白画布开始/ }))
    await screen.findByTestId('right-workbench')

    // 2) 顶栏主题按钮的悬停提示只带主题名
    const presetBtn = screen.getByTestId('theme-preset-btn')
    expect(presetBtn.getAttribute('title')).toBe(`切换工作台主题 · 当前：${defaultLight.name}`)

    // 3) 设置抽屉里的主题预设网格不含编号
    const sidebar = screen.getByRole('complementary', { name: '工作区导航' })
    fireEvent.click(within(sidebar).getByRole('button', { name: '设置' }))
    const dialog = await screen.findByRole('dialog', { name: '设置' })
    const grid = dialog.querySelector('.theme-preset-groups')
    expect(grid?.querySelectorAll('.theme-preset-card')).toHaveLength(THEME_PRESETS.length)
    expect(grid?.textContent).not.toMatch(PRESET_CODE_PATTERN)
    for (const preset of THEME_PRESETS) {
      expect(
        within(dialog).getByTestId(`theme-preset-${preset.id}`).querySelector('strong')
          ?.textContent,
      ).toBe(preset.name)
    }
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('settings-drawer')).toBeNull())

    // 4) 命令面板的「切换主题：…」只带主题名，分类为浅色 / 深色主题
    const palette = openCommandPalette('切换主题')
    const items = Array.from(palette.querySelectorAll<HTMLElement>('.command-item'))
    expect(items).toHaveLength(THEME_PRESETS.length)
    for (const [index, preset] of THEME_PRESETS.entries()) {
      const item = items[index]!
      expect(item.querySelector('.command-item-label')?.textContent).toBe(
        `切换主题：${preset.name}`,
      )
      expect(item.querySelector('.command-item-hint')?.textContent).toBe(
        preset.polarity === 'dark' ? '深色主题' : '浅色主题',
      )
      expect(item.textContent).not.toMatch(PRESET_CODE_PATTERN)
    }
    closeCommandPalette()
  })
})

describe('展示页文案面向用户', () => {
  function renderShowcase(ambientEnabled = true) {
    const onStartDemo = vi.fn()
    const utils = render(
      <ShowcaseView
        activePreset={getThemePreset('linear-graphite')}
        ambientEnabled={ambientEnabled}
        hasCanvasElements={false}
        onEnterWorkspace={() => {}}
        onStartDemo={onStartDemo}
        onOpenSettings={() => {}}
        onExitShowcase={() => {}}
      />,
    )
    return { ...utils, onStartDemo }
  }

  it('整页文案不含内部术语与主题编号', () => {
    renderShowcase()
    const page = screen.getByTestId('showcase-page')
    const text = page.textContent ?? ''
    for (const word of FORBIDDEN_SHOWCASE_WORDS) {
      expect(text, `展示页不应出现「${word}」`).not.toContain(word)
    }
    expect(text).not.toMatch(PRESET_CODE_PATTERN)
  })

  it('四张能力卡片各有一句用户说明与一句技术点', () => {
    renderShowcase()
    const cards = document.querySelectorAll<HTMLElement>('.showcase-feature-card')
    expect(cards).toHaveLength(4)
    for (const card of cards) {
      const [summary, techNote] = Array.from(card.querySelectorAll('p'))
      expect(summary).toBeDefined()
      expect(techNote).toBeDefined()
      expect(summary!.textContent).not.toMatch(/^\s*技术点：/)
      expect(techNote!.classList.contains('showcase-feature-tech')).toBe(true)
      expect(techNote!.textContent).toMatch(/^技术点：.+。$/)
    }
    // 页眉副标题与说明段不再是设计文档口径
    expect(screen.getByTestId('showcase-brand-caption').textContent).toBe(
      '产品展示页 · 背景光效缓慢流动',
    )
    expect(document.querySelector('.landing-subtitle')?.textContent).toContain(
      '让画布上的内容成为主角',
    )
  })

  it('页眉副标题随环境光效开关变化，主题按钮与当前主题只显示名称', () => {
    renderShowcase(false)
    expect(screen.getByTestId('showcase-brand-caption').textContent).toBe(
      '产品展示页 · 背景光效静止',
    )
    expect(screen.getByTestId('showcase-current-preset').textContent).toBe('当前：深墨石墨')
    for (const preset of THEME_PRESETS) {
      const pill = screen.getByTestId(`showcase-preset-${preset.id}`)
      expect(pill.textContent).toBe(preset.name)
    }
    expect(document.querySelector('.showcase-presets')?.textContent).not.toMatch(
      PRESET_CODE_PATTERN,
    )
  })

  it('「加载系统架构图演示」按钮文案与行为保持不变', () => {
    const { onStartDemo } = renderShowcase()
    const demoBtn = screen.getByTestId('showcase-demo-arch')
    expect(demoBtn.textContent).toBe('加载系统架构图演示 →')
    fireEvent.click(demoBtn)
    expect(onStartDemo).toHaveBeenCalledWith('architecture')
  })
})

describe('图层列表、@ 提及与命令面板不显示元素 ID', () => {
  it('三个无标题矩形的副标题互不相同且不含元素 ID，点击某一行选中画布上对应元素', async () => {
    const { container } = await enterBlankWorkspace()
    const ids = createRectangles(3)
    // 元素 ID 形如 el-id-…，用例确实覆盖了「界面不显示 ID」的场景
    expect(ids.every((id) => id.startsWith('el-id-'))).toBe(true)

    fireEvent.click(screen.getByTestId('right-tab-inspector'))
    const rows = layerRows()
    expect(rows).toHaveLength(3)
    const subtitles = rows.map(layerSubtitle)
    expect(new Set(subtitles).size).toBe(3)
    for (const [index, row] of rows.entries()) {
      // 主标题为类型名（无标题时），副标题为「方位的类型」或带序号的可读名称
      expect(row.querySelector('strong')?.textContent).toBe('矩形')
      expect(subtitles[index]).toMatch(
        /^(左上角|上方|右上角|左侧|中间|右侧|左下角|下方|右下角)的矩形(（第 \d+ 个）)?$/,
      )
      expect(subtitles[index]).not.toContain('el-id-')
      // 悬停提示不再露出元素 ID
      expect(row.getAttribute('title')).toBe(subtitles[index])
    }

    // 点击第二行：画布上对应元素被选中并高亮，其余元素不受影响
    fireEvent.click(rows[1]!)
    const highlighted = Array.from(
      container.querySelectorAll<SVGGElement>('[data-element-id][data-highlighted="true"]'),
    ).map((group) => group.getAttribute('data-element-id'))
    expect(highlighted).toEqual([ids[1]])
    expect(
      container.querySelector(`[data-element-id="${ids[1]}"]`)?.getAttribute('data-focused'),
    ).toBe('true')
    expect(screen.getByTestId('inspector-editor')).toBeTruthy()

    // 副标题与统一命名函数 describeElements 的输出逐条一致（名称由同一份画布文档推导）
    await waitFor(() => {
      expect(subtitles).toEqual(describeElements(readCurrentDocument(), ids))
    })
  })

  it('同名元素以方位或序号区分，@ 提及选项与胶囊使用同一套名称且不含 ID', async () => {
    const { container } = await enterBlankWorkspace()
    const ids = createRectangles(2)
    const shapes = () =>
      container.querySelectorAll<SVGGElement>('[data-element-id][data-type="shape"]')

    // 给两个矩形起同一个名字
    fireEvent.click(screen.getByTestId('right-tab-inspector'))
    fireEvent.click(shapes()[0]!)
    fireEvent.change(screen.getByTestId('inspector-text-input'), { target: { value: '待办' } })
    fireEvent.click(shapes()[1]!)
    fireEvent.change(screen.getByTestId('inspector-text-input'), { target: { value: '待办' } })

    const rows = layerRows()
    expect(rows).toHaveLength(2)
    expect(rows.map((row) => row.querySelector('strong')?.textContent)).toEqual(['待办', '待办'])
    const subtitles = rows.map(layerSubtitle)
    expect(new Set(subtitles).size).toBe(2)
    for (const subtitle of subtitles) {
      expect(subtitle).toMatch(/^矩形「待办」（.+）$/)
      expect(subtitle).not.toContain('el-id-')
    }

    // 命令面板的元素条目使用同一套名称，类型提示为中文名
    const palette = openCommandPalette('定位：')
    const elementItems = Array.from(palette.querySelectorAll<HTMLElement>('.command-item'))
    expect(
      elementItems.map((item) => item.querySelector('.command-item-label')?.textContent),
    ).toEqual(subtitles.map((subtitle) => `定位：${subtitle}`))
    for (const item of elementItems) {
      expect(item.querySelector('.command-item-hint')?.textContent).toBe('矩形')
      expect(item.textContent).not.toContain('el-id-')
    }
    closeCommandPalette()

    // @ 提及选择器（经 `+` 菜单打开，带搜索框）：选项名称与图层副标题一致，不含元素 ID
    fireEvent.click(screen.getByTestId('right-tab-agent'))
    const dock = screen.getByTestId('right-workbench')
    fireEvent.click(within(dock).getByTestId('composer-add-context-btn'))
    fireEvent.click(await within(dock).findByTestId('ctx-action-mentions'))
    const menuPicker = await within(dock).findByTestId('mention-picker')
    const search = within(menuPicker).getByLabelText('筛选画布元素')
    expect(search.getAttribute('placeholder')).toBe('搜索画布元素名称…')
    expect(menuPicker.textContent).not.toContain('el-id-')
    const options = Array.from(
      menuPicker.querySelectorAll<HTMLButtonElement>('[data-testid^="mention-option-"]'),
    )
    expect(options.map((option) => option.querySelector('strong')?.textContent)).toEqual(subtitles)

    // 键入 `@` 内联唤起的浮层同样不含元素 ID，选中后胶囊显示该名称
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(within(dock).queryByTestId('mention-picker')).toBeNull())
    const input = within(dock).getByLabelText('指令输入')
    fireEvent.change(input, { target: { value: '请优化 @' } })
    const picker = await within(dock).findByTestId('mention-picker')
    expect(picker.textContent).not.toContain('el-id-')

    fireEvent.click(screen.getByTestId(`mention-option-${ids[1]}`))
    const chip = within(dock).getByTestId(`mention-chip-${ids[1]}`)
    expect(chip.textContent).toContain(subtitles[1]!)
    expect(chip.textContent).not.toContain('el-id-')
    expect(chip.textContent).not.toContain(ids[1]!)
  })

  it('Inspector 未传入名称表时退回类型名，任何情况下都不退回元素 ID', () => {
    const element = makeRectangle('el-id-standalone', 0, 0)
    render(<Inspector elements={[element]} highlightedIds={[]} onSelect={() => {}} />)
    const row = document.querySelector<HTMLButtonElement>('.inspector-element')
    expect(row?.querySelector('strong')?.textContent).toBe('矩形')
    expect(layerSubtitle(row!)).toBe('矩形')
    expect(row?.getAttribute('title')).toBe('矩形')
    expect(row?.textContent).not.toContain('el-id-standalone')
  })

  it('CommandPalette 未传入名称表时，无标题元素以类型名显示而不是元素 ID', () => {
    render(
      <CommandPalette
        open
        onClose={() => {}}
        elements={[makeRectangle('el-id-palette', 0, 0)]}
        commands={[]}
        onFocusElement={() => {}}
      />,
    )
    const item = document.querySelector<HTMLElement>('.command-item')
    expect(item?.querySelector('.command-item-label')?.textContent).toBe('定位：矩形')
    expect(item?.querySelector('.command-item-hint')?.textContent).toBe('矩形')
    expect(item?.textContent).not.toContain('el-id-')
  })
})

describe('故障复现包入口收进「开发者」分组', () => {
  it('导出菜单默认不含复现包入口，展开「开发者」后出现，重新打开菜单再度收起', async () => {
    await enterBlankWorkspace()
    fireEvent.click(screen.getByTestId('export-menu-btn'))
    const popover = screen.getByTestId('export-popover')
    expect(within(popover).getByTestId('export-svg-btn')).toBeTruthy()
    expect(within(popover).getByTestId('export-png-btn')).toBeTruthy()
    expect(within(popover).getByTestId('export-json-btn')).toBeTruthy()
    // 默认视图：复现包按钮未渲染，文案里也没有 .repro.json / 回归集
    expect(within(popover).queryByTestId('export-repro-btn')).toBeNull()
    expect(popover.textContent).not.toContain('.repro.json')
    expect(popover.textContent).not.toContain('回归集')
    expect(popover.textContent).not.toContain('故障复现')

    const toggle = within(popover).getByTestId('export-developer-toggle')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(toggle.textContent).toContain('开发者')

    // 展开「开发者」分组后功能入口可用
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    const reproBtn = within(popover).getByTestId('export-repro-btn')
    expect(reproBtn.textContent).toContain('导出故障复现包')
    expect(reproBtn.textContent).toContain('回归集')

    // 关闭后重新打开：分组回到默认收起状态
    fireEvent.click(screen.getByTestId('export-menu-btn'))
    expect(screen.queryByTestId('export-popover')).toBeNull()
    fireEvent.click(screen.getByTestId('export-menu-btn'))
    const reopened = screen.getByTestId('export-popover')
    expect(within(reopened).queryByTestId('export-repro-btn')).toBeNull()
    expect(
      within(reopened).getByTestId('export-developer-toggle').getAttribute('aria-expanded'),
    ).toBe('false')
  })

  it('命令面板中的复现包条目带「开发者」标识', async () => {
    await enterBlankWorkspace()
    const palette = openCommandPalette('故障复现')
    const items = Array.from(palette.querySelectorAll<HTMLElement>('.command-item'))
    expect(items).toHaveLength(1)
    expect(items[0]!.querySelector('.command-item-label')?.textContent).toContain('导出故障复现包')
    expect(items[0]!.querySelector('.command-item-hint')?.textContent).toBe('开发者')
  })
})

describe('用户可见文案检索：界面各处不再出现元素 ID', () => {
  it('走查起始页、图层列表、@ 提及、命令面板、导出菜单、设置抽屉与展示页，均检索不到 el-id-', async () => {
    render(<App autoSyncProviderSettings={false} />)
    await screen.findByRole('button', { name: /从空白画布开始/ })
    expect(collectUserVisibleCopy()).not.toContain('el-id-')

    fireEvent.click(screen.getByRole('button', { name: /从空白画布开始/ }))
    await screen.findByTestId('right-workbench')
    const ids = createRectangles(3)
    expect(ids.every((id) => id.startsWith('el-id-'))).toBe(true)
    expect(collectUserVisibleCopy()).not.toContain('el-id-')

    // 图层列表
    fireEvent.click(screen.getByTestId('right-tab-inspector'))
    expect(layerRows()).toHaveLength(3)
    expect(collectUserVisibleCopy()).not.toContain('el-id-')

    // 操作日志（人工创建产生的记录）
    fireEvent.click(screen.getByTestId('right-tab-audit'))
    expect(await screen.findByTestId('audit-timeline')).toBeTruthy()
    await waitFor(() => expect(document.querySelectorAll('.audit-card').length).toBeGreaterThan(0))
    expect(collectUserVisibleCopy()).not.toContain('el-id-')

    // @ 提及选择器
    fireEvent.click(screen.getByTestId('right-tab-agent'))
    const dock = screen.getByTestId('right-workbench')
    fireEvent.change(within(dock).getByLabelText('指令输入'), { target: { value: '请优化 @' } })
    await within(dock).findByTestId('mention-picker')
    expect(collectUserVisibleCopy()).not.toContain('el-id-')
    fireEvent.keyDown(document, { key: 'Escape' })
    await waitFor(() => expect(within(dock).queryByTestId('mention-picker')).toBeNull())

    // 命令面板（含元素条目）
    const palette = openCommandPalette('')
    expect(palette.querySelectorAll('.command-item').length).toBeGreaterThan(0)
    expect(collectUserVisibleCopy()).not.toContain('el-id-')
    closeCommandPalette()

    // 导出菜单（默认视图与展开「开发者」后）
    fireEvent.click(screen.getByTestId('export-menu-btn'))
    expect(collectUserVisibleCopy()).not.toContain('el-id-')
    fireEvent.click(screen.getByTestId('export-developer-toggle'))
    expect(screen.getByTestId('export-repro-btn')).toBeTruthy()
    expect(collectUserVisibleCopy()).not.toContain('el-id-')
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('export-popover')).toBeNull())

    // 设置抽屉
    const sidebar = screen.getByRole('complementary', { name: '工作区导航' })
    fireEvent.click(within(sidebar).getByRole('button', { name: '设置' }))
    await screen.findByRole('dialog', { name: '设置' })
    expect(collectUserVisibleCopy()).not.toContain('el-id-')
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('settings-drawer')).toBeNull())

    // 展示页
    fireEvent.click(screen.getByTestId('canvas-more-btn'))
    fireEvent.click(await screen.findByTestId('open-showcase-menu-item'))
    await screen.findByTestId('showcase-page')
    expect(collectUserVisibleCopy()).not.toContain('el-id-')
  })
})

/** 从本地会话存储读回当前画布文档（App 以会话形式持久化画布） */
function readCurrentDocument() {
  const raw = window.localStorage.getItem('ac::canvas::sessions::v1')
  if (raw === null) throw new Error('画布会话尚未写入本地存储')
  const parsed = JSON.parse(raw) as {
    activeId: string
    sessions: { id: string; document: ReturnType<typeof createEmptyCanvasDocument> }[]
  }
  const session = parsed.sessions.find((item) => item.id === parsed.activeId)
  if (session === undefined) throw new Error('未找到当前画布会话')
  const elements = Object.fromEntries(
    Object.entries(session.document.elements).map(([id, element]) => [
      id,
      element as CanvasElement,
    ]),
  )
  return { ...createEmptyCanvasDocument(), elements }
}
