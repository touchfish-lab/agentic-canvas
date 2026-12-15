/**
 * 空画布模板:只构造用户侧元素,由 App 以 origin 'user' 的事务写入。
 * 模板用于让新用户一眼看到画布能做什么,不依赖 Agent/真实模型。
 */

import type { CanvasVisualTheme } from '../canvas/renderer/theme'
import { createId } from '../shared/id'
import type {
  CanvasElement,
  ConnectorElement,
  ShapeElement,
  ShapeKind,
  TextElement,
} from '../shared/element'

export type TemplateId = 'flow' | 'architecture' | 'mindmap' | 'approval' | 'roadmap' | 'comparison'

export type TemplateCategory = 'flow' | 'architecture' | 'planning' | 'compare' | 'mindmap'

export const TEMPLATE_CATEGORY_LABEL: Record<TemplateCategory, string> = {
  flow: '流程',
  architecture: '架构',
  planning: '规划',
  compare: '对比',
  mindmap: '脑图',
}

export interface TemplateGalleryEntry {
  readonly id: TemplateId
  readonly title: string
  readonly description: string
  readonly category: TemplateCategory
}

/** 画廊展示的全部模板。内联三项仍以 TEMPLATES 为准，这里只多提供分类与新蓝图。 */
export const TEMPLATE_GALLERY: readonly TemplateGalleryEntry[] = [
  { id: 'flow', title: '流程图', description: '三步流程与连线', category: 'flow' },
  { id: 'architecture', title: '架构图', description: '分层系统结构', category: 'architecture' },
  { id: 'mindmap', title: '思维导图', description: '中心主题与分支', category: 'mindmap' },
  {
    id: 'approval',
    title: '审批流程',
    description: '申请、补充材料、财务复核到付款',
    category: 'flow',
  },
  {
    id: 'roadmap',
    title: '季度路线图',
    description: '四个季度的目标与对应交付',
    category: 'planning',
  },
  {
    id: 'comparison',
    title: '技术选型对比',
    description: '自研、开源与托管并排比较',
    category: 'compare',
  },
]

export interface CanvasTemplate {
  readonly id: TemplateId
  readonly title: string
  readonly description: string
}

export const TEMPLATES: readonly CanvasTemplate[] = [
  { id: 'flow', title: '流程图', description: '三步流程与连线' },
  { id: 'architecture', title: '架构图', description: '分层系统结构' },
  { id: 'mindmap', title: '思维导图', description: '中心主题与分支' },
]

const SHAPE_FILL = '#e8f2ef'
const SHAPE_STROKE = '#b7cfc7'
const CONNECTOR_STROKE = '#9aa6a3'
const INK = '#1d232b'

function textElement(
  x: number,
  y: number,
  width: number,
  text: string,
  themed: boolean,
): TextElement {
  return {
    id: `el-${createId('id')}`,
    type: 'text',
    position: { x, y },
    size: { width, height: 40 },
    text,
    style: themed
      ? { fontSize: 16, textAlign: 'center' }
      : { color: INK, fontSize: 16, textAlign: 'center' },
  }
}

function shapeElement(
  x: number,
  y: number,
  width: number,
  height: number,
  text: string,
  shapeKind: ShapeKind = 'rectangle',
  themed = false,
): ShapeElement {
  return {
    id: `el-${createId('id')}`,
    type: 'shape',
    shapeKind,
    position: { x, y },
    size: { width, height },
    text,
    style: themed
      ? { fontSize: 14 }
      : {
          fill: SHAPE_FILL,
          stroke: SHAPE_STROKE,
          color: INK,
          fontSize: 14,
        },
  }
}

function connectorElement(fromId: string, toId: string, themed = false): ConnectorElement {
  return {
    id: `el-${createId('id')}`,
    type: 'connector',
    fromId,
    toId,
    position: { x: 0, y: 0 },
    size: { width: 0, height: 0 },
    style: themed
      ? { strokeWidth: 1.5, arrowEnd: true }
      : { stroke: CONNECTOR_STROKE, strokeWidth: 1.5, arrowEnd: true },
  }
}

function flowTemplate(themed: boolean): CanvasElement[] {
  const title = textElement(350, 150, 500, '从一句话到一张流程图', themed)
  const first = shapeElement(180, 300, 180, 84, '用户指令', 'rectangle', themed)
  const second = shapeElement(510, 300, 180, 84, 'Agent 推理', 'rectangle', themed)
  const third = shapeElement(840, 300, 180, 84, '画布更新', 'rectangle', themed)
  return [
    title,
    first,
    second,
    third,
    connectorElement(first.id, second.id, themed),
    connectorElement(second.id, third.id, themed),
  ]
}

function architectureTemplate(themed: boolean): CanvasElement[] {
  const title = textElement(350, 120, 500, '分层系统结构', themed)
  const layers = [
    shapeElement(350, 210, 500, 70, '交互层 · 画布 + Agent 面板', 'rectangle', themed),
    shapeElement(350, 320, 500, 70, 'Runtime · 模型与上下文', 'rectangle', themed),
    shapeElement(350, 430, 500, 70, 'Tool Registry · 校验与执行', 'rectangle', themed),
    shapeElement(350, 540, 500, 70, 'Canvas Store · 事务与持久化', 'rectangle', themed),
  ]
  return [
    title,
    ...layers,
    connectorElement(layers[0]!.id, layers[1]!.id, themed),
    connectorElement(layers[1]!.id, layers[2]!.id, themed),
    connectorElement(layers[2]!.id, layers[3]!.id, themed),
  ]
}

/** 审批流：所有连线从左向右，避免一创建就被判成流向逆序。 */
function approvalTemplate(themed: boolean): CanvasElement[] {
  const title = textElement(360, 48, 480, '一笔申请要过哪些人', themed)
  const start = shapeElement(80, 300, 180, 80, '发起申请', 'rectangle', themed)
  const lead = shapeElement(340, 180, 180, 80, '部门审批', 'rectangle', themed)
  const extra = shapeElement(340, 440, 180, 80, '补充材料', 'rectangle', themed)
  const finance = shapeElement(620, 300, 180, 80, '财务复核', 'rectangle', themed)
  const pay = shapeElement(900, 300, 180, 80, '出纳付款', 'rectangle', themed)
  return [
    title,
    start,
    lead,
    extra,
    finance,
    pay,
    connectorElement(start.id, lead.id, themed),
    connectorElement(start.id, extra.id, themed),
    connectorElement(lead.id, finance.id, themed),
    connectorElement(extra.id, finance.id, themed),
    connectorElement(finance.id, pay.id, themed),
  ]
}

/** 季度路线图：季度从左到右推进，每季再向下挂一条交付。 */
function roadmapTemplate(themed: boolean): CanvasElement[] {
  const title = textElement(360, 56, 480, '今年四个季度怎么推进', themed)
  const q1 = shapeElement(80, 200, 220, 84, 'Q1 发现问题', 'rectangle', themed)
  const q2 = shapeElement(360, 200, 220, 84, 'Q2 做出原型', 'rectangle', themed)
  const q3 = shapeElement(640, 200, 220, 84, 'Q3 小范围试用', 'rectangle', themed)
  const q4 = shapeElement(920, 200, 220, 84, 'Q4 正式铺开', 'rectangle', themed)
  const d1 = shapeElement(80, 420, 220, 72, '访谈纪要', 'rectangle', themed)
  const d2 = shapeElement(360, 420, 220, 72, '可点击原型', 'rectangle', themed)
  const d3 = shapeElement(640, 420, 220, 72, '试点复盘', 'rectangle', themed)
  const d4 = shapeElement(920, 420, 220, 72, '上线清单', 'rectangle', themed)
  return [
    title,
    q1,
    q2,
    q3,
    q4,
    d1,
    d2,
    d3,
    d4,
    connectorElement(q1.id, q2.id, themed),
    connectorElement(q2.id, q3.id, themed),
    connectorElement(q3.id, q4.id, themed),
    connectorElement(q1.id, d1.id, themed),
    connectorElement(q2.id, d2.id, themed),
    connectorElement(q3.id, d3.id, themed),
    connectorElement(q4.id, d4.id, themed),
  ]
}

/** 技术选型：三列从左到右，标准从上到下，结论挂在中间列下方。 */
function comparisonTemplate(themed: boolean): CanvasElement[] {
  const title = textElement(360, 48, 480, '三种做法怎么选', themed)
  const own = shapeElement(80, 160, 240, 72, '自研', 'rectangle', themed)
  const oss = shapeElement(440, 160, 240, 72, '开源', 'rectangle', themed)
  const hosted = shapeElement(800, 160, 240, 72, '托管', 'rectangle', themed)
  const ownData = shapeElement(80, 300, 240, 64, '数据留在自己手里', 'rectangle', themed)
  const ownPace = shapeElement(80, 420, 240, 64, '节奏自己排', 'rectangle', themed)
  const ossPlugin = shapeElement(440, 300, 240, 64, '插件可以直接用', 'rectangle', themed)
  const ossOps = shapeElement(440, 420, 240, 64, '运维要自己扛', 'rectangle', themed)
  const hostReady = shapeElement(800, 300, 240, 64, '当天就能开通', 'rectangle', themed)
  const hostBill = shapeElement(800, 420, 240, 64, '按用量付费', 'rectangle', themed)
  const decision = shapeElement(440, 580, 240, 72, '先用托管把价值跑通', 'rectangle', themed)
  return [
    title,
    own,
    oss,
    hosted,
    ownData,
    ownPace,
    ossPlugin,
    ossOps,
    hostReady,
    hostBill,
    decision,
    connectorElement(own.id, oss.id, themed),
    connectorElement(oss.id, hosted.id, themed),
    connectorElement(own.id, ownData.id, themed),
    connectorElement(own.id, ownPace.id, themed),
    connectorElement(oss.id, ossPlugin.id, themed),
    connectorElement(oss.id, ossOps.id, themed),
    connectorElement(hosted.id, hostReady.id, themed),
    connectorElement(hosted.id, hostBill.id, themed),
    connectorElement(oss.id, decision.id, themed),
  ]
}

function mindmapTemplate(themed: boolean): CanvasElement[] {
  const center = shapeElement(490, 340, 220, 90, '画布 Agent', 'circle', themed)
  const branches = [
    shapeElement(180, 170, 180, 80, '感知画布', 'rectangle', themed),
    shapeElement(840, 170, 180, 80, '工具调用', 'rectangle', themed),
    shapeElement(180, 500, 180, 80, '撤销与日志', 'rectangle', themed),
    shapeElement(840, 500, 180, 80, '多人协同', 'rectangle', themed),
  ]
  return [
    center,
    ...branches,
    ...branches.map((branch) => connectorElement(center.id, branch.id, themed)),
  ]
}

/** 创建模板元素: 传入 canvasTheme 时留空显式色彩以便随主题预设实时联动。 */
export function createTemplateElements(
  template: TemplateId,
  canvasTheme?: CanvasVisualTheme,
): CanvasElement[] {
  const themed = canvasTheme !== undefined
  switch (template) {
    case 'flow':
      return flowTemplate(themed)
    case 'architecture':
      return architectureTemplate(themed)
    case 'mindmap':
      return mindmapTemplate(themed)
    case 'approval':
      return approvalTemplate(themed)
    case 'roadmap':
      return roadmapTemplate(themed)
    case 'comparison':
      return comparisonTemplate(themed)
  }
}

/**
 * 构造「含逻辑漏洞的订单状态流」示例（issue #192）：
 * - 主流程：待支付 → 已支付 → 已发货 → 已完成 / 已取消；
 * - 内置 3 类可被 analyzeCanvasHealth 检出的结构瑕疵：
 *   1) isolated-node：「售后退款审核」未与任何节点建立连线；
 *   2) overlapping-nodes：「风控复核」与「异常人工介入」存在明显面积重叠；
 *   3) empty-shape：从「已取消」连出的空白图形尚未填写说明文案。
 */
export function createFlawedOrderFlowSample(canvasTheme?: CanvasVisualTheme): CanvasElement[] {
  const themed = canvasTheme !== undefined
  const title = textElement(320, 72, 560, '电商订单状态流转图', themed)
  const pendingPay = shapeElement(110, 210, 160, 76, '待支付', 'rectangle', themed)
  const paid = shapeElement(340, 210, 160, 76, '已支付', 'rectangle', themed)
  const shipped = shapeElement(570, 210, 160, 76, '已发货', 'rectangle', themed)
  const completed = shapeElement(820, 145, 160, 76, '已完成', 'rectangle', themed)
  const cancelled = shapeElement(820, 285, 160, 76, '已取消', 'rectangle', themed)

  // 刻意内置的 3 类结构瑕疵，供体检与 AI 一键修复演示使用
  const isolatedRefund = shapeElement(120, 470, 180, 76, '售后退款审核', 'rectangle', themed)
  const overlapRisk = shapeElement(420, 455, 180, 76, '风控复核', 'rectangle', themed)
  const overlapManual = shapeElement(475, 482, 180, 76, '异常人工介入', 'rectangle', themed)
  const unnamedFollowup = shapeElement(820, 470, 160, 76, '', 'rectangle', themed)

  return [
    title,
    pendingPay,
    paid,
    shipped,
    completed,
    cancelled,
    isolatedRefund,
    overlapRisk,
    overlapManual,
    unnamedFollowup,
    connectorElement(pendingPay.id, paid.id, themed),
    connectorElement(paid.id, shipped.id, themed),
    connectorElement(shipped.id, completed.id, themed),
    connectorElement(pendingPay.id, cancelled.id, themed),
    connectorElement(paid.id, overlapRisk.id, themed),
    connectorElement(overlapRisk.id, overlapManual.id, themed),
    connectorElement(cancelled.id, unnamedFollowup.id, themed),
  ]
}
