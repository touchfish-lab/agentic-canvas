/** research_brief:把“做一张有感觉的海报”拆成内容/照片/环境/风格四类研究与视觉方向。 */

import type {
  DryRunResult,
  ToolCall,
  ToolDefinition,
  ToolExecutionFailure,
  ToolExecutionResult,
} from '../protocol'
import type { BuiltinToolHandler, ToolExecutionContext } from '../registry'
import type { EditorialArtDirection } from '../../canvas/layout/types'

export type SubjectType = 'team' | 'product' | 'person' | 'event'
export type VisualStyle = 'cinematic' | 'noir' | 'documentary' | 'bold'

export interface VisualBrief {
  readonly topic: string
  readonly subjectType: SubjectType
  readonly style: VisualStyle
  readonly narrativeSeed: string
  readonly mood: readonly string[]
  readonly artDirection: EditorialArtDirection
  readonly imageNeeds: readonly string[]
  readonly queries: {
    readonly facts: readonly string[]
    readonly photos: readonly string[]
    readonly environment: readonly string[]
    readonly direction: readonly string[]
  }
}

const STYLE_PRESETS: Record<
  VisualStyle,
  EditorialArtDirection & { mood: readonly string[]; query: string }
> = {
  cinematic: {
    accent: '#d4af37',
    background: '#050b16',
    text: '#ffffff',
    muted: '#9ca3af',
    overlay: 'rgba(3, 8, 18, 0.50)',
    typography: 'cinematic',
    imageTreatment: 'cinematic',
    composition: 'center',
    titleFill: 'gold',
    mood: ['dark', 'cinematic', 'gold', 'triumphant'],
    query: 'dark cinematic esports team poster gold typography',
  },
  noir: {
    accent: '#d4af37',
    background: '#080808',
    text: '#f8fafc',
    muted: '#a1a1aa',
    overlay: 'rgba(0, 0, 0, 0.52)',
    typography: 'condensed',
    imageTreatment: 'noir',
    mood: ['noir', 'high-contrast', 'gritty', 'legacy'],
    query: 'black and white noir team poster high contrast grain',
  },
  documentary: {
    accent: '#38bdf8',
    background: '#0f172a',
    text: '#ffffff',
    muted: '#94a3b8',
    overlay: 'rgba(2, 6, 23, 0.34)',
    typography: 'display',
    imageTreatment: 'none',
    composition: 'left',
    titleFill: 'solid',
    mood: ['real', 'documentary', 'stadium', 'emotional'],
    query: 'documentary sports photography poster layout stadium crowd',
  },
  bold: {
    accent: '#2dd4bf',
    background: '#071426',
    text: '#ffffff',
    muted: '#cbd5e1',
    overlay: 'rgba(2, 8, 23, 0.38)',
    typography: 'sports',
    imageTreatment: 'sepia',
    composition: 'center',
    titleFill: 'solid',
    mood: ['bold', 'graphic', 'editorial', 'energetic'],
    query: 'bold editorial sports poster typography color blocking',
  },
}

export const researchBriefTool: ToolDefinition = {
  name: 'research_brief',
  description:
    '把海报/视觉内容拆成四类研究与视觉方向:事实、官方照片、环境背景、风格参考。' +
    '返回 queries 与 artDirection;先按 queries 调 web_search,再用 artDirection 调 create_scene。只读。',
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
    toolName: researchBriefTool.name,
    callId: call.callId,
    code: 'invalid_params',
    message,
    path: '/topic',
  }
}

export function buildVisualBrief(
  topic: string,
  subjectType: SubjectType,
  style: VisualStyle,
): VisualBrief {
  const preset = STYLE_PRESETS[style]
  const { mood, query, ...artDirection } = preset
  const photoSubject =
    subjectType === 'product'
      ? `${topic} 官方产品图 白底 高清`
      : subjectType === 'person'
        ? `${topic} 官方照片 特写 现场`
        : `${topic} 官方赛后返图 合照 现场`
  return {
    topic,
    subjectType,
    style,
    narrativeSeed: `${topic}:从事实与关键数字出发,把“为什么重要”放到标题/副标题,把环境与情绪放进照片和配色。`,
    mood,
    artDirection,
    imageNeeds:
      subjectType === 'product'
        ? ['产品主图', '细节图', '使用场景']
        : ['官方合照/主图', '人物特写', '场馆/舞台/观众'],
    queries: {
      facts: [topic, `${topic} 背景 数据 关键数字`],
      photos: [photoSubject, `${topic} 高清 现场 照片`],
      environment: [`${topic} 场馆 舞台 观众 氛围`, `${topic} 夺冠 庆祝 背景`],
      direction: [query, 'editorial poster composition typography reference'],
    },
  }
}

export const researchBriefHandler: BuiltinToolHandler = {
  async execute(call: ToolCall, ctx: ToolExecutionContext): Promise<ToolExecutionResult> {
    void ctx
    const topic = typeof call.input.topic === 'string' ? call.input.topic.trim() : ''
    if (topic === '') return invalid(call, 'topic 必须是非空字符串')
    if (topic.length > 160) return invalid(call, 'topic 不能超过 160 字符')
    const subjectType =
      call.input.subjectType === 'product' ||
      call.input.subjectType === 'person' ||
      call.input.subjectType === 'event'
        ? call.input.subjectType
        : 'team'
    const style =
      call.input.style === 'noir' ||
      call.input.style === 'documentary' ||
      call.input.style === 'bold'
        ? call.input.style
        : 'cinematic'
    const brief = buildVisualBrief(topic, subjectType, style)
    return {
      ok: true,
      toolName: researchBriefTool.name,
      callId: call.callId,
      affectedIds: [],
      output: brief,
      summary:
        `研究简报已生成:${brief.mood.join(' / ')}。` +
        `下一步优先用 research_web 自动完成四组检索(或按 queries 调 web_search);` +
        `拿到 images 后,用 create_scene(template=editorial-poster, artDirection=${JSON.stringify(brief.artDirection)})。` +
        '没有照片就不要生成照片海报。',
    }
  },

  async dryRun(call: ToolCall): Promise<DryRunResult> {
    const topic = typeof call.input.topic === 'string' ? call.input.topic.trim() : ''
    if (topic === '') return { kind: 'error', error: invalid(call, 'topic 必须是非空字符串') }
    return {
      kind: 'plan',
      plan: {
        toolName: researchBriefTool.name,
        callId: call.callId,
        creates: [],
        updates: [],
        deletes: [],
      },
    }
  },
}
