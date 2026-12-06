/**
 * 面板模式标识(M2 任务 5.2):真实 provider 下必须让用户看到"用的是哪个模型",
 * 否则切换 key/baseURL 后界面完全一样,无法判断请求到底发给了谁。
 */

import { MOCK_DEMO_SCOPE } from '../agent/runtime/mock-planner'

export function describeMode(runtimeLabel: string, model?: string): string {
  if (runtimeLabel === 'Mock') return 'Mock 模式'
  return `${runtimeLabel} · ${modelName(model)}`
}

/**
 * 供胶囊/标签等空间紧张处使用的短标签(issue #56)。
 *
 * 与 `describeMode` 的唯一差别是 Mock 分支不带「模式」二字:
 * 落地页那一行小字和画布胶囊放不下完整句子,但语义仍须与面板一致。
 */
export function describeModeShort(runtimeLabel: string, model?: string): string {
  if (runtimeLabel === 'Mock') return 'Mock'
  return `${runtimeLabel} · ${modelName(model)}`
}

function modelName(model?: string): string {
  const trimmed = model?.trim()
  return trimmed === undefined || trimmed === '' ? '默认模型' : trimmed
}

/**
 * 离线演示（Mock）的说明文案（issue #149）：起始页与「就地微调」入口共用。
 * 支持范围与切换入口取自离线规划器导出的同一份常量，避免界面与回复各说各话。
 */
export type MockLimitationEntry = 'switch' | 'setup' | 'none'

/**
 * 起始页的离线演示说明：当前是离线演示、不连接大模型、支持范围与如何切换到真实模型。
 * entry 说明下一步怎么走：已配置真实模型时在输入框右下角切换，未配置时从「配置模型」进入设置。
 */
export function describeMockLimitation(entry: MockLimitationEntry = 'none'): string {
  const nextStep =
    entry === 'switch'
      ? '在输入框右下角的模式菜单里切换到真实模型'
      : entry === 'setup'
        ? '点击输入框右下角的「配置模型」连接大模型'
        : '先配置并切换到真实模型'
  return `当前是离线演示，不连接大模型，只支持${MOCK_DEMO_SCOPE}；想按自己的描述生成内容，${nextStep}。`
}

/** 离线演示下「就地微调」入口的提示（issue #149）：入口的悬停提示与面板里的说明 */
export const MOCK_INLINE_AI_HINT = {
  title: '在选中节点旁直接下达局部 AI 微调指令（当前为离线演示，只有固定效果）',
  note: '当前是离线演示：快捷项只有固定效果（截短文字、统一尺寸与配色），「扩展关联节点」需要真实模型。',
} as const
