/**
 * 快捷键帮助面板的清单(issue #157):界面快捷键说明的唯一来源。
 *
 * 每一条都到源码逐条核实过(核实位置见 openspec change
 * shortcuts-help-and-platform-labels 的 design),核实不到的不写。
 * 这里的 `keys` 是按键记号,显示文案一律经 `shortcutLabel.ts` 按当前平台格式化。
 */

/** 一条快捷键:操作说明与一组或多组按键记号(一个操作对应多个按键时依次列出) */
export interface ShortcutRow {
  readonly action: string
  readonly keys: readonly (readonly string[])[]
}

export interface ShortcutGroup {
  readonly id: 'canvas' | 'global' | 'agent'
  readonly title: string
  readonly rows: readonly ShortcutRow[]
}

/**
 * 三组快捷键,顺序即面板里的分组顺序。
 * 记号含义见 `shortcutLabel.ts`:`mod` 即 macOS 的 ⌘ 与其余平台的 Ctrl。
 */
export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = [
  {
    id: 'canvas',
    title: '画布',
    rows: [
      { action: '切换到选择工具 / 抓手平移', keys: [['v'], ['h']] },
      { action: '按住后拖拽，平移视图', keys: [['space']] },
      { action: '缩放视图', keys: [['mod', 'wheel']] },
      { action: '单击选中；按住时加选或减选', keys: [['shift', 'click']] },
      { action: '拖动时按住，临时关闭吸附', keys: [['alt']] },
      { action: '全选元素', keys: [['mod', 'a']] },
      { action: '移动选中元素 1 像素 / 10 像素', keys: [['arrows'], ['shift', 'arrows']] },
      {
        action: '复制 / 粘贴 / 克隆选中元素',
        keys: [
          ['mod', 'c'],
          ['mod', 'v'],
          ['mod', 'd'],
        ],
      },
      { action: '删除选中元素', keys: [['delete']] },
      { action: '取消选中', keys: [['esc']] },
    ],
  },
  {
    id: 'global',
    title: '全局',
    rows: [
      {
        action: '撤销 / 重做',
        keys: [
          ['mod', 'z'],
          ['mod', 'shift', 'z'],
        ],
      },
      { action: '打开命令面板', keys: [['mod', 'k']] },
      { action: '打开设置', keys: [['mod', ',']] },
      { action: '切换专注模式', keys: [['mod', 'shift', 'f']] },
      { action: '保存（改动已自动保存）', keys: [['mod', 's']] },
      { action: '查看快捷键', keys: [['?']] },
    ],
  },
  {
    id: 'agent',
    title: '对话输入',
    rows: [
      { action: '发送指令', keys: [['enter']] },
      { action: '输入框内换行', keys: [['shift', 'enter']] },
    ],
  },
]
