/**
 * 渲染层视觉常量(任务 6.1, 6.3)
 *
 * 职责归属: 成员 A (画布引擎与协同通道)
 * 说明: M1 阶段以内联样式渲染;样式主题化在 M2 交互打磨时统一处理
 */

/** 画布背景色 */
export const CANVAS_BACKGROUND = '#ffffff'

/** 默认连线描边色(与箭头 marker 一致) */
export const CONNECTOR_DEFAULT_STROKE = '#475569'

/** 高亮瞬态视觉: 琥珀色外环 */
export const HIGHLIGHT_STROKE = '#f59e0b'

/** 聚焦瞬态视觉: 蓝色内环 */
export const FOCUS_STROKE = '#2563eb'

/** 高亮/聚焦外环与元素包围盒的留白间距 */
export const HIGHLIGHT_PADDING = 8

/** 聚焦内环与元素包围盒的留白间距 */
export const FOCUS_PADDING = 4

/** 画布精选语义色卡(检查器、悬浮工具条与模板共用) */
export interface CanvasColorPreset {
  readonly id: string
  readonly label: string
  readonly fill: string
  readonly stroke: string
  readonly color: string
}

export const CANVAS_COLOR_PRESETS: readonly CanvasColorPreset[] = [
  { id: 'ocean', label: '海洋蓝', fill: '#eef6ff', stroke: '#7fb0e3', color: '#1e3a5f' },
  { id: 'teal', label: '青碧绿', fill: '#e6f5f2', stroke: '#5eb5a6', color: '#134e4a' },
  { id: 'emerald', label: '翡翠绿', fill: '#ecfdf5', stroke: '#6ee7b7', color: '#065f46' },
  { id: 'amber', label: '琥珀橙', fill: '#fffbeb', stroke: '#f59e0b', color: '#78350f' },
  { id: 'rose', label: '珊瑚红', fill: '#fff1f2', stroke: '#fb7185', color: '#881337' },
  { id: 'violet', label: '星云紫', fill: '#f5f3ff', stroke: '#a78bfa', color: '#4c1d95' },
  { id: 'indigo', label: '靛青蓝', fill: '#eef2ff', stroke: '#818cf8', color: '#312e81' },
  { id: 'slate', label: '石墨灰', fill: '#f8fafc', stroke: '#94a3b8', color: '#1e293b' },
]
