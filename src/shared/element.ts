/**
 * 画布数据模型类型定义(任务 2.1, 2.4, D8)
 *
 * 规范依据: openspec/changes/m0-foundation/specs/canvas-data-model/spec.md
 * 设计依据: openspec/changes/m0-foundation/design.md (D8)
 * 职责归属: 成员 A (画布引擎与协同通道)
 *
 * 核心约束:
 * 1. 支持四类元素: 文本(text)、图形(shape)、图片(image)、连线(connector)
 * 2. 元素统一包含唯一 id, type, position, size, style 字段
 * 3. 文本内容 text 对 text 与 shape 必填, 对 connector 可选
 * 4. connector 必须通过被连接元素的 id (fromId, toId) 引用两端, 禁止以绝对坐标直接表示端点
 * 5. connector 级联删除: 删除被连接元素时, 相连的 connector 一并删除, 画布不得残留悬挂引用
 * 6. 端点重算策略: 随被连接元素位置重算(见下方详细设计注释)
 */

/** 当前数据模型架构版本 */
export const CURRENT_SCHEMA_VERSION = 1

/** 二维点坐标 */
export interface Point {
  readonly x: number
  readonly y: number
}

/** 元素尺寸 */
export interface Size {
  readonly width: number
  readonly height: number
}

/** 基础元素样式属性 */
export interface BaseElementStyle {
  readonly opacity?: number
  readonly [key: string]: unknown
}

/** 文本元素样式 */
export interface TextElementStyle extends BaseElementStyle {
  readonly fontSize?: number
  readonly fontFamily?: string
  readonly fontWeight?: string | number
  readonly fontStyle?: 'normal' | 'italic'
  readonly letterSpacing?: number
  readonly textTransform?: 'none' | 'uppercase'
  readonly textStroke?: string
  readonly textStrokeWidth?: number
  readonly textShadow?: 'auto' | 'none' | 'poster'
  readonly textFill?: 'solid' | 'gold' | 'silver'
  readonly color?: string
  readonly textAlign?: 'left' | 'center' | 'right'
}

/** 图形种类: 常用白板流程图形状 */
export type ShapeKind = 'rectangle' | 'circle' | 'diamond' | 'triangle' | 'hexagon' | 'star'

/** 图形元素样式 */
export interface ShapeElementStyle extends BaseElementStyle {
  readonly fill?: string
  readonly stroke?: string
  readonly strokeWidth?: number
  readonly color?: string
  readonly fontSize?: number
  readonly borderRadius?: number
}

/** 图片元素样式: 图片按容器裁剪/完整显示。 */
export interface ImageElementStyle extends BaseElementStyle {
  readonly fit?: 'cover' | 'contain' | 'cover-top' | 'cover-bottom'
  /** 海报图片调色;渲染为 CSS filter */
  readonly filter?: 'none' | 'grayscale' | 'sepia' | 'cinematic'
  readonly borderRadius?: number
}

/** 连线连接锚点位置: 相对被连接元素的吸附位置 */
export type AnchorPosition = 'top' | 'right' | 'bottom' | 'left' | 'center' | 'auto'

/** 连线样式 */
export interface ConnectorElementStyle extends BaseElementStyle {
  readonly stroke?: string
  readonly strokeWidth?: number
  readonly strokeStyle?: 'solid' | 'dashed'
  readonly arrowStart?: boolean
  readonly arrowEnd?: boolean
}

/** 联合元素样式 */
export type ElementStyle =
  TextElementStyle | ShapeElementStyle | ImageElementStyle | ConnectorElementStyle

/** 元素通用基类字段 */
export interface BaseElement {
  readonly id: string
  readonly type: 'text' | 'shape' | 'image' | 'connector' | 'scene'
  readonly position: Point
  readonly size: Size
  readonly style: ElementStyle
  /** 所属场景 ID(场景子元素由布局引擎生成/重排) */
  readonly sceneId?: string
}

/**
 * 文本元素 (text)
 * text 字段必填
 */
export interface TextElement extends BaseElement {
  readonly type: 'text'
  readonly text: string
  readonly style: TextElementStyle
}

/**
 * 图形元素 (shape)
 * text 字段必填(图形内部标签或居中文本)
 */
export interface ShapeElement extends BaseElement {
  readonly type: 'shape'
  readonly shapeKind: ShapeKind
  readonly text: string
  readonly style: ShapeElementStyle
}

/** 场景元数据元素:不渲染,保存模板与结构化 spec,用于重排/主题切换。 */
export interface SceneElement extends BaseElement {
  readonly type: 'scene'
  /** 模板 id:product-mindmap / product-poster / comparison-table / timeline */
  readonly template: string
  /** 持久化 SceneSpec(JSON 兼容) */
  readonly spec: Readonly<Record<string, unknown>>
  /** 场景标题,供上下文/检查器展示 */
  readonly title: string
}

/** 图片元素 (image):src 为 http(s) 或 data:image URL;alt 仅供可访问性/回退。 */
export interface ImageElement extends BaseElement {
  readonly type: 'image'
  readonly src: string
  readonly alt?: string
  readonly style: ImageElementStyle
}

/**
 * 连线元素 (connector)
 *
 * 连线设计与端点重算策略说明(任务 2.4, D8):
 * ============================================================================
 * 1. 引用模式:
 *    connector 通过 fromId 与 toId 显式引用两个已存在的元素 ID, 严禁持久化绝对坐标端点。
 *    position 与 size 字段仅作为 connector 包围盒(bbox)投影, 便于视口裁剪与通用元素遍历。
 *
 * 2. 端点重算策略(待 M0 收敛会 6.1 确认):
 *    - 当 fromId 或 toId 对应的元素发生拖拽移动、缩放尺寸时, connector 自身的持久化数据不变。
 *    - 渲染层(A3)与共享几何工具(A7)在绘制前根据两端元素的实时 position、size 以及
 *      fromAnchor/toAnchor 计算出真实的起始与终点笛卡尔坐标 (x1, y1) -> (x2, y2)。
 *    - 锚点模式候选:
 *      a) 'auto'(默认): 沿两端元素中心连线与元素几何边界(矩形/圆形/菱形等)求交点作为实际端点;
 *      b) 指定四向锚点: 显式指定 'top' | 'right' | 'bottom' | 'left' 的中心点;
 *      c) 'center': 直连两元素几何中心。
 *
 * 3. 级联删除规则(Cascade Deletion):
 *    - 任何元素在被删除时, 所有以其为 fromId 或 toId 的 connector 均视为悬挂。
 *    - 数据模型层与 store 写入引擎强制要求: 删除元素时相连 connector 必须级联清除,
 *      防止出现悬挂引用使画布进入不可恢复状态。
 * ============================================================================
 */
export interface ConnectorElement extends BaseElement {
  readonly type: 'connector'
  /** 起点关联元素 ID */
  readonly fromId: string
  /** 终点关联元素 ID */
  readonly toId: string
  /** 起点连接锚点 */
  readonly fromAnchor?: AnchorPosition
  /** 终点连接锚点 */
  readonly toAnchor?: AnchorPosition
  /** 连线标签文字, 对 connector 可选 */
  readonly text?: string
  readonly style: ConnectorElementStyle
}

/** 画布元素联合类型 */
export type CanvasElement =
  TextElement | ShapeElement | ImageElement | ConnectorElement | SceneElement

/**
 * 画布文档模型 (CanvasDocument)
 * 可完整序列化为 JSON 且可反序列化还原 (spec)
 */
export interface CanvasDocument {
  /** 模型架构版本, 用于持久化兼容与迁移 */
  readonly schemaVersion: number
  /** 文档全局唯一 ID */
  readonly id: string
  /** 文档标题 */
  readonly title: string
  /** 画布中所有元素的字典(按 id 索引, 保证 O(1) 访问与不可变更新) */
  readonly elements: Readonly<Record<string, CanvasElement>>
  /** 创建时间戳(ms) */
  readonly createdAt: number
  /** 最后修改时间戳(ms) */
  readonly updatedAt: number
}

// ==================== 类型守卫 (Type Guards) ====================

export function isTextElement(element: CanvasElement): element is TextElement {
  return element.type === 'text'
}

export function isShapeElement(element: CanvasElement): element is ShapeElement {
  return element.type === 'shape'
}

export function isImageElement(element: CanvasElement): element is ImageElement {
  return element.type === 'image'
}

export function isSceneElement(element: CanvasElement): element is SceneElement {
  return element.type === 'scene'
}

export function isConnectorElement(element: CanvasElement): element is ConnectorElement {
  return element.type === 'connector'
}

// ==================== 文档工厂与序列化工具 ====================

/** 创建空白画布文档 */
export function createEmptyCanvasDocument(
  params: { id?: string; title?: string } = {},
): CanvasDocument {
  const now = Date.now()
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id: params.id ?? `doc-${now}`,
    title: params.title ?? '未命名画布',
    elements: {},
    createdAt: now,
    updatedAt: now,
  }
}

/**
 * 序列化画布文档为 JSON 字符串 (spec: round-trip 一致)
 */
export function serializeCanvasDocument(doc: CanvasDocument): string {
  return JSON.stringify(doc)
}

/** 反序列化结果 */
export type DeserializeResult =
  | { readonly ok: true; readonly document: CanvasDocument }
  | { readonly ok: false; readonly error: string; readonly fallbackDocument: CanvasDocument }

/**
 * 反序列化画布文档 (spec: schemaVersion 兼容处理与损坏数据兜底)
 * 当数据损坏或 schemaVersion 不兼容时, 返回明确错误与可用空文档, 禁止崩溃
 */
export function deserializeCanvasDocument(jsonStr: string): DeserializeResult {
  try {
    const parsed = JSON.parse(jsonStr) as Partial<CanvasDocument>
    if (!parsed || typeof parsed !== 'object') {
      return {
        ok: false,
        error: '反序列化失败: 目标不是合法的 JSON 对象',
        fallbackDocument: createEmptyCanvasDocument(),
      }
    }

    if (typeof parsed.schemaVersion !== 'number') {
      return {
        ok: false,
        error: '反序列化失败: 缺少有效的 schemaVersion 字段',
        fallbackDocument: createEmptyCanvasDocument(),
      }
    }

    // 未来版本迁移逻辑桩位: 当 schemaVersion < CURRENT_SCHEMA_VERSION 时可在此注入迁移函数
    if (parsed.schemaVersion > CURRENT_SCHEMA_VERSION) {
      return {
        ok: false,
        error: `反序列化失败: 无法识别的高版本 schemaVersion (${parsed.schemaVersion} > ${CURRENT_SCHEMA_VERSION})`,
        fallbackDocument: createEmptyCanvasDocument(),
      }
    }

    const doc: CanvasDocument = {
      schemaVersion: parsed.schemaVersion,
      id: typeof parsed.id === 'string' ? parsed.id : `doc-${Date.now()}`,
      title: typeof parsed.title === 'string' ? parsed.title : '未命名画布',
      elements: (parsed.elements && typeof parsed.elements === 'object'
        ? parsed.elements
        : {}) as Record<string, CanvasElement>,
      createdAt: typeof parsed.createdAt === 'number' ? parsed.createdAt : Date.now(),
      updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : Date.now(),
    }

    return { ok: true, document: doc }
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err)
    return {
      ok: false,
      error: `反序列化 JSON 解析异常: ${errorMsg}`,
      fallbackDocument: createEmptyCanvasDocument(),
    }
  }
}

/**
 * 查找所有引用了指定元素 ID 的 connector (用于级联删除)
 */
export function findConnectedConnectors(
  elements: Readonly<Record<string, CanvasElement>>,
  elementId: string,
): ConnectorElement[] {
  const result: ConnectorElement[] = []
  for (const elem of Object.values(elements)) {
    if (isConnectorElement(elem)) {
      if (elem.fromId === elementId || elem.toId === elementId) {
        result.push(elem)
      }
    }
  }
  return result
}
