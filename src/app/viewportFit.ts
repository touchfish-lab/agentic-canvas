/**
 * 视口与内容的几何计算: 「适应」按内容缩放、新增内容的视图跟随、高亮居中与滚轮平移范围。
 *
 * 全部是无 DOM 依赖的纯函数, 界面层只负责读取舞台与画板的实时布局后传入。
 *
 * 规格依据: openspec/changes/content-fit-and-viewport-follow/specs/workbench-ui/spec.md
 * 设计依据: openspec/changes/content-fit-and-viewport-follow/design.md
 *
 * 坐标约定(与 elementSpawn 一致): 画板点 p 的页面坐标
 *   = 画板原点(未平移缩放) + pan + scale * p + (1 - scale) * 变换原点
 */

import type { Point, Size } from '../shared/element'
import type { BoundingBox } from '../shared/geometry'
import { buildSpawnViewport, type SpawnViewportSource } from './elementSpawn'

/** 内容与安全区边缘之间的留边距(CSS px) */
export const VIEWPORT_CONTENT_MARGIN = 32

/** 滚轮平移的保底范围(CSS px), 与原先写死的 ±800 / ±600 一致; 内容超出画板时按需放大 */
export const WHEEL_PAN_FLOOR: Readonly<Point> = { x: 800, y: 600 }

/** 安全区与悬浮遮挡物(小地图)之间保留的间隙(CSS px) */
const OCCLUDER_GAP = 8

/** 安全区为避让悬浮遮挡物最多让出的高度(CSS px): 再多就不值得让 */
const MAX_OCCLUDER_RETREAT = 160
/** 贴右侧的浮层(抽屉)让出空间后,安全区至少保留舞台宽度的这一比例;再窄就不让,避免目标被挤到不可读 */
const MIN_SIDE_SAFE_RATIO = 0.4

/** 滚轮平移到尽头时, 内容区域仍要留在视野内的最小尺寸(CSS px), 避免把画布整块移丢 */
const PAN_KEEP_VISIBLE = 80

/** 按画板适配(无元素或元素都在画板内)时左右合计留白与底部预留, 与原 useCanvasScale 实现一致 */
const ARTBOARD_FIT_HORIZONTAL_INSET = 72
const ARTBOARD_FIT_BOTTOM_RESERVE = 150

/** 包围盒判定与可视判定的容差, 避免取整后的边缘接触被误判 */
const EPSILON = 0.5

/** 缩放比例的上下限, 由界面层按 MIN_VIEWPORT_SCALE / MAX_VIEWPORT_SCALE 传入 */
export interface ViewportScaleLimits {
  readonly minScale: number
  readonly maxScale: number
}

/** 视图状态: 缩放比例与平移量(CSS px) */
export interface ViewportTransform {
  readonly scale: number
  readonly pan: Point
}

/** 舞台布局: 与 SpawnViewportSource 同构(不含当前平移缩放), 由界面层读取后传入 */
export type StageLayout = Omit<SpawnViewportSource, 'pan' | 'scale'>

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max)
}

function isValidBox(box: BoundingBox | null | undefined): box is BoundingBox {
  return (
    box !== null &&
    box !== undefined &&
    Number.isFinite(box.x) &&
    Number.isFinite(box.y) &&
    Number.isFinite(box.width) &&
    Number.isFinite(box.height) &&
    box.width >= 0 &&
    box.height >= 0
  )
}

function boxRight(box: BoundingBox): number {
  return box.x + box.width
}

function boxBottom(box: BoundingBox): number {
  return box.y + box.height
}

function boxCenter(box: BoundingBox): Point {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
}

/** 取整到整像素; 「+ 0」把 Math.round(-0.4) 得到的 -0 归一成 0, 避免出现 -0px */
function roundPoint(point: Point): Point {
  return { x: Math.round(point.x) + 0, y: Math.round(point.y) + 0 }
}

/** 多个包围盒的并集; 没有有效包围盒时返回 null */
export function unionBoxes(boxes: readonly BoundingBox[]): BoundingBox | null {
  let union: BoundingBox | null = null
  for (const box of boxes) {
    if (!isValidBox(box)) continue
    const x = Math.min(union?.x ?? box.x, box.x)
    const y = Math.min(union?.y ?? box.y, box.y)
    union = {
      x,
      y,
      width: Math.max(union === null ? boxRight(box) : boxRight(union), boxRight(box)) - x,
      height: Math.max(union === null ? boxBottom(box) : boxBottom(union), boxBottom(box)) - y,
    }
  }
  return union
}

/** inner 是否整体落在 outer 内(允许 EPSILON 容差) */
export function containsBox(outer: BoundingBox, inner: BoundingBox): boolean {
  return (
    inner.x >= outer.x - EPSILON &&
    inner.y >= outer.y - EPSILON &&
    boxRight(inner) <= boxRight(outer) + EPSILON &&
    boxBottom(inner) <= boxBottom(outer) + EPSILON
  )
}

export { collectContentBox } from '../canvas/canvasBounds'

/** 当前视图状态下画板点的页面坐标 */
function canvasToPage(layout: StageLayout, transform: ViewportTransform, point: Point): Point {
  return {
    x:
      layout.canvasOrigin.x +
      transform.pan.x +
      transform.scale * point.x +
      (1 - transform.scale) * layout.transformOrigin.x,
    y:
      layout.canvasOrigin.y +
      transform.pan.y +
      transform.scale * point.y +
      (1 - transform.scale) * layout.transformOrigin.y,
  }
}

/**
 * 让画板点 canvasPoint 落在页面点 pagePoint 上所需的平移量(给定缩放, 取整)。
 * 平移为 0 时该点的页面位置只取决于缩放, 所以平移量 = 目标位置 - 该位置。
 */
function panToPlace(
  layout: StageLayout,
  scale: number,
  canvasPoint: Point,
  pagePoint: Point,
): Point {
  const atRest = canvasToPage(layout, { pan: { x: 0, y: 0 }, scale }, canvasPoint)
  return roundPoint({ x: pagePoint.x - atRest.x, y: pagePoint.y - atRest.y })
}

/**
 * 安全区: 舞台扣除上下内边距(顶部视口工具条、底部工具岛占位)后的区域;
 * 若有贴底的悬浮遮挡物(如小地图)压在其下部, 再把下边缘抬到遮挡物上方;
 * 若有贴右且纵向盖住整个安全区的浮层(「对话与审计」抽屉, issue #191), 把右边缘收到浮层左侧。
 * 遮挡物没有布局(尺寸为 0)、不与安全区相交或要让出过多时忽略。
 */
export function resolveSafeArea(
  source: Pick<StageLayout, 'stageRect' | 'paddingTop' | 'paddingBottom'>,
  occluders: readonly BoundingBox[] = [],
): BoundingBox {
  const normalizePadding = (value: number): number =>
    Number.isFinite(value) && value > 0 ? value : 0
  const paddingTop = normalizePadding(source.paddingTop)
  const paddingBottom = normalizePadding(source.paddingBottom)
  const top = source.stageRect.y + paddingTop
  let bottom = source.stageRect.y + source.stageRect.height - paddingBottom
  const stageRight = boxRight(source.stageRect)
  let right = stageRight
  for (const occluder of occluders) {
    if (!isValidBox(occluder) || occluder.width <= 0 || occluder.height <= 0) continue
    // 只处理与安全区相交、且压在其上的遮挡物
    if (boxRight(occluder) <= source.stageRect.x || occluder.x >= stageRight) {
      continue
    }
    if (boxBottom(occluder) <= top || occluder.y >= bottom) continue
    // 贴右侧、纵向盖住整个安全区的浮层(抽屉): 让出右侧, 但至少给画布留下舞台宽度的 40%
    if (
      boxRight(occluder) >= stageRight - 1 &&
      occluder.y <= top &&
      boxBottom(occluder) >= bottom
    ) {
      const nextRight = Math.min(right, occluder.x - OCCLUDER_GAP)
      if (nextRight - source.stageRect.x >= source.stageRect.width * MIN_SIDE_SAFE_RATIO) {
        right = nextRight
      }
      continue
    }
    const retreat = bottom - (occluder.y - OCCLUDER_GAP)
    if (retreat <= 0 || retreat > MAX_OCCLUDER_RETREAT) continue
    bottom -= retreat
  }
  return {
    x: source.stageRect.x,
    y: top,
    width: Math.max(0, right - source.stageRect.x),
    height: Math.max(0, bottom - top),
  }
}

export type ViewportFitOverlayEdge = 'left' | 'right' | 'top' | 'bottom' | 'top-right' | 'floating'

/** 面板可能相对按钮绝对定位，按各自的实际边界参与适应和尺寸监听。 */
export const FIT_OVERLAY_GROUPS = [
  { edge: 'left', selector: '.floating-toolbar' },
  { edge: 'right', selector: '.workbench-drawer' },
  { edge: 'top', selector: '.shortcuts-hint-toast,.zoom-pill,.selection-toolbar' },
  {
    edge: 'floating',
    selector:
      '.health-capsule,.health-panel,.selbar-layout-popover,.selbar-more-popover,.change-receipt-bar,.change-receipt-review-panel',
  },
  {
    edge: 'bottom',
    selector: '.canvas-command-bar,.canvas-minimap,.minimap-collapsed-btn',
  },
] as const
export const FIT_OVERLAYS = FIT_OVERLAY_GROUPS.map(({ selector }) => selector).join(',')

export interface ViewportFitOverlay {
  readonly bounds: BoundingBox
  readonly edge: ViewportFitOverlayEdge
}

/** 从适应视口区域中扣除遮挡图表的舞台浮层。 */
export function resolveViewportFitArea(
  stageRect: BoundingBox,
  paddingTop: number,
  paddingBottom: number,
  overlays: readonly ViewportFitOverlay[],
): BoundingBox {
  let left = stageRect.x
  let right = boxRight(stageRect)
  let top = stageRect.y + (Number.isFinite(paddingTop) ? Math.max(0, paddingTop) : 0)
  let bottom =
    boxBottom(stageRect) - (Number.isFinite(paddingBottom) ? Math.max(0, paddingBottom) : 0)

  const panels: BoundingBox[] = []
  for (const overlay of overlays) {
    const box = overlay.bounds
    if (
      !isValidBox(box) ||
      box.width <= 0 ||
      box.height <= 0 ||
      box.x >= boxRight(stageRect) ||
      boxRight(box) <= stageRect.x ||
      box.y >= boxBottom(stageRect) ||
      boxBottom(box) <= stageRect.y
    )
      continue

    if (overlay.edge === 'left') left = Math.max(left, boxRight(box))
    else if (overlay.edge === 'right') right = Math.min(right, box.x)
    else if (overlay.edge === 'top') top = Math.max(top, boxBottom(box))
    else if (overlay.edge === 'bottom') bottom = Math.min(bottom, box.y)
    else panels.push(box)
  }
  const area = {
    x: left,
    y: top,
    width: Math.max(1, right - left),
    height: Math.max(1, bottom - top),
  }
  if (!panels.length) return area

  // 最大空矩形的左右边界必然贴着舞台或某个面板。逐个横向区间扫描纵向空隙，
  // 让向上、向下或贴边弹出的回执都按最终位置避让，避免依赖浮层的 DOM 顺序。
  const starts = [left, ...panels.map(boxRight).filter((x) => x > left && x < right)]
  const ends = [right, ...panels.map((box) => box.x).filter((x) => x > left && x < right)]
  panels.sort((a, b) => a.y - b.y)
  let best: BoundingBox | undefined
  for (const x of starts) {
    for (const end of ends) {
      if (x >= end) continue
      let y = top
      const consider = (limit: number) => {
        const width = end - x
        const height = limit - y
        if (height > 0 && (!best || width * height > best.width * best.height))
          best = { x, y, width, height }
      }
      for (const panel of panels) {
        if (panel.y >= bottom) break
        if (panel.x >= end || boxRight(panel) <= x) continue
        consider(panel.y)
        y = Math.max(y, boxBottom(panel))
      }
      consider(bottom)
    }
  }
  return best ?? { ...area, width: 1, height: 1 }
}

/** 按画板适配的缩放下限保底值，与原 useCanvasScale 实现一致 */
const ARTBOARD_FIT_MIN_SCALE = 0.1

/** 按画板适配的缩放: 左右合计留白 72, 底部预留 150, 最大 100%; 不低于 minScale（缺省保底 10%） */
export function fitArtboardScale(
  stageRect: BoundingBox,
  canvasSize: Size,
  minScale: number = ARTBOARD_FIT_MIN_SCALE,
): number {
  const availableWidth = stageRect.width - ARTBOARD_FIT_HORIZONTAL_INSET
  const availableHeight = stageRect.height - ARTBOARD_FIT_BOTTOM_RESERVE
  return Math.max(
    minScale,
    Math.min(availableWidth / canvasSize.width, availableHeight / canvasSize.height, 1),
  )
}

export interface ContentFitRequest extends ViewportScaleLimits {
  readonly safeArea?: BoundingBox
  /** 舞台实时布局 */
  readonly layout: StageLayout
  /** 全部元素的包围盒(画板坐标); 没有元素时为 null */
  readonly contentBox: BoundingBox | null
  /** 画板尺寸(画板坐标) */
  readonly canvasSize: Size
  /** 舞台内的悬浮遮挡物(页面坐标), 可选 */
  readonly occluders?: readonly BoundingBox[]
  /** 留边距(CSS px), 缺省 VIEWPORT_CONTENT_MARGIN */
  readonly margin?: number
}

export interface ContentFitResult extends ViewportTransform {
  /** 实际被适配的包围盒(画板坐标): 内容、画板或两者并集 */
  readonly fitBox: BoundingBox
  /** 内容是否超出画板，与是否采用安全区适配无关 */
  readonly exceedsArtboard: boolean
}

/**
 * 「适应」: 让全部元素完整进入安全区。
 *
 * - 传入实测安全区时，非空画布直接按内容适配。以下为未传入时的兼容行为。
 * - 没有元素, 或元素都在画板内: 按画板适配, 缩放与平移与原先一致(平移归零), 不放大视图;
 * - 有元素超出画板: 按「画板 ∪ 内容」的并集缩放(留边距)并居中, 画板与全部内容一起可见;
 *   缩放夹取在 [minScale, maxScale] 内, 夹取后仍放不下时以内容居中为准。
 */
export function fitViewportToContent(request: ContentFitRequest): ContentFitResult | null {
  const { layout, canvasSize, minScale, maxScale } = request
  if (!isValidBox(layout.stageRect)) return null
  if (layout.stageRect.width <= 0 || layout.stageRect.height <= 0) return null
  if (
    !Number.isFinite(layout.canvasOrigin.x) ||
    !Number.isFinite(layout.canvasOrigin.y) ||
    !Number.isFinite(layout.transformOrigin.x) ||
    !Number.isFinite(layout.transformOrigin.y) ||
    !Number.isFinite(canvasSize.width) ||
    !Number.isFinite(canvasSize.height) ||
    canvasSize.width <= 0 ||
    canvasSize.height <= 0
  ) {
    return null
  }

  const artboard: BoundingBox = {
    x: 0,
    y: 0,
    width: canvasSize.width,
    height: canvasSize.height,
  }
  const contentBox = isValidBox(request.contentBox) ? request.contentBox : null
  const exceedsArtboard = contentBox !== null && !containsBox(artboard, contentBox)

  // 没有需要带进来的画板外内容: 与原先一致, 按画板适配、平移归零
  if ((!exceedsArtboard && !request.safeArea) || contentBox === null) {
    return {
      scale: fitArtboardScale(layout.stageRect, canvasSize),
      pan: { x: 0, y: 0 },
      fitBox: artboard,
      exceedsArtboard: false,
    }
  }

  const fitBox = request.safeArea ? contentBox : (unionBoxes([artboard, contentBox]) ?? artboard)
  const safe = request.safeArea ?? resolveSafeArea(layout, request.occluders)
  const margin = request.margin ?? VIEWPORT_CONTENT_MARGIN
  const fitWidth = Math.max(1, safe.width - margin * 2)
  const fitHeight = Math.max(1, safe.height - margin * 2)
  const scale = clamp(
    Math.min(fitWidth / Math.max(1, fitBox.width), fitHeight / Math.max(1, fitBox.height)),
    minScale,
    maxScale,
  )
  return {
    scale,
    pan: panToPlace(layout, scale, boxCenter(fitBox), boxCenter(safe)),
    fitBox,
    exceedsArtboard,
  }
}

/** 安全区内再留出边距后的「完全可见」判定区域 */
function insetBox(box: BoundingBox, margin: number): BoundingBox {
  return {
    x: box.x + margin,
    y: box.y + margin,
    width: Math.max(0, box.width - margin * 2),
    height: Math.max(0, box.height - margin * 2),
  }
}

/** 以动画结束后的视图投影完整内容，避免读取过渡中的 SVG 边界。 */
export function isContentVisible(
  layout: StageLayout,
  transform: ViewportTransform,
  content: BoundingBox,
  safeArea: BoundingBox,
  margin: number,
): boolean {
  return containsBox(insetBox(safeArea, margin), {
    ...canvasToPage(layout, transform, content),
    width: content.width * transform.scale,
    height: content.height * transform.scale,
  })
}

/** 视图跟随只会缩小、不会放大, 所以只需要缩放下限 */
export interface ViewportRevealRequest {
  /** 缩放下限(MIN_VIEWPORT_SCALE) */
  readonly minScale: number
  /** 舞台实时布局与当前平移缩放; 无法测量布局时为 null */
  readonly source: SpawnViewportSource | null
  /** 要带进视野的目标包围盒(画板坐标) */
  readonly target: BoundingBox
  /** 舞台内的悬浮遮挡物(页面坐标), 可选 */
  readonly occluders?: readonly BoundingBox[]
  /** 留边距(CSS px), 缺省 VIEWPORT_CONTENT_MARGIN */
  readonly margin?: number
}

/**
 * 视图跟随: 让 target 完整进入安全区(含留边距)所需的视图状态。
 *
 * - 已经完整可见: 返回 null, 视图不动;
 * - 当前缩放放得下: 只做最小平移(哪一侧出界就往哪一侧移), 保留用户对上下文的认知;
 * - 当前缩放放不下: 缩小到刚好放得下(不低于 minScale)后居中; 缩到下限仍放不下也居中。
 */
export function resolveViewportReveal(request: ViewportRevealRequest): ViewportTransform | null {
  const source = request.source
  if (source === null || !isValidBox(request.target)) return null
  if (buildSpawnViewport(source) === null) return null

  const margin = request.margin ?? VIEWPORT_CONTENT_MARGIN
  const safe = resolveSafeArea(source, request.occluders)
  const visibleArea = insetBox(safe, margin)
  const current: ViewportTransform = { pan: source.pan, scale: source.scale }
  if (isContentVisible(source, current, request.target, safe, margin)) return null
  const screenTopLeft = canvasToPage(source, current, request.target)
  const screen: BoundingBox = {
    x: screenTopLeft.x,
    y: screenTopLeft.y,
    width: source.scale * request.target.width,
    height: source.scale * request.target.height,
  }
  const fitsAt = (nextScale: number): boolean =>
    nextScale * request.target.width <= visibleArea.width + EPSILON &&
    nextScale * request.target.height <= visibleArea.height + EPSILON

  // 当前缩放放不下: 先缩小到刚好放得下(不低于下限), 之后一律居中
  if (!fitsAt(source.scale)) {
    const scale = clamp(
      Math.min(
        visibleArea.width / Math.max(1, request.target.width),
        visibleArea.height / Math.max(1, request.target.height),
      ),
      request.minScale,
      source.scale,
    )
    return { scale, pan: panToPlace(source, scale, boxCenter(request.target), boxCenter(safe)) }
  }

  // 放得下: 最小平移, 哪一侧出界就补哪一侧
  return {
    scale: source.scale,
    pan: roundPoint({
      x:
        source.pan.x +
        (screen.x < visibleArea.x
          ? visibleArea.x - screen.x
          : boxRight(screen) > boxRight(visibleArea)
            ? boxRight(visibleArea) - boxRight(screen)
            : 0),
      y:
        source.pan.y +
        (screen.y < visibleArea.y
          ? visibleArea.y - screen.y
          : boxBottom(screen) > boxBottom(visibleArea)
            ? boxBottom(visibleArea) - boxBottom(screen)
            : 0),
    }),
  }
}

export interface ViewportCenterRequest {
  /** 舞台实时布局与当前平移缩放; 无法测量布局时为 null */
  readonly source: SpawnViewportSource | null
  /** 要居中的目标包围盒(画板坐标) */
  readonly target: BoundingBox
  /** 舞台内的悬浮遮挡物(页面坐标), 可选 */
  readonly occluders?: readonly BoundingBox[]
}

/**
 * 高亮居中: 把 target 的中心平移到安全区中心, 缩放不变。
 * 不再对平移量做固定夹取, 画板外任意距离的元素都能被定位到。
 */
export function centerViewportOnBox(request: ViewportCenterRequest): Point | null {
  const source = request.source
  if (source === null || !isValidBox(request.target)) return null
  if (buildSpawnViewport(source) === null) return null
  return panToPlace(
    source,
    source.scale,
    boxCenter(request.target),
    boxCenter(resolveSafeArea(source, request.occluders)),
  )
}

/** 单轴滚轮平移范围: 保底 ±floor; 内容区域超出时按内容范围放大, 保证滚轮能到达全部内容 */
export function resolvePanLimit(axis: {
  /** 内容区域起始边缘相对可视区起始边缘的偏移(平移为 0 时, CSS px) */
  readonly regionStart: number
  /** 内容区域结束边缘相对可视区起始边缘的偏移(平移为 0 时, CSS px) */
  readonly regionEnd: number
  readonly visibleSize: number
  /** 平移到尽头时内容区域仍留在视野内的尺寸 */
  readonly keep: number
  readonly floor: number
}): { readonly min: number; readonly max: number } {
  return {
    min: -Math.max(axis.floor, axis.regionEnd - axis.keep),
    max: Math.max(axis.floor, axis.visibleSize - axis.regionStart - axis.keep),
  }
}

export interface WheelPanLimitRequest {
  /** 舞台实时布局与当前平移缩放; 无法测量布局时为 null */
  readonly source: SpawnViewportSource | null
  /** 允许到达的内容区域(画板与全部元素的并集, 画板坐标) */
  readonly region: BoundingBox
  /** 滚轮平移的保底范围, 缺省 WHEEL_PAN_FLOOR */
  readonly floor?: Readonly<Point>
}

export interface PanLimits {
  readonly x: { readonly min: number; readonly max: number }
  readonly y: { readonly min: number; readonly max: number }
}

/** 滚轮平移允许的范围(CSS px); 无法测量布局时返回 null, 由调用方沿用保底范围 */
export function resolveWheelPanLimits(request: WheelPanLimitRequest): PanLimits | null {
  const source = request.source
  if (source === null || !isValidBox(request.region)) return null
  const atRest = buildSpawnViewport({ ...source, pan: { x: 0, y: 0 } })
  if (atRest === null) return null

  const start = canvasToPage(source, { pan: { x: 0, y: 0 }, scale: source.scale }, request.region)
  const floor = request.floor ?? WHEEL_PAN_FLOOR
  const axis = (
    regionStart: number,
    regionEnd: number,
    visibleSize: number,
    axisFloor: number,
  ): { readonly min: number; readonly max: number } =>
    resolvePanLimit({
      regionStart,
      regionEnd,
      visibleSize,
      keep: PAN_KEEP_VISIBLE,
      floor: axisFloor,
    })

  return {
    x: axis(
      start.x - atRest.visible.x,
      start.x + source.scale * request.region.width - atRest.visible.x,
      atRest.visible.width,
      floor.x,
    ),
    y: axis(
      start.y - atRest.visible.y,
      start.y + source.scale * request.region.height - atRest.visible.y,
      atRest.visible.height,
      floor.y,
    ),
  }
}
