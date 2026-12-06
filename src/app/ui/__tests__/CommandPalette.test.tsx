/**
 * 全局命令面板(issue #156)组件级测试:
 * 1) 打开时默认高亮第一项,ArrowUp / ArrowDown 在结果中循环移动高亮并把高亮项滚动到可见,
 *    Enter 执行高亮项;查询无结果时 Enter 无动作,查询变化后高亮回到第一项;
 * 2) 鼠标悬停与键盘共用同一个高亮:指针移到条目上高亮跟过去,移开后方向键从悬停项继续;
 *    列表滚动或内容变化后,浏览器在静止的指针下补发的鼠标事件不改变高亮;
 * 3) Esc、遮罩与入口开关关闭面板时焦点回到打开前的元素;执行命令而关闭时不归还焦点;
 * 4) 有快捷键的命令在行尾显示按平台格式化的按键徽标,快捷键文案仍可被搜到;
 * 5) ARIA:输入框为 combobox,列表为 listbox,条目为带 aria-selected 的 option,
 *    aria-activedescendant 指向高亮项;
 * 6) 输入法组字期间的 Enter / Esc 不作用于面板。
 */

import { afterEach, describe, expect, it, vi } from 'vitest'
import { useState } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { CommandPalette, type CommandPaletteProps } from '../CommandPalette'

type Command = CommandPaletteProps['commands'][number]
type RunMock = ReturnType<typeof vi.fn<() => void>>

/** 生成 count 条依次编号的命令,返回命令与其执行记录 */
function makeCommands(count: number): { commands: Command[]; runs: RunMock[] } {
  const runs: RunMock[] = []
  const commands: Command[] = Array.from({ length: count }, (_, index) => {
    const run = vi.fn<() => void>()
    runs.push(run)
    return { id: `cmd-${index + 1}`, label: `命令 ${index + 1}`, run }
  })
  return { commands, runs }
}

const baseElements: CommandPaletteProps['elements'] = []

/** 直接渲染面板(不随关闭卸载),用于观察高亮与 aria 属性 */
function renderPalette(
  overrides: Partial<CommandPaletteProps> & { commands?: readonly Command[] } = {},
): ReturnType<typeof render> {
  return render(
    <CommandPalette
      open
      onClose={vi.fn()}
      elements={baseElements}
      commands={[]}
      onFocusElement={() => undefined}
      {...overrides}
    />,
  )
}

let closeSpy: RunMock

/** 与真实用法一致的面板宿主:onClose 时卸载面板,才能观察关闭后的焦点去向 */
function Harness({
  commands,
  elements,
}: {
  commands: readonly Command[]
  elements?: CommandPaletteProps['elements']
}) {
  const [open, setOpen] = useState(true)
  return (
    <CommandPalette
      open={open}
      onClose={() => {
        closeSpy()
        setOpen(false)
      }}
      elements={elements ?? baseElements}
      commands={commands}
      onFocusElement={() => undefined}
    />
  )
}

function renderHarness(
  commands: readonly Command[] = makeCommands(5).commands,
): ReturnType<typeof render> {
  closeSpy = vi.fn()
  return render(<Harness commands={commands} />)
}

function input(): HTMLElement {
  return screen.getByRole('combobox', { name: '搜索命令或画布元素' })
}

function options(): HTMLElement[] {
  return screen.getAllByRole('option')
}

/** 被高亮的条目序号(应恰好一个) */
function selectedIndices(): number[] {
  return options()
    .map((node, index) => (node.getAttribute('aria-selected') === 'true' ? index : -1))
    .filter((index) => index >= 0)
}

/** 把指针移到某个视口坐标 */
function movePointer(x: number, y: number): void {
  fireEvent.mouseMove(document.body, { clientX: x, clientY: y })
}

/** 面板打开后指针真实地移到某一条目上:先停到面板外,再移过去(两次事件坐标不同即真实移动) */
function hoverOption(node: HTMLElement, x = 120, y = 300): void {
  movePointer(0, 0)
  fireEvent.mouseMove(node, { clientX: x, clientY: y })
}

/** 测试里临时挂到页面上的「打开面板前的焦点元素」,每条用例结束后移除 */
const appendedOpeners: HTMLElement[] = []

afterEach(() => {
  cleanup()
  for (const opener of appendedOpeners) opener.remove()
  appendedOpeners.length = 0
  vi.restoreAllMocks()
})

describe('CommandPalette · 高亮与方向键', () => {
  it('打开时默认高亮第一项:恰好一个 aria-selected,aria-activedescendant 指向它', () => {
    renderPalette({ commands: makeCommands(5).commands })
    expect(selectedIndices()).toEqual([0])
    expect(input()).toHaveAttribute('aria-activedescendant', options()[0]!.id)
    expect(options().map((node) => node.getAttribute('aria-selected'))).toEqual([
      'true',
      'false',
      'false',
      'false',
      'false',
    ])
    // 打开后焦点落在输入框上,可以直接用方向键与回车
    expect(input()).toHaveFocus()
  })

  it('ArrowDown 两次后按 Enter 执行的是第三项,随后关闭面板', () => {
    const { commands, runs } = makeCommands(5)
    renderHarness(commands)

    fireEvent.keyDown(input(), { key: 'ArrowDown' })
    expect(selectedIndices()).toEqual([1])
    fireEvent.keyDown(input(), { key: 'ArrowDown' })
    expect(selectedIndices()).toEqual([2])
    expect(input()).toHaveAttribute('aria-activedescendant', options()[2]!.id)

    fireEvent.keyDown(input(), { key: 'Enter' })
    expect(runs[2]).toHaveBeenCalledTimes(1)
    for (const [index, run] of runs.entries()) {
      if (index !== 2) expect(run).not.toHaveBeenCalled()
    }
    expect(closeSpy).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('command-palette')).toBeNull()
  })

  it('ArrowUp / ArrowDown 在结果中循环:越过开头回到末项,越过末尾回到第一项', () => {
    const { commands } = makeCommands(5)
    renderPalette({ commands })

    fireEvent.keyDown(input(), { key: 'ArrowUp' })
    expect(selectedIndices()).toEqual([4])
    fireEvent.keyDown(input(), { key: 'ArrowDown' })
    expect(selectedIndices()).toEqual([0])
    fireEvent.keyDown(input(), { key: 'ArrowUp' })
    expect(selectedIndices()).toEqual([4])
    // 从末项再往下回到第一项
    fireEvent.keyDown(input(), { key: 'ArrowDown' })
    expect(selectedIndices()).toEqual([0])
  })

  it('方向键与回车的默认行为被阻止,不会移动输入框光标或提交', () => {
    const { commands } = makeCommands(3)
    renderPalette({ commands })
    const search = input()
    const arrowDown = new KeyboardEvent('keydown', {
      key: 'ArrowDown',
      bubbles: true,
      cancelable: true,
    })
    search.dispatchEvent(arrowDown)
    expect(arrowDown.defaultPrevented).toBe(true)
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    search.dispatchEvent(enter)
    expect(enter.defaultPrevented).toBe(true)
  })

  it('高亮项始终滚动到可见:向下越过底端时列表跟着下滚,首项 / 末项贴到列表顶端 / 底端', () => {
    const { commands } = makeCommands(14)
    renderPalette({ commands })
    const list = screen.getByTestId('command-palette-list')
    const nodes = options()

    // 模拟一个可视高度 100、每项高 30、上下各留白 6 的滚动列表:条目的屏幕位置随列表滚动而变化
    const ROW = 30
    const PAD = 6
    const VIEW = 100
    const maxScrollTop = 14 * ROW + PAD * 2 - VIEW
    let scrollTop = 0
    const rect = (top: number, height: number) =>
      ({ top, bottom: top + height, height, width: 540 }) as DOMRect
    Object.defineProperty(list, 'clientHeight', { configurable: true, get: () => VIEW })
    Object.defineProperty(list, 'scrollHeight', {
      configurable: true,
      get: () => 14 * ROW + PAD * 2,
    })
    Object.defineProperty(list, 'scrollTop', {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => {
        scrollTop = Math.max(0, Math.min(value, maxScrollTop))
      },
    })
    vi.spyOn(list, 'getBoundingClientRect').mockImplementation(() => rect(0, VIEW))
    nodes.forEach((node, index) => {
      vi.spyOn(node, 'getBoundingClientRect').mockImplementation(() =>
        rect(PAD + index * ROW - scrollTop, ROW),
      )
    })

    const press = (key: string, times = 1) => {
      for (let step = 0; step < times; step += 1) fireEvent.keyDown(input(), { key })
    }
    const expectHighlightedInView = (index: number) => {
      expect(selectedIndices()).toEqual([index])
      const { top, bottom } = rect(PAD + index * ROW - scrollTop, ROW)
      expect(top).toBeGreaterThanOrEqual(0)
      expect(bottom).toBeLessThanOrEqual(VIEW)
    }

    // 打开时首项高亮,列表在顶端
    expect(scrollTop).toBe(0)

    // 第 4 项(下标 3)的底边超出可视高度:列表下滚到它刚好完整露出
    press('ArrowDown', 3)
    expect(scrollTop).toBe(26)
    expectHighlightedInView(3)

    // 已可见的条目不再触发滚动;每次向下越过底端滚动一行
    press('ArrowDown', 9)
    expect(scrollTop).toBe(26 + 9 * ROW)
    expectHighlightedInView(12)

    // 末项:列表直接贴到底端
    press('ArrowDown')
    expect(scrollTop).toBe(maxScrollTop)
    expectHighlightedInView(13)

    // 越过末尾回到首项:列表回到顶端
    press('ArrowDown')
    expect(scrollTop).toBe(0)
    expectHighlightedInView(0)

    // 从首项向上循环到末项:贴到底端;再逐项向上,越过顶端时列表跟着上滚
    press('ArrowUp')
    expect(scrollTop).toBe(maxScrollTop)
    press('ArrowUp', 2)
    expect(scrollTop).toBe(maxScrollTop)
    press('ArrowUp')
    // 第 11 项(下标 10)的顶边在可视区域上方 26 像素:列表上滚到它刚好完整露出
    expect(scrollTop).toBe(maxScrollTop - 26)
    expectHighlightedInView(10)
  })
})

describe('CommandPalette · 查询与无结果', () => {
  it('查询无结果时 Enter 无动作,面板保持打开;方向键不出错', () => {
    const { commands, runs } = makeCommands(3)
    renderHarness(commands)

    fireEvent.change(input(), { target: { value: '不存在的命令' } })
    expect(screen.getByText('未找到匹配的命令或元素')).toBeInTheDocument()
    expect(screen.queryAllByRole('option')).toHaveLength(0)
    expect(input()).toHaveAttribute('aria-expanded', 'false')
    expect(input()).not.toHaveAttribute('aria-controls')
    expect(input()).not.toHaveAttribute('aria-activedescendant')

    fireEvent.keyDown(input(), { key: 'ArrowDown' })
    fireEvent.keyDown(input(), { key: 'ArrowUp' })
    fireEvent.keyDown(input(), { key: 'Enter' })

    for (const run of runs) expect(run).not.toHaveBeenCalled()
    expect(closeSpy).not.toHaveBeenCalled()
    expect(screen.getByTestId('command-palette')).toBeInTheDocument()
    expect(screen.getByText('未找到匹配的命令或元素')).toBeInTheDocument()
  })

  it('查询变化后高亮回到新的第一项,Enter 执行第一条匹配结果', () => {
    // 9 条命令:查询「命令 1」只命中第一条
    const { commands, runs } = makeCommands(9)
    renderHarness(commands)

    fireEvent.keyDown(input(), { key: 'ArrowDown' })
    fireEvent.keyDown(input(), { key: 'ArrowDown' })
    fireEvent.keyDown(input(), { key: 'ArrowDown' })
    expect(selectedIndices()).toEqual([3])

    fireEvent.change(input(), { target: { value: '命令 1' } })
    expect(options()).toHaveLength(1)
    expect(selectedIndices()).toEqual([0])
    expect(input()).toHaveAttribute('aria-activedescendant', options()[0]!.id)

    fireEvent.keyDown(input(), { key: 'Enter' })
    expect(runs[0]).toHaveBeenCalledTimes(1)
    for (const [index, run] of runs.entries()) {
      if (index !== 0) expect(run).not.toHaveBeenCalled()
    }
  })

  it('高亮项不再出现在结果里时(结果集变化)退回高亮第一项', () => {
    const { commands, runs } = makeCommands(5)
    const view = renderPalette({ commands })
    fireEvent.keyDown(input(), { key: 'ArrowDown' })
    fireEvent.keyDown(input(), { key: 'ArrowDown' })
    fireEvent.keyDown(input(), { key: 'ArrowDown' })
    expect(selectedIndices()).toEqual([3])

    // 命令集合在面板打开期间变化(查询不变):仍按名称 / 归类说明匹配出的结果里没有原高亮项
    view.rerender(
      <CommandPalette
        open
        onClose={vi.fn()}
        elements={baseElements}
        commands={commands.slice(0, 2)}
        onFocusElement={() => undefined}
      />,
    )
    expect(options()).toHaveLength(2)
    expect(selectedIndices()).toEqual([0])
    expect(runs.every((run) => run.mock.calls.length === 0)).toBe(true)
  })
})

describe('CommandPalette · 鼠标悬停与键盘共用高亮', () => {
  it('指针移到某项上高亮随之切换;移开后高亮保留,方向键从悬停项继续', () => {
    const { commands } = makeCommands(6)
    renderPalette({ commands })
    const nodes = options()
    expect(selectedIndices()).toEqual([0])

    hoverOption(nodes[3]!)
    expect(selectedIndices()).toEqual([3])
    expect(input()).toHaveAttribute('aria-activedescendant', nodes[3]!.id)

    // 指针移开条目(停在面板其它位置):高亮留在悬停项上
    movePointer(20, 20)
    expect(selectedIndices()).toEqual([3])

    fireEvent.keyDown(input(), { key: 'ArrowDown' })
    expect(selectedIndices()).toEqual([4])
    fireEvent.keyDown(input(), { key: 'ArrowUp' })
    fireEvent.keyDown(input(), { key: 'ArrowUp' })
    expect(selectedIndices()).toEqual([2])
  })

  it('面板打开时指针恰好停在列表上:补发的鼠标事件不抢走默认高亮,指针真的移动后才跟过去', () => {
    const { commands } = makeCommands(6)
    // 指针在面板打开前就停在第三项将要出现的位置
    movePointer(120, 300)
    renderPalette({ commands })
    const nodes = options()

    // 浏览器为新出现在指针下的条目补发鼠标事件:坐标与上一次相同
    fireEvent.mouseMove(nodes[2]!, { clientX: 120, clientY: 300 })
    expect(selectedIndices()).toEqual([0])

    // 指针真的动了:高亮跟过去
    fireEvent.mouseMove(nodes[2]!, { clientX: 121, clientY: 301 })
    expect(selectedIndices()).toEqual([2])
  })

  it('方向键让列表滚动、其它条目移到静止的指针下面时,高亮不会被顶掉', () => {
    const { commands } = makeCommands(6)
    renderPalette({ commands })
    const nodes = options()
    expect(nodes).toHaveLength(6)

    // 指针停在第三项上(真实移动)
    hoverOption(nodes[2]!)
    expect(selectedIndices()).toEqual([2])

    // 方向键把高亮一路移到末项,列表随之滚动,原指针位置换成了另一条目,浏览器补发坐标不变的鼠标事件
    for (let step = 0; step < 3; step += 1) {
      fireEvent.keyDown(input(), { key: 'ArrowDown' })
    }
    fireEvent.mouseMove(nodes[0]!, { clientX: 120, clientY: 300 })
    expect(selectedIndices()).toEqual([5])
    expect(input()).toHaveAttribute('aria-activedescendant', nodes[5]!.id)

    // 指针只在该条目上挪动 1 像素:算真实移动,高亮回到指针所在的条目
    fireEvent.mouseMove(nodes[0]!, { clientX: 121, clientY: 300 })
    expect(selectedIndices()).toEqual([0])
  })

  it('点击条目执行该条并关闭;按下时不把焦点移出输入框', () => {
    const { commands, runs } = makeCommands(4)
    renderHarness(commands)
    const nodes = options()

    const mouseDown = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
    const notPrevented = nodes[2]!.dispatchEvent(mouseDown)
    expect(notPrevented).toBe(false)
    expect(input()).toHaveFocus()

    fireEvent.click(nodes[2]!)
    expect(runs[2]).toHaveBeenCalledTimes(1)
    expect(closeSpy).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('command-palette')).toBeNull()
  })

  it('焦点落到某一条目上(例如按 Tab)时高亮同步到该条目,回车执行的就是它', () => {
    const { commands, runs } = makeCommands(4)
    renderHarness(commands)
    const nodes = options()

    fireEvent.focus(nodes[2]!)
    expect(selectedIndices()).toEqual([2])
    fireEvent.keyDown(nodes[2]!, { key: 'Enter' })
    expect(runs[2]).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('command-palette')).toBeNull()
  })
})

describe('CommandPalette · Esc 与焦点归还', () => {
  function appendOpener(tag: 'button' | 'textarea'): HTMLElement {
    const opener = document.createElement(tag)
    document.body.appendChild(opener)
    appendedOpeners.push(opener)
    return opener
  }

  it('Esc 关闭面板,焦点回到打开面板前的按钮', () => {
    const opener = appendOpener('button')
    opener.focus()
    const { commands } = makeCommands(3)
    renderHarness(commands)
    expect(input()).toHaveFocus()

    fireEvent.keyDown(input(), { key: 'Escape' })
    expect(closeSpy).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('command-palette')).toBeNull()
    expect(opener).toHaveFocus()
  })

  it('事件派发到 window 或 document 上的 Esc 同样关闭面板,焦点都回到打开前的元素', () => {
    const opener = appendOpener('button')
    opener.focus()
    renderHarness(makeCommands(3).commands)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(screen.queryByTestId('command-palette')).toBeNull()
    expect(opener).toHaveFocus()

    renderHarness(makeCommands(3).commands)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByTestId('command-palette')).toBeNull()
    expect(opener).toHaveFocus()
  })

  it('打开前焦点在输入框内:关闭后焦点回到该输入框', () => {
    const opener = appendOpener('textarea')
    opener.focus()
    const { commands } = makeCommands(3)
    renderHarness(commands)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(opener).toHaveFocus()
  })

  it('打开前焦点在页面主体上:关闭后不把焦点塞给别的元素', () => {
    expect(document.activeElement).toBe(document.body)
    const { commands } = makeCommands(3)
    renderHarness(commands)
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(document.activeElement).toBe(document.body)
  })

  it('点击遮罩空白处关闭面板,焦点同样回到打开前的元素', () => {
    const opener = appendOpener('button')
    opener.focus()
    const { commands } = makeCommands(3)
    renderHarness(commands)

    // 点击对话框内部不关闭
    fireEvent.click(screen.getByTestId('command-palette-list'))
    expect(screen.getByTestId('command-palette')).toBeInTheDocument()
    expect(closeSpy).not.toHaveBeenCalled()

    fireEvent.click(document.querySelector('.command-backdrop')!)
    expect(screen.queryByTestId('command-palette')).toBeNull()
    expect(opener).toHaveFocus()
  })

  it('由入口开关关闭面板(例如再按一次 Ctrl+K):焦点回到打开前的元素', () => {
    const opener = appendOpener('button')
    opener.focus()
    const { commands } = makeCommands(3)
    const onClose = vi.fn()
    const view = render(
      <CommandPalette
        open
        onClose={onClose}
        elements={baseElements}
        commands={commands}
        onFocusElement={() => undefined}
      />,
    )
    expect(input()).toHaveFocus()
    view.rerender(
      <CommandPalette
        open={false}
        onClose={onClose}
        elements={baseElements}
        commands={commands}
        onFocusElement={() => undefined}
      />,
    )
    expect(screen.queryByTestId('command-palette')).toBeNull()
    expect(opener).toHaveFocus()
    expect(onClose).not.toHaveBeenCalled()
  })

  it('执行命令而关闭时不把焦点拉回打开前的元素:焦点去向由命令自己决定', () => {
    const opener = appendOpener('button')
    opener.focus()
    const { commands } = makeCommands(3)
    renderHarness(commands)
    fireEvent.keyDown(input(), { key: 'ArrowDown' })
    fireEvent.keyDown(input(), { key: 'Enter' })
    expect(screen.queryByTestId('command-palette')).toBeNull()
    expect(opener).not.toHaveFocus()
    expect(document.activeElement).toBe(document.body)
  })

  it('已经被处理过的 Esc(默认行为被阻止)不再关闭面板', () => {
    const { commands } = makeCommands(3)
    renderHarness(commands)
    const handled = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true })
    handled.preventDefault()
    window.dispatchEvent(handled)
    expect(screen.getByTestId('command-palette')).toBeInTheDocument()
    expect(closeSpy).not.toHaveBeenCalled()
  })
})

describe('CommandPalette · 行尾快捷键徽标', () => {
  const withShortcuts = (): { commands: Command[]; runs: RunMock[] } => {
    const zen = vi.fn()
    const help = vi.fn()
    const plain = vi.fn()
    return {
      runs: [zen, help, plain],
      commands: [
        { id: 'cmd-zen', label: '进入专注无界模式', shortcut: ['mod', 'shift', 'f'], run: zen },
        { id: 'cmd-help', label: '查看快捷键', shortcut: ['?'], run: help },
        { id: 'cmd-plain', label: '导出 SVG 矢量图', hint: '导出', run: plain },
      ],
    }
  }

  function badges(): Array<{ text: string; last: boolean }> {
    return options().map((node) => {
      const badge = node.querySelector('.command-item-shortcut')
      return { text: badge?.textContent ?? '', last: badge === node.lastElementChild }
    })
  }

  it('Windows / Linux 键位:有快捷键的命令在行尾显示 Ctrl+Shift+F 与 ?,没有快捷键的不显示', () => {
    renderPalette({ commands: withShortcuts().commands, platform: 'windows' })
    expect(badges()).toEqual([
      { text: 'Ctrl+Shift+F', last: true },
      { text: '?', last: true },
      { text: '', last: false },
    ])
    // 徽标是按键键帽(kbd),归类说明与快捷键各占各的节点
    expect(screen.getAllByText('Ctrl+Shift+F')[0]!.tagName).toBe('KBD')
    expect(options()[2]!.querySelector('.command-item-hint')?.textContent).toBe('导出')
  })

  it('macOS 键位:同一个命令显示为 ⇧⌘F', () => {
    renderPalette({ commands: withShortcuts().commands, platform: 'mac' })
    expect(badges().map((badge) => badge.text)).toEqual(['⇧⌘F', '?', ''])
  })

  it('归类说明与快捷键并存时,快捷键徽标排在最末', () => {
    renderPalette({
      platform: 'windows',
      commands: [
        {
          id: 'cmd-both',
          label: '进入专注无界模式',
          hint: '视图',
          shortcut: ['mod', 'shift', 'f'],
          run: vi.fn(),
        },
      ],
    })
    const node = options()[0]!
    expect(node.textContent).toBe('命令进入专注无界模式视图Ctrl+Shift+F')
    expect(badges()).toEqual([{ text: 'Ctrl+Shift+F', last: true }])
  })

  it('快捷键文案仍可被搜到,回车执行该命令', () => {
    const { commands, runs } = withShortcuts()
    renderPalette({ commands, platform: 'windows' })
    fireEvent.change(input(), { target: { value: 'ctrl+shift' } })
    expect(options().map((node) => node.querySelector('.command-item-label')?.textContent)).toEqual(
      ['进入专注无界模式'],
    )
    expect(selectedIndices()).toEqual([0])
    fireEvent.keyDown(input(), { key: 'Enter' })
    expect(runs[0]).toHaveBeenCalledTimes(1)
  })
})

describe('CommandPalette · ARIA 结构与输入法', () => {
  it('输入框是 combobox,列表是 listbox,条目是 option,aria-activedescendant 跟随高亮项', () => {
    const { commands } = makeCommands(4)
    renderPalette({ commands })
    const search = input()
    const list = screen.getByTestId('command-palette-list')
    expect(search).toHaveAttribute('role', 'combobox')
    expect(search).toHaveAttribute('aria-autocomplete', 'list')
    expect(search).toHaveAttribute('aria-haspopup', 'listbox')
    expect(search).toHaveAttribute('aria-expanded', 'true')
    expect(search).toHaveAttribute('aria-controls', list.id)
    expect(list).toHaveAttribute('role', 'listbox')
    expect(list).toHaveAttribute('aria-label', '命令与元素')
    expect(new Set(options().map((node) => node.id)).size).toBe(4)

    fireEvent.keyDown(search, { key: 'ArrowDown' })
    fireEvent.keyDown(search, { key: 'ArrowDown' })
    expect(search).toHaveAttribute('aria-activedescendant', options()[2]!.id)
    expect(document.getElementById(search.getAttribute('aria-activedescendant')!)).toBe(
      options()[2],
    )
    expect(selectedIndices()).toEqual([2])
  })

  it('输入法组字期间的 Enter 不执行命令,Esc 不关闭面板', () => {
    const { commands, runs } = makeCommands(3)
    renderHarness(commands)

    fireEvent.keyDown(input(), { key: 'Enter', isComposing: true })
    // Safari 在确认候选词时 isComposing 为 false、keyCode 为 229
    fireEvent.keyDown(input(), { key: 'Enter', keyCode: 229 })
    for (const run of runs) expect(run).not.toHaveBeenCalled()
    expect(closeSpy).not.toHaveBeenCalled()

    fireEvent.keyDown(window, { key: 'Escape', isComposing: true })
    expect(screen.getByTestId('command-palette')).toBeInTheDocument()

    // 组字结束后按键恢复对面板生效
    fireEvent.keyDown(input(), { key: 'Enter' })
    expect(runs[0]).toHaveBeenCalledTimes(1)
    expect(screen.queryByTestId('command-palette')).toBeNull()
  })
})
