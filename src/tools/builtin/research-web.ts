/** research_web:一次完成事实/照片/环境/风格四组联网检索,并返回分组结果与图片元数据。 */

import type {
  DryRunResult,
  ToolCall,
  ToolDefinition,
  ToolExecutionFailure,
  ToolExecutionResult,
} from '../protocol'
import type { BuiltinToolHandler, ToolExecutionContext } from '../registry'
import { searchWeb, type WebImage, type WebSource } from './web-search'
import {
  buildVisualBrief,
  type SubjectType,
  type VisualStyle,
  type VisualBrief,
} from './research-brief'

type GroupKey = 'facts' | 'photos' | 'environment' | 'direction'

export interface ResearchGroup {
  readonly answer: string
  readonly sources: readonly WebSource[]
  readonly images: readonly WebImage[]
}

export interface ResearchWebOutput {
  readonly brief: VisualBrief
  readonly groups: Readonly<Record<GroupKey, ResearchGroup>>
  readonly images: readonly WebImage[]
  readonly warnings: readonly string[]
}

export const researchWebTool: ToolDefinition = {
  name: 'research_web',
  description:
    '研究一张海报所需的全部资料:按 facts / photos / environment / direction 四组检索,' +
    '合并去重来源与正文图片,并按官方来源/照片优先排序。做赛事/产品/人物海报时优先用本工具,不要只查一条事实。只读。',
  inputSchema: {
    type: 'object',
    properties: {
      topic: { type: 'string', description: '主题,如“BLG 3:1 T1 S16 半决赛”' },
      subjectType: { type: 'string', enum: ['team', 'product', 'person', 'event'] },
      style: { type: 'string', enum: ['cinematic', 'noir', 'documentary', 'bold'] },
    },
    required: ['topic'],
    additionalProperties: false,
  },
}

function invalid(call: ToolCall, message: string): ToolExecutionFailure {
  return {
    ok: false,
    toolName: researchWebTool.name,
    callId: call.callId,
    code: 'invalid_params',
    message,
    path: '/topic',
  }
}

function rankImage(image: WebImage): number {
  return (
    (image.sourceType === 'official' ? 100 : image.sourceType === 'news' ? 40 : 0) +
    (image.width ?? 0) / 100 +
    (image.height ?? 0) / 100
  )
}

function mergeImages(groups: readonly ResearchGroup[]): WebImage[] {
  const seen = new Set<string>()
  const all: WebImage[] = []
  for (const group of groups) {
    for (const image of group.images) {
      if (seen.has(image.url)) continue
      seen.add(image.url)
      all.push(image)
    }
  }
  return all.sort((a, b) => rankImage(b) - rankImage(a)).slice(0, 8)
}

export const researchWebHandler: BuiltinToolHandler = {
  async execute(call: ToolCall, ctx: ToolExecutionContext): Promise<ToolExecutionResult> {
    void ctx
    const topic = typeof call.input.topic === 'string' ? call.input.topic.trim() : ''
    if (topic === '') return invalid(call, 'topic 必须是非空字符串')
    if (topic.length > 160) return invalid(call, 'topic 不能超过 160 字符')
    const subjectType: SubjectType =
      call.input.subjectType === 'product' ||
      call.input.subjectType === 'person' ||
      call.input.subjectType === 'event'
        ? call.input.subjectType
        : 'team'
    const style: VisualStyle =
      call.input.style === 'noir' ||
      call.input.style === 'documentary' ||
      call.input.style === 'bold'
        ? call.input.style
        : 'cinematic'
    const brief = buildVisualBrief(topic, subjectType, style)
    const groups: Record<GroupKey, ResearchGroup> = {
      facts: { answer: '', sources: [], images: [] },
      photos: { answer: '', sources: [], images: [] },
      environment: { answer: '', sources: [], images: [] },
      direction: { answer: '', sources: [], images: [] },
    }
    const warnings: string[] = []
    const entries = Object.entries(brief.queries) as [GroupKey, readonly string[]][]
    // 一次 HTTP 请求携带四组查询;服务端并行执行并返回 groups,避免客户端 4 次往返
    try {
      const result = await searchWeb(entries.map(([, queries]) => queries[0]!))
      for (const [index, [key]] of entries.entries()) {
        const group = result.groups?.[index]
        groups[key] =
          group === undefined
            ? { answer: result.answer, sources: result.sources, images: [] }
            : { answer: group.answer, sources: group.sources, images: [] }
      }
      groups.photos = { ...groups.photos, images: result.images }
    } catch (error) {
      warnings.push(error instanceof Error ? error.message : String(error))
      return {
        ok: false,
        toolName: researchWebTool.name,
        callId: call.callId,
        code: 'execution_failed',
        message: `研究检索失败:${warnings.join('; ')}`,
      }
    }
    const images = mergeImages(Object.values(groups))
    const output: ResearchWebOutput = { brief, groups, images, warnings }
    const officialCount = images.filter((image) => image.sourceType === 'official').length
    return {
      ok: true,
      toolName: researchWebTool.name,
      callId: call.callId,
      affectedIds: [],
      output,
      summary:
        `研究完成:${brief.topic}。来源 ${
          new Set(
            Object.values(groups).flatMap((group) => group.sources.map((source) => source.url)),
          ).size
        } 个,图片 ${images.length} 张(官方 ${officialCount} 张)。` +
        `artDirection=${JSON.stringify(brief.artDirection)}。` +
        '下一步:优先选择 sourceType=official 的图片传 create_scene.image.url;没有可用照片时才生成无图草稿。',
    }
  },

  async dryRun(call: ToolCall): Promise<DryRunResult> {
    const topic = typeof call.input.topic === 'string' ? call.input.topic.trim() : ''
    if (topic === '') return { kind: 'error', error: invalid(call, 'topic 必须是非空字符串') }
    return {
      kind: 'plan',
      plan: {
        toolName: researchWebTool.name,
        callId: call.callId,
        creates: [],
        updates: [],
        deletes: [],
      },
    }
  },
}
