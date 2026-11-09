/**
 * 空画布模板:只构造用户侧元素,由 App 以 origin 'user' 的事务写入。
 * 模板用于让新用户一眼看到画布能做什么,不依赖 Agent/真实模型。
 */

import { createId } from '../shared/id'
import type {
  CanvasElement,
  ConnectorElement,
  ShapeElement,
  ShapeKind,
  TextElement,
} from '../shared/element'

export type TemplateId = 'flow' | 'architecture' | 'mindmap'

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

function textElement(x: number, y: number, width: number, text: string): TextElement {
  return {
    id: `el-${createId('id')}`,
    type: 'text',
    position: { x, y },
    size: { width, height: 40 },
    text,
    style: { color: INK, fontSize: 16, textAlign: 'center' },
  }
}

function shapeElement(
  x: number,
  y: number,
  width: number,
  height: number,
  text: string,
  shapeKind: ShapeKind = 'rectangle',
): ShapeElement {
  return {
    id: `el-${createId('id')}`,
    type: 'shape',
    shapeKind,
    position: { x, y },
    size: { width, height },
    text,
    style: {
      fill: SHAPE_FILL,
      stroke: SHAPE_STROKE,
      color: INK,
      fontSize: 14,
    },
  }
}

function connectorElement(fromId: string, toId: string): ConnectorElement {
  return {
    id: `el-${createId('id')}`,
    type: 'connector',
    fromId,
    toId,
    position: { x: 0, y: 0 },
    size: { width: 0, height: 0 },
    style: { stroke: CONNECTOR_STROKE, strokeWidth: 1.5, arrowEnd: true },
  }
}

function flowTemplate(): CanvasElement[] {
  const title = textElement(350, 150, 500, '从一句话到一张流程图')
  const first = shapeElement(180, 300, 180, 84, '用户指令')
  const second = shapeElement(510, 300, 180, 84, 'Agent 推理')
  const third = shapeElement(840, 300, 180, 84, '画布更新')
  return [
    title,
    first,
    second,
    third,
    connectorElement(first.id, second.id),
    connectorElement(second.id, third.id),
  ]
}

function architectureTemplate(): CanvasElement[] {
  const title = textElement(350, 120, 500, '分层系统结构')
  const layers = [
    shapeElement(350, 210, 500, 70, '交互层 · 画布 + Agent 面板'),
    shapeElement(350, 320, 500, 70, 'Runtime · 模型与上下文'),
    shapeElement(350, 430, 500, 70, 'Tool Registry · 校验与执行'),
    shapeElement(350, 540, 500, 70, 'Canvas Store · 事务与持久化'),
  ]
  return [
    title,
    ...layers,
    connectorElement(layers[0]!.id, layers[1]!.id),
    connectorElement(layers[1]!.id, layers[2]!.id),
    connectorElement(layers[2]!.id, layers[3]!.id),
  ]
}

function mindmapTemplate(): CanvasElement[] {
  const center = shapeElement(490, 340, 220, 90, '画布 Agent', 'circle')
  const branches = [
    shapeElement(180, 170, 180, 80, '感知画布'),
    shapeElement(840, 170, 180, 80, '工具调用'),
    shapeElement(180, 500, 180, 80, '撤销与日志'),
    shapeElement(840, 500, 180, 80, '多人协同'),
  ]
  return [center, ...branches, ...branches.map((branch) => connectorElement(center.id, branch.id))]
}

/** 创建模板元素:调用方负责包成一条 origin 'user' 的事务。 */
export function createTemplateElements(template: TemplateId): CanvasElement[] {
  switch (template) {
    case 'flow':
      return flowTemplate()
    case 'architecture':
      return architectureTemplate()
    case 'mindmap':
      return mindmapTemplate()
  }
}
