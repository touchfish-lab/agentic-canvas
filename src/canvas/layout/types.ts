/** 结构化场景描述:模型只负责内容,不负责坐标。 */

export type SceneTemplate =
  | 'mindmap'
  | 'product-mindmap'
  | 'product-poster'
  | 'comparison-table'
  | 'timeline'
  | 'gantt'
  | 'sequence'
  | 'editorial-poster'

export type MindmapLayoutMode = 'balanced' | 'right' | 'fishbone' | 'tree'

export interface MindmapNode {
  readonly label: string
  readonly detail?: string
  readonly children?: readonly MindmapNode[]
  readonly highlight?: boolean
}

export interface MindmapSpec {
  readonly template: 'mindmap'
  readonly title: string
  readonly subtitle?: string
  /** 中心主题节点文案 */
  readonly root: string
  /** 布局方向：balanced（默认）、right、tree（组织树）、fishbone（鱼骨图） */
  readonly layout?: MindmapLayoutMode
  readonly branches: readonly MindmapNode[]
}

export interface SceneBranch {
  readonly label: string
  readonly detail?: string
}

export interface SceneSpecItem {
  readonly label: string
  readonly value: string
}

export interface ProductImageSpec {
  readonly url: string
  readonly alt?: string
}

export interface ProductMindmapSpec {
  readonly template: 'product-mindmap'
  readonly title: string
  readonly subtitle?: string
  readonly intro?: string
  /** 结构树根节点,如「羽毛球拍」 */
  readonly root: string
  readonly branches: readonly SceneBranch[]
  readonly specs: readonly SceneSpecItem[]
  readonly suitableFor?: string
  readonly conclusion?: string
}

export interface ProductPosterSpec {
  readonly template: 'product-poster'
  readonly title: string
  readonly subtitle?: string
  readonly intro?: string
  readonly root?: string
  readonly price?: string
  readonly image?: ProductImageSpec
  readonly branches: readonly SceneBranch[]
  readonly specs: readonly SceneSpecItem[]
  readonly suitableFor?: string
  readonly conclusion?: string
}

export interface ComparisonTableSpec {
  readonly template: 'comparison-table'
  readonly title: string
  readonly subtitle?: string
  readonly columns: readonly string[]
  readonly rows: readonly (readonly string[])[]
  readonly note?: string
}

export interface TimelineEvent {
  readonly phase?: string
  readonly year: string
  readonly title?: string
  readonly detail: string
}

export interface SequenceMessage {
  readonly from: string
  readonly to: string
  readonly text: string
  readonly reply?: boolean
}

export interface SequenceSpec {
  readonly template: 'sequence'
  readonly title: string
  readonly participants: readonly string[]
  readonly messages: readonly SequenceMessage[]
}

export interface TimelineSpec {
  readonly template: 'timeline'
  readonly title: string
  /** 可选背景图;浅色遮罩保证时间线可读 */
  readonly image?: { readonly url: string; readonly alt?: string }
  readonly subtitle?: string
  readonly badge?: string
  readonly timelineLabel?: string
  readonly intro?: string
  readonly events: readonly TimelineEvent[]
  readonly highlights?: readonly string[]
  readonly specs?: readonly SceneSpecItem[]
  readonly suitableFor?: string
  readonly conclusion?: string
  readonly note?: string
}

export interface GanttTask {
  readonly label: string
  readonly start: number
  readonly end: number
  readonly milestone?: boolean
}

export interface GanttLane {
  readonly label: string
  readonly tasks: readonly GanttTask[]
}

export interface GanttSpec {
  readonly template: 'gantt'
  readonly title: string
  readonly subtitle?: string
  readonly weeks: number
  readonly lanes: readonly GanttLane[]
}

export type EditorialTypography =
  'display' | 'serif' | 'condensed' | 'sports' | 'cinematic' | 'tech'
export type EditorialImageTreatment = 'none' | 'noir' | 'sepia' | 'cinematic'
export type EditorialComposition = 'left' | 'center' | 'right' | 'split' | 'bottom'
export type EditorialTitleFill = 'solid' | 'gold' | 'silver'

export interface EditorialArtDirection {
  readonly accent?: string
  readonly background?: string
  readonly text?: string
  readonly muted?: string
  readonly overlay?: string
  readonly typography?: EditorialTypography
  readonly imageTreatment?: EditorialImageTreatment
  readonly composition?: EditorialComposition
  readonly titleFill?: EditorialTitleFill
}

export interface EditorialPosterSpec {
  readonly template: 'editorial-poster'
  readonly title: string
  /** 视觉研究方向:颜色/字体/图片处理;由 research_brief 或模型给出 */
  readonly artDirection?: EditorialArtDirection
  readonly kicker?: string
  readonly subtitle?: string
  readonly intro?: string
  readonly badge?: string
  readonly image?: ProductImageSpec
  readonly highlights?: readonly string[]
  readonly stats?: readonly SceneSpecItem[]
  readonly footer?: string
}

export type SceneSpec =
  | MindmapSpec
  | ProductMindmapSpec
  | ProductPosterSpec
  | ComparisonTableSpec
  | TimelineSpec
  | GanttSpec
  | SequenceSpec
  | EditorialPosterSpec

export interface SceneLayout {
  readonly elements: readonly import('../../shared/element').CanvasElement[]
  readonly width: number
  readonly height: number
}
