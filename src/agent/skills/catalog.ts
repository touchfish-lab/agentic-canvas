/**
 * 画布垂直技能目录（Canvas Skills）：
 * 取代落地页重复建议词的假 Skills 按钮，为真实模型与离线规划器提供可组合的结构化技能引导。
 */

import { normalizeUserInput } from '../userInput'
export interface CanvasSkill {
  readonly id: string
  readonly command: string
  readonly label: string
  readonly description: string
  /** 选择技能后用户输入为空时可直接执行的默认指令 */
  readonly defaultPrompt: string
  /** 用户同时输入自然语言时附加在前的意图引导词 */
  readonly promptPrefix: string
  readonly recommendedTools: readonly string[]
  readonly placeholder: string
}

export interface MentionedElementRef {
  readonly id: string
  readonly label: string
  readonly type: string
}

/** 胶囊只提及诊断对象，指令显式说明允许使用的相邻节点和流程。 */
export const CAPSULE_REPAIR_INPUT =
  '处理标记的问题，孤立节点可就近补线，层级异常和回环重叠按所在的完整流程整理。'

export const CAPSULE_OVERLAP_INPUT =
  '仅调整提及的节点，修复重叠或连线穿卡，保留文字及原有连线关系。'

export const CANVAS_SKILLS: readonly CanvasSkill[] = [
  {
    id: 'structured-scene',
    command: 'scene',
    label: '结构化场景生成',
    description: '生成时间线、方案横评对比表或思维导图',
    defaultPrompt: '画一条智能协作画布季度产品发布时间线',
    promptPrefix: '请使用结构化场景模板生成：',
    recommendedTools: ['create_scene'],
    placeholder: '例如：季度发布时间线 / 两种架构方案参数对比表 / 核心模块思维导图…',
  },
  {
    id: 'flow-blueprint',
    command: 'flow',
    label: '流程与架构设计',
    description: '创建步骤清晰、有向连线完整的业务流程图',
    defaultPrompt: '画一个用户登录鉴权与风控校验流程图',
    promptPrefix: '请绘制结构清晰的流程图：',
    recommendedTools: ['create_elements'],
    placeholder: '例如：用户注册审批流程图 / 订单支付与发货链路…',
  },
  {
    id: 'audit-and-fix',
    command: 'audit',
    label: '画布体检并自动修复',
    description: '诊断孤立节点、重叠遮挡、环路、重名与空白图形并原位修复',
    defaultPrompt: '帮我体检画布并自动修复所有结构问题',
    promptPrefix: '请体检画布并自动修复问题：',
    recommendedTools: ['inspect_canvas', 'arrange_elements', 'connect_elements', 'update_elements'],
    placeholder: '直接回车全图体检修复，或补充限定范围…',
  },
  {
    id: 'collab-brief',
    command: 'brief',
    label: '协同改动与周报总结',
    description: '汇总本地、远端协作者与 AI 有效改动并输出阶段汇报文案',
    defaultPrompt: '总结一下当前谁改了什么，并生成一份汇报文案',
    promptPrefix: '请总结画布改动与多人归因：',
    recommendedTools: ['summarize_canvas_history'],
    placeholder: '直接回车汇总「谁改了什么」，或指定周报重点…',
  },
  {
    id: 'tidy-layout',
    command: 'layout',
    label: '局部 / 全局整齐排布',
    description: '按横向、纵向或网格矩阵自动对齐整理节点位置',
    defaultPrompt: '把当前元素按网格矩阵整理排布',
    promptPrefix: '请整理排布以下内容：',
    recommendedTools: ['arrange_elements'],
    placeholder: '例如：纵向排成一列 / 按网格整齐排布…',
  },
]

export function findCanvasSkill(id: string | null | undefined): CanvasSkill | undefined {
  if (!id) return undefined
  return CANVAS_SKILLS.find((item) => item.id === id)
}

export function filterCanvasSkills(query: string): readonly CanvasSkill[] {
  const normalized = query.trim().toLowerCase()
  if (normalized === '') return CANVAS_SKILLS
  return CANVAS_SKILLS.filter(
    (skill) =>
      skill.command.toLowerCase().includes(normalized) ||
      skill.label.toLowerCase().includes(normalized) ||
      skill.description.toLowerCase().includes(normalized),
  )
}

/**
 * 将自然语言、已挂载的画布技能与 @ 提及元素组合为清晰的用户指令文本。
 * 同时保证提及元素 ID 也会由 ContextBuilder 通过 mentionedIds 结构化注入 <canvas_context>，
 * 所以这里只写元素的可读名称、不回显 ID：这段文本会作为用户消息显示在对话里。
 * 名称直接使用调用方传入的 label（界面里已是「矩形「用户指令」」这样的形式），不再加引号，避免嵌套。
 */
export function composePromptWithContext(input: {
  readonly text: string
  readonly skill?: CanvasSkill | null
  readonly mentionedElements?: readonly MentionedElementRef[]
}): string {
  const text = normalizeUserInput(input.text)
  const mentionLabels = (input.mentionedElements ?? [])
    .map((item) => item.label.trim())
    .filter((label) => label !== '')
  const mentionHeader = mentionLabels.length > 0 ? `针对元素 ${mentionLabels.join('、')}：` : ''

  if (input.skill) {
    if (text === '') {
      return mentionHeader === ''
        ? input.skill.defaultPrompt
        : `${mentionHeader}${input.skill.defaultPrompt}`
    }
    return `${mentionHeader}${input.skill.promptPrefix}${text}`
  }

  if (text === '' && mentionHeader !== '') {
    return `${mentionHeader}请解释这些选中/提及元素的内容与结构`
  }
  return `${mentionHeader}${text}`
}
