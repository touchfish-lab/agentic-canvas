/**
 * 元素的用户可读名称：统一供图层列表、@ 提及选择器、体检建议与 Agent 回复使用。
 * 界面上不再出现元素 ID（`el-id-…`），同名或无标题的元素用画布方位与序号区分。
 */

import type { CanvasDocument, CanvasElement, ShapeKind } from '../shared/element'
import { boundingBoxCenter, computeElementBoundingBox, type BoundingBox } from '../shared/geometry'

/** 图形种类的中文名，与底部工具条的叫法一致 */
const SHAPE_KIND_LABELS: Readonly<Record<ShapeKind, string>> = {
  rectangle: '矩形',
  circle: '椭圆',
  diamond: '菱形',
  triangle: '三角形',
  hexagon: '六边形',
  star: '星形',
}

/** 方位标签，按行（上 / 中 / 下）与列（左 / 中 / 右）取值 */
const POSITION_LABELS: Readonly<ReadonlyArray<readonly string[]>> = [
  ['左上角', '上方', '右上角'],
  ['左侧', '中间', '右侧'],
  ['左下角', '下方', '右下角'],
]

/** 元素类型的中文名：文本 / 具体图形名 / 图片 / 连线 / 场景 */
export function elementTypeName(element: CanvasElement): string {
  if (element.type === 'shape') return SHAPE_KIND_LABELS[element.shapeKind] ?? '图形'
  if (element.type === 'connector') return '连线'
  if (element.type === 'image') return '图片'
  if (element.type === 'scene') return '场景'
  return '文本'
}

/** 元素自带的名称（文字 / 替代文本 / 场景标题），折叠空白并截断；没有名称时返回空串 */
export function elementTitle(element: CanvasElement, maxLength = 20): string {
  const raw =
    element.type === 'scene'
      ? element.title
      : element.type === 'image'
        ? (element.alt ?? '')
        : element.type === 'connector'
          ? (element.text ?? '')
          : element.text
  const title = raw.replace(/\s+/g, ' ').trim()
  return title.length > maxLength ? `${title.slice(0, maxLength)}…` : title
}

/** 参与方位计算的元素：场景元数据不渲染，不计入画布范围 */
function positionedElements(document: CanvasDocument): CanvasElement[] {
  return Object.values(document.elements).filter((element) => element.type !== 'scene')
}

/** 全部可见元素包围盒的并集；没有任何元素时返回 undefined */
function documentBounds(document: CanvasDocument): BoundingBox | undefined {
  const boxes = positionedElements(document).map(computeElementBoundingBox)
  if (boxes.length === 0) return undefined
  const minX = Math.min(...boxes.map((box) => box.x))
  const minY = Math.min(...boxes.map((box) => box.y))
  const maxX = Math.max(...boxes.map((box) => box.x + box.width))
  const maxY = Math.max(...boxes.map((box) => box.y + box.height))
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
}

/** 元素中心落在画布九宫格的哪个方位：左上角 / 上方 / 右上角 / 左侧 / 中间 / 右侧 / 左下角 / 下方 / 右下角 */
export function elementPositionLabel(element: CanvasElement, document: CanvasDocument): string {
  return positionLabelWithin(element, documentBounds(document))
}

/**
 * 按已算好的画布范围取方位。批量取名时复用同一个范围：
 * `documentBounds` 要遍历整张画布，逐个元素重算会让一批无名元素的取名成为平方级开销。
 */
function positionLabelWithin(element: CanvasElement, bounds: BoundingBox | undefined): string {
  if (!bounds) return '中间'
  const center = boundingBoxCenter(computeElementBoundingBox(element))
  const column =
    bounds.width <= 0
      ? 1
      : Math.min(2, Math.max(0, Math.floor(((center.x - bounds.x) / bounds.width) * 3)))
  const row =
    bounds.height <= 0
      ? 1
      : Math.min(2, Math.max(0, Math.floor(((center.y - bounds.y) / bounds.height) * 3)))
  return POSITION_LABELS[row]![column]!
}

export interface DescribeElementsOptions {
  /** 名称截断长度，默认 20 字 */
  readonly maxLength?: number
}

/**
 * 为一批元素生成逐个对应的用户可读名称：
 * - 有名称：「类型「名称」」，如 `矩形「用户指令」`；批内同名时追加方位，如 `矩形「待办」（左侧）`；
 * - 无名称：「方位的类型」，如 `左上角的矩形`；画布上同类无名元素落在同一方位时追加序号，
 *   如 `左上角的矩形（第 2 个）`。
 * id 在文档中不存在时记为「已删除的元素」。
 */
export function describeElements(
  document: CanvasDocument,
  ids: readonly string[],
  options: DescribeElementsOptions = {},
): string[] {
  const maxLength = options.maxLength ?? 20
  const entries = ids.map((id) => ({ id, element: document.elements[id] }))
  // 画布范围只算一次，批内所有无名元素共用
  const bounds = documentBounds(document)
  const names: string[] = entries.map(({ element }) => {
    if (!element) return '已删除的元素'
    const type = elementTypeName(element)
    const title = elementTitle(element, maxLength)
    return title === '' ? `${positionLabelWithin(element, bounds)}的${type}` : `${type}「${title}」`
  })

  // 同名（或同方位的无名元素）在批内重复时，依次追加方位、序号区分
  const countBy = (keyOf: (index: number) => string) => {
    const counts = new Map<string, number>()
    entries.forEach((_entry, index) => {
      const key = keyOf(index)
      counts.set(key, (counts.get(key) ?? 0) + 1)
    })
    return counts
  }
  const baseCounts = countBy((index) => names[index]!)
  const seen = new Map<string, number>()
  return names.map((base, index) => {
    const element = entries[index]!.element
    if (!element || baseCounts.get(base) === 1) return base

    const position = positionLabelWithin(element, bounds)
    const named = elementTitle(element, maxLength) !== ''
    if (named) {
      const keyed = `${base}（${position}`
      seen.set(keyed, (seen.get(keyed) ?? 0) + 1)
      const occurrence = seen.get(keyed)!
      return occurrence === 1 ? `${keyed}）` : `${keyed}，第 ${occurrence} 个）`
    }
    // 无名元素：`方位的类型` 已含方位，重复说明同一方位有多个，按文档顺序编号
    seen.set(base, (seen.get(base) ?? 0) + 1)
    return `${base}（第 ${seen.get(base)} 个）`
  })
}

/** 把名称列表拼成一句话，超过 limit 个时折叠为「等 N 个元素」 */
export function formatElementNameList(names: readonly string[], limit = 6): string {
  if (names.length === 0) return ''
  const shown = names.slice(0, limit).join('、')
  return names.length > limit ? `${shown} 等 ${names.length} 个元素` : shown
}
