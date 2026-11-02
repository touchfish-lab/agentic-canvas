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
