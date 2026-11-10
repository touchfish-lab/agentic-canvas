/**
 * 画布结构不变量检查器 (任务 5.3, D8)
 *
 * 规范依据: openspec/changes/m0-foundation/specs/canvas-store/spec.md
 * 核心目标: 保证任何 bug 路径都无法把画布写进不可恢复状态。
 *
 * 不变量约束:
 * 1. connector 的 fromId 必须在元素集合中存在
 * 2. connector 的 toId 必须在元素集合中存在
 * 3. 基础元素 ID 与字典键必须完全一致
 * 4. connector 禁止自环: fromId 与 toId 不得指向同一元素 (审查整改 3.4)
 * 5. connector 两端不得指向另一条连线, 端点必须是 text/shape 元素 (审查整改 3.4)
 * 6. 元素级字段完整性 (审查整改 5.2 / 5.8): position/size 必须为有限数值, text/shapeKind/锚点类型合法,
 *    style 整体必须为对象 —— 渲染层对 element.style 整体解引用, 缺失会在渲染期抛 TypeError 导致白屏
 */

import type { CanvasElement } from '../shared/element'
import { isConnectorElement } from '../shared/element'
import { StoreInvariantError } from './errors'

const SHAPE_KINDS: ReadonlySet<string> = new Set([
  'rectangle',
  'circle',
  'diamond',
  'triangle',
  'hexagon',
  'star',
])
const ANCHOR_POSITIONS: ReadonlySet<string> = new Set([
  'top',
  'right',
  'bottom',
  'left',
  'center',
  'auto',
])

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

/** 审查整改 5.2: 反序列化后的元素字段可能是任意 JSON 值, 逐字段以运行时校验收口 */
function isPlainPoint(value: unknown): value is { x: number; y: number } {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    isFiniteNumber((value as { x?: unknown }).x) &&
    isFiniteNumber((value as { y?: unknown }).y)
  )
}

function isPlainSize(value: unknown): value is { width: number; height: number } {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    isFiniteNumber((value as { width?: unknown }).width) &&
    isFiniteNumber((value as { height?: unknown }).height) &&
    (value as { width: number }).width >= 0 &&
    (value as { height: number }).height >= 0
  )
}

/**
 * 校验元素集合的结构不变量
 * @throws {StoreInvariantError} 发现任何悬挂引用或损坏结构时抛出
 */
export function checkStructureInvariants(elements: Readonly<Record<string, CanvasElement>>): void {
  for (const [id, element] of Object.entries(elements)) {
    if (!element || typeof element !== 'object') {
      throw new StoreInvariantError(`画布元素 "${id}" 数据无效: 必须是非空对象`)
    }

    if (element.id !== id) {
      throw new StoreInvariantError(
        `画布元素 ID 不匹配: 字典键为 "${id}", 但元素内部 id 为 "${element.id}"`,
      )
    }

    // 审查整改 5.2: 元素级字段完整性。损坏的反序列化数据(如缺 position 或字段类型漂移)
    // 必须在此拦截, 由恢复链路以空画布兜底, 而不是流入渲染层后因 undefined 算术崩溃白屏。
    const position = element.position as unknown
    if (!isPlainPoint(position)) {
      throw new StoreInvariantError(
        `画布元素 "${id}" 数据无效: "position" 必须是包含有限数值 x/y 的对象`,
      )
    }
    const size = element.size as unknown
    if (!isPlainSize(size)) {
      throw new StoreInvariantError(
        `画布元素 "${id}" 数据无效: "size" 必须是包含非负有限数值 width/height 的对象`,
      )
    }

    const sceneId = (element as { sceneId?: unknown }).sceneId
    if (sceneId !== undefined && typeof sceneId !== 'string') {
      throw new StoreInvariantError(`画布元素 "${id}" 数据无效: "sceneId" 若存在必须是字符串`)
    }
    if (typeof sceneId === 'string' && !elements[sceneId]) {
      throw new StoreInvariantError(
        `结构不变量破坏: 元素 "${id}" 的 sceneId "${sceneId}" 不存在 (场景悬挂引用)`,
      )
    }

    // 审查整改 5.8: style 必须是对象。渲染层 (ElementView.tsx:34/:76/:168) 直接解引用
    // element.style 读取 textAlign/stroke/fill 等, 整个对象缺失或非对象会在渲染期抛 TypeError,
    // 表现为整块画布白屏。对 style 内部字段的取值校验属于工具 schema 的职责, 此处只堵结构缺失。
    const style = (element as { style?: unknown }).style
    if (!style || typeof style !== 'object' || Array.isArray(style)) {
      throw new StoreInvariantError(
        `画布元素 "${id}" 数据无效: "style" 必须是对象 (缺失或非对象会在渲染层导致白屏)`,
      )
    }

    if (element.type === 'text' || element.type === 'shape') {
      const text = (element as { text?: unknown }).text
      if (typeof text !== 'string') {
        throw new StoreInvariantError(
          `画布元素 "${id}" 数据无效: ${element.type} 元素的 "text" 必须为字符串`,
        )
      }
      if (element.type === 'text') {
        const textStyle = (
          element as {
            style?: {
              textFill?: unknown
              textShadow?: unknown
              fontStyle?: unknown
              textTransform?: unknown
              letterSpacing?: unknown
              textStroke?: unknown
              textStrokeWidth?: unknown
            }
          }
        ).style
        const enums: readonly [string, unknown, readonly string[]][] = [
          ['textFill', textStyle?.textFill, ['solid', 'gold', 'silver']],
          ['textShadow', textStyle?.textShadow, ['auto', 'none', 'poster']],
          ['fontStyle', textStyle?.fontStyle, ['normal', 'italic']],
          ['textTransform', textStyle?.textTransform, ['none', 'uppercase']],
        ]
        for (const [key, value, allowed] of enums) {
          if (value !== undefined && !allowed.includes(String(value))) {
            throw new StoreInvariantError(
              `文本元素 "${id}" 数据无效: style.${key} 必须是 ${allowed.join('/')}`,
            )
          }
        }
        for (const [key, value] of [
          ['letterSpacing', textStyle?.letterSpacing],
          ['textStrokeWidth', textStyle?.textStrokeWidth],
        ] as const) {
          if (value !== undefined && (typeof value !== 'number' || !Number.isFinite(value))) {
            throw new StoreInvariantError(`文本元素 "${id}" 数据无效: style.${key} 必须是有限数字`)
          }
        }
        if (textStyle?.textStroke !== undefined && typeof textStyle.textStroke !== 'string') {
          throw new StoreInvariantError(`文本元素 "${id}" 数据无效: style.textStroke 必须是字符串`)
        }
      }
    } else if (element.type === 'scene') {
      const template = (element as { template?: unknown }).template
      const spec = (element as { spec?: unknown }).spec
      const sceneTitle = (element as { title?: unknown }).title
      if (typeof template !== 'string' || template === '') {
        throw new StoreInvariantError(`场景元素 "${id}" 数据无效: "template" 必须是非空字符串`)
      }
      if (!spec || typeof spec !== 'object' || Array.isArray(spec)) {
        throw new StoreInvariantError(`场景元素 "${id}" 数据无效: "spec" 必须是对象`)
      }
      if (typeof sceneTitle !== 'string') {
        throw new StoreInvariantError(`场景元素 "${id}" 数据无效: "title" 必须是字符串`)
      }
    } else if (element.type === 'image') {
      const src = (element as { src?: unknown }).src
      if (typeof src !== 'string' || src.trim() === '') {
        throw new StoreInvariantError(`图片元素 "${id}" 数据无效: "src" 必须是非空字符串`)
      }
      const fit = (element as { style?: { fit?: unknown } }).style?.fit
      if (
        fit !== undefined &&
        fit !== 'cover' &&
        fit !== 'contain' &&
        fit !== 'cover-top' &&
        fit !== 'cover-bottom'
      ) {
        throw new StoreInvariantError(
          `图片元素 "${id}" 数据无效: style.fit 必须是 cover/contain/cover-top/cover-bottom`,
        )
      }
      const filter = (element as { style?: { filter?: unknown } }).style?.filter
      if (
        filter !== undefined &&
        filter !== 'none' &&
        filter !== 'grayscale' &&
        filter !== 'sepia' &&
        filter !== 'cinematic'
      ) {
        throw new StoreInvariantError(
          `图片元素 "${id}" 数据无效: style.filter 必须是 none/grayscale/sepia/cinematic`,
        )
      }
    } else if (element.type === 'connector') {
      if (element.text !== undefined && typeof element.text !== 'string') {
        throw new StoreInvariantError(`连线元素 "${id}" 数据无效: 可选 "text" 若存在必须为字符串`)
      }
    }

    if (element.type === 'shape') {
      const shapeKind = (element as { shapeKind?: unknown }).shapeKind
      if (typeof shapeKind !== 'string' || !SHAPE_KINDS.has(shapeKind)) {
        throw new StoreInvariantError(
          `画布元素 "${id}" 数据无效: shapeKind "${String(shapeKind)}" 非法`,
        )
      }
    }

    if (isConnectorElement(element)) {
      if (!element.fromId || typeof element.fromId !== 'string') {
        throw new StoreInvariantError(`连线元素 "${id}" 缺少有效的 "fromId"`)
      }
      if (!element.toId || typeof element.toId !== 'string') {
        throw new StoreInvariantError(`连线元素 "${id}" 缺少有效的 "toId"`)
      }

      const sourceExists = Boolean(elements[element.fromId])
      const targetExists = Boolean(elements[element.toId])

      if (!sourceExists && !targetExists) {
        throw new StoreInvariantError(
          `结构不变量破坏: 连线 "${id}" 的起点元素 "${element.fromId}" 与终点元素 "${element.toId}" 均不存在 (双端悬挂引用)`,
        )
      }

      if (!sourceExists) {
        throw new StoreInvariantError(
          `结构不变量破坏: 连线 "${id}" 的起点元素 "${element.fromId}" 不存在 (起点悬挂引用)`,
        )
      }

      if (!targetExists) {
        throw new StoreInvariantError(
          `结构不变量破坏: 连线 "${id}" 的终点元素 "${element.toId}" 不存在 (终点悬挂引用)`,
        )
      }

      // 审查整改 5.2: 锚点字段若存在必须合法, 防止渲染层端点计算拿到未知锚点字符串
      const anchors: ReadonlyArray<[string, unknown]> = [
        ['fromAnchor', element.fromAnchor],
        ['toAnchor', element.toAnchor],
      ]
      for (const [field, value] of anchors) {
        if (value !== undefined && (typeof value !== 'string' || !ANCHOR_POSITIONS.has(value))) {
          throw new StoreInvariantError(
            `连线元素 "${id}" 数据无效: "${field}" 值 "${String(value)}" 非法`,
          )
        }
      }

      // 审查整改 3.4: 禁止自环连线
      if (element.fromId === element.toId) {
        throw new StoreInvariantError(
          `结构不变量破坏: 连线 "${id}" 的起点与终点指向同一元素 "${element.fromId}" (禁止自环)`,
        )
      }

      // 审查整改 3.4: 禁止连线端点指向另一条连线
      if (isConnectorElement(elements[element.fromId])) {
        throw new StoreInvariantError(
          `结构不变量破坏: 连线 "${id}" 的起点 "${element.fromId}" 是连线元素 (禁止连线连接连线)`,
        )
      }
      if (isConnectorElement(elements[element.toId])) {
        throw new StoreInvariantError(
          `结构不变量破坏: 连线 "${id}" 的终点 "${element.toId}" 是连线元素 (禁止连线连接连线)`,
        )
      }
    }
  }
}
