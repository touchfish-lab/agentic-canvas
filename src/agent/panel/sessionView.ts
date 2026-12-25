/** 从 AgentSession event log 派生 AgentPanel 视图;UI 不再持有第二份快照。 */

import type { ToolExecutionResult } from '../../shared/tool-protocol'
import { stopMessage } from '../session/interruption'
import type { AgentSessionEvent } from '../session/types'
import type { ChatEntry, ExecutionRecordEntry } from './types'

export interface AgentSessionView {
  readonly entries: readonly ChatEntry[]
  readonly records: readonly ExecutionRecordEntry[]
  readonly episodes: readonly string[]
  readonly episodePrompts: Readonly<Record<string, string>>
  readonly episodeModels: Readonly<Record<string, string>>
  /** 同一条用户指令及其重试尝试关联的全部 episode 列表，供按指令整组撤回使用。 */
  readonly instructionEpisodes: Readonly<Record<string, readonly string[]>>
}

/** 单轮（episode）工具执行记录的折叠摘要数据（issue #197）。 */
export interface EpisodeExecutionSummary {
  /** 本轮工具调用总次数 (N) */
  readonly toolCount: number
  /** 本轮受影响的去重画布元素总数 (M) */
  readonly affectedCount: number
  /** 本轮受影响的去重画布元素 ID（按首次出现顺序） */
  readonly affectedIds: readonly string[]
  /** 本轮是否还有未解决的工具错误 */
  readonly hasFailure: boolean
  /** 本轮是否包含产生画布事务的成功写操作（可撤回） */
  readonly hasMutation: boolean
  /** 本轮是否仍有运行中的工具调用 */
  readonly hasRunning: boolean
  /** 本轮所有记录的累计执行耗时（ms） */
  readonly totalDurationMs: number
  /** 本轮单步最大耗时（ms，供时间轴耗时占比条归一化） */
  readonly maxStepDurationMs: number
}

export type ToolActionCategoryTone =
  'create' | 'update' | 'delete' | 'connect' | 'arrange' | 'query' | 'media'

export interface ToolActionCategoryBadge {
  readonly label: string
  readonly tone: ToolActionCategoryTone
}

export function resolveToolCategoryBadge(toolName: string): ToolActionCategoryBadge {
  switch (toolName) {
    case 'create_elements':
    case 'create_scene':
      return { label: '创建', tone: 'create' }
    case 'update_elements':
    case 'reflow_scene':
      return { label: '更新', tone: 'update' }
    case 'delete_elements':
      return { label: '删除', tone: 'delete' }
    case 'connect_elements':
      return { label: '连线', tone: 'connect' }
    case 'arrange_elements':
      return { label: '排版', tone: 'arrange' }
    case 'generate_image':
    case 'analyze_reference':
      return { label: '视觉', tone: 'media' }
    default:
      return { label: '洞察', tone: 'query' }
  }
}

/** 运行中瞬态单行状态的派生结果（issue #197）。 */
export interface LiveExecutionStatus {
  readonly query?: string
  readonly toolName: string
  /** 当前所处步骤序号（1-based） */
  readonly step: number
  readonly episode: string
  readonly turnId?: string
}

/** 参数修正会改变输入；仅匹配能完整识别的同一批目标。 */
function correctionTargets({ toolName, input }: ExecutionRecordEntry, byPosition = false) {
  if (!input) return
  let batch: unknown
  if (toolName === 'update_elements') batch = input.updates
  if (toolName === 'create_elements') batch = input.elements
  if (toolName === 'connect_elements') batch = input.connections
  if (!Array.isArray(batch) || !batch.length || input.highlightPath !== undefined) return
  const keys: string[] = []
  for (const item of batch) {
    if (!item || typeof item !== 'object') return
    const row = item as Record<string, unknown>
    let fields: unknown[]
    if (toolName === 'update_elements') {
      fields = [row.elementId]
    } else if (toolName === 'connect_elements' || row.kind === 'connector') {
      fields = ['connector', row.fromId ?? row.fromTempId, row.toId ?? row.toTempId]
      if (toolName === 'connect_elements' && row.text !== undefined) fields.push(row.text)
    } else if (byPosition) {
      const pos = row.position as Record<string, unknown> | undefined
      if (!Number.isFinite(pos?.x) || !Number.isFinite(pos?.y)) return
      fields = [row.kind, row.text, JSON.stringify([pos?.x, pos?.y])]
    } else {
      fields = [row.kind, row.text, row.tempId]
    }
    if (fields.some((field) => typeof field !== 'string' || !field.trim())) return
    keys.push(JSON.stringify(fields))
  }
  return JSON.stringify(keys.sort())
}

/** 从单轮工具记录数组计算折叠摘要（纯函数，供摘要行渲染与单测共用）。 */
export function summarizeEpisodeRecords(
  records: readonly ExecutionRecordEntry[],
): EpisodeExecutionSummary {
  const affectedSet = new Set<string>()
  const failed = new Set<string>()
  const retryKeys = (record: ExecutionRecordEntry) => {
    const prefix = [record.turnId, record.episode, record.toolName]
    const input = record.input
      ? JSON.stringify(record.input)
      : record.inputSummary.length < 120
        ? record.inputSummary
        : record.callId
    const exact = JSON.stringify([...prefix, 'input', input])
    const keys: string[] = []
    const targets = correctionTargets(record)
    if (targets) keys.push(JSON.stringify([...prefix, 'targets', targets]))
    // 缺少 tempId 的创建请求，仅在文案、类型和坐标均匹配时认定已修正。
    if (record.toolName === 'create_elements' && (!targets || record.result?.ok)) {
      const positions = correctionTargets(record, true)
      if (positions) keys.push(JSON.stringify([...prefix, 'positions', positions]))
    }
    return { exact, keys }
  }
  let hasMutation = false
  let hasRunning = false
  let totalDurationMs = 0
  let maxStepDurationMs = 0

  for (const record of records) {
    if (typeof record.durationMs === 'number' && record.durationMs > 0) {
      totalDurationMs += record.durationMs
      maxStepDurationMs = Math.max(maxStepDurationMs, record.durationMs)
    }
    if (record.status === 'running') {
      hasRunning = true
    } else if (record.status === 'failure' || (record.result !== undefined && !record.result.ok)) {
      const invalid = record.result?.ok === false && record.result.code === 'invalid_params'
      const { exact, keys } = retryKeys(record)
      failed.add(invalid ? (keys[0] ?? exact) : exact)
    } else if (record.status === 'success' && record.result?.ok === true) {
      if (failed.size) {
        const { exact, keys } = retryKeys(record)
        failed.delete(exact)
        for (const key of keys) failed.delete(key)
      }
      if (record.result.transaction !== undefined) {
        hasMutation = true
      }
      for (const id of record.result.affectedIds ?? []) {
        affectedSet.add(id)
      }
    }
  }

  const affectedIds = Array.from(affectedSet)
  return {
    toolCount: records.length,
    affectedCount: affectedIds.length,
    affectedIds,
    hasFailure: failed.size > 0,
    hasMutation,
    hasRunning,
    totalDurationMs,
    maxStepDurationMs,
  }
}

/** 错误后可能还有同轮的已提交改动回执。重试入口只对应最后一轮，不能挂在旧指令上。 */
export function latestTurnError(entries: readonly ChatEntry[]) {
  const last = entries.at(-1)
  if (last?.kind === 'error') return last
  if (!last?.turnId) return null
  for (let i = entries.length - 2; i >= 0; i--) {
    const entry = entries[i]!
    if (entry.turnId !== last.turnId) break
    if (entry.kind === 'error') return entry
  }
  return null
}

/** 推导当前活跃轮次的 turnId：优先取最新消息的 turnId，缺省回退到运行中记录的 turnId。 */
export function deriveActiveTurnId(
  entries: readonly ChatEntry[],
  records: readonly ExecutionRecordEntry[],
  busy: boolean,
): string | undefined {
  if (!busy) return undefined
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const turnId = entries[i]?.turnId
    if (turnId !== undefined) return turnId
  }
  for (let i = records.length - 1; i >= 0; i -= 1) {
    const record = records[i]
    if (record?.status === 'running' && record.turnId !== undefined) return record.turnId
  }
  return undefined
}

/** 搜索词可能含引号或反斜线，不能从截到一半的 JSON 用正则截取。 */
function searchQuery(record: ExecutionRecordEntry): string | undefined {
  if (record.toolName !== 'web_search' && record.toolName !== 'research_web') return
  let input = record.input
  if (!input) {
    try {
      const parsed: unknown = JSON.parse(record.inputSummary)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return
      input = parsed as Record<string, unknown>
    } catch {
      return
    }
  }
  const queries = Array.isArray(input.queries) ? input.queries : []
  const query = [...queries, input.query, input.keyword, input.topic].find(
    (item): item is string => typeof item === 'string' && item.trim() !== '',
  )
  if (query) return Array.from(query.trim().replace(/\s+/gu, ' ')).slice(0, 48).join('')
}

/**
 * 推导运行中单行瞬态状态（issue #197）。
 *
 * 规则：
 * 1. 优先取最后一条 `status === 'running'` 的记录；
 * 2. 若 `busy === true` 且处于步骤切换间隙（刚完成第 k 步、第 k+1 步尚未发起），
 *    仅在存在属于当前 `activeTurnId` 的记录时沿用其最后一条，避免单行状态在步骤间闪烁消失，
 *    同时不会错误复用上一已完成轮次的记录；
 * 3. 非运行态返回 `null`。
 */
export function deriveLiveExecutionStatus(
  records: readonly ExecutionRecordEntry[],
  options?: { readonly busy?: boolean; readonly activeTurnId?: string },
): LiveExecutionStatus | null {
  let target: ExecutionRecordEntry | undefined
  for (let i = records.length - 1; i >= 0; i -= 1) {
    const record = records[i]
    if (record?.status === 'running') {
      target = record
      break
    }
  }

  if (target === undefined && options?.busy === true) {
    const activeTurnId = options.activeTurnId
    if (activeTurnId !== undefined) {
      for (let i = records.length - 1; i >= 0; i -= 1) {
        const record = records[i]
        // 间隙回退仅沿用当前活跃轮次中未失败的记录，避免把刚失败的步骤误报成「正在调用」
        if (record?.turnId === activeTurnId && record.status !== 'failure') {
          target = record
          break
        }
      }
    }
  }

  if (target === undefined) return null

  // 优先使用 Harness 写入的 step；缺省按同 episode 内出现顺序兜底
  let step = target.step
  if (step === undefined || step < 1) {
    let count = 0
    for (const record of records) {
      if (record.episode === target.episode) count += 1
      if (record.callId === target.callId) break
    }
    step = Math.max(1, count)
  }

  const query = searchQuery(target)
  return {
    ...(query === undefined ? {} : { query }),
    toolName: target.toolName,
    step,
    episode: target.episode,
    ...(target.turnId === undefined ? {} : { turnId: target.turnId }),
  }
}

export interface LiveExecutionFailureSummary {
  readonly toolName: string
  readonly code: string
  readonly message: string
  readonly path?: string
}

/** 只展示当前调用的错误；参数诊断保留在展开后的执行记录中。 */
export function findLatestLiveFailure(
  records: readonly ExecutionRecordEntry[],
  filter: { readonly turnId?: string; readonly episode?: string },
): LiveExecutionFailureSummary | null {
  for (let i = records.length - 1; i >= 0; i -= 1) {
    const record = records[i]
    if (record === undefined) continue
    if (filter.turnId !== undefined && record.turnId !== filter.turnId) continue
    if (filter.episode !== undefined && record.episode !== filter.episode) continue
    if (record.status === 'failure' && record.result !== undefined && !record.result.ok) {
      if (record.result.code === 'invalid_params') return null
      return {
        toolName: record.toolName,
        code: record.result.code,
        message: record.result.message,
        ...(record.result.path === undefined ? {} : { path: record.result.path }),
      }
    }
    return null
  }
  return null
}

const TOOL_DISPLAY_NAMES: Readonly<Record<string, string>> = {
  web_search: '联网搜索',
  research_web: '资料检索',
  research_brief: '生成调研简报',
  create_elements: '添加元素',
  update_elements: '修改元素',
  delete_elements: '删除元素',
  connect_elements: '连接元素',
  arrange_elements: '整理排版',
  get_canvas_state: '读取画布',
  inspect_canvas: '检查画布',
  search_elements: '查找元素',
  create_scene: '生成结构图',
  reflow_scene: '重排结构',
  generate_image: '生成图片',
  environment_image: '生成场景背景图',
  analyze_reference: '解析参考图',
  summarize_history: '整理对话摘要',
}

export function formatToolDisplayName(toolName: string): string {
  return TOOL_DISPLAY_NAMES[toolName] ?? toolName
}

/** 格式化运行中瞬态单行文案：「正在调用 {toolName}…（第 k 步）」。 */
export function formatLiveExecutionStatus(status: LiveExecutionStatus): string {
  if (status.query) return `正在联网搜索：${status.query}…`
  return `正在调用 ${formatToolDisplayName(status.toolName)}…（第 ${status.step} 步）`
}

/** 把仍是 running 的记录收尾:刷新后 sessionView 与实时流共用同一收尾语义。 */
export function closeRunningRecords(
  records: readonly ExecutionRecordEntry[],
  message: string,
): ExecutionRecordEntry[] {
  return records.map((record) => {
    if (record.status !== 'running') return record
    const result: ToolExecutionResult = {
      ok: false,
      toolName: record.toolName,
      callId: record.callId,
      code: 'execution_failed',
      message,
    }
    return { ...record, status: 'failure' as const, result }
  })
}

export function deriveSessionView(events: readonly AgentSessionEvent[]): AgentSessionView {
  const entries: ChatEntry[] = []
  const records: ExecutionRecordEntry[] = []
  const episodes: string[] = []
  const episodePrompts: Record<string, string> = {}
  const episodeModels: Record<string, string> = {}
  const promptByTurn = new Map<string, string>()
  const modelByTurn = new Map<string, string>()
  const episodeByTurn = new Map<string, string>()
  const instructionGroups: string[][] = []
  let activeInstructionGroup: string[] | undefined
  let lastInstructionPrompt: string | undefined
  // 恢复时可能为多个历史轮次补写终态。重试只属于最近一次真实尝试。
  const latestAttempt = [...events]
    .reverse()
    .find((event) => event.kind !== 'turn' && event.kind !== 'canvas')

  const registerEpisode = (turnId: string, episode: string): void => {
    if (!episodes.includes(episode)) episodes.push(episode)
    episodeByTurn.set(turnId, episode)
    if (activeInstructionGroup === undefined) {
      activeInstructionGroup = []
      instructionGroups.push(activeInstructionGroup)
    }
    if (!activeInstructionGroup.includes(episode)) {
      activeInstructionGroup.push(episode)
    }
    // 重试轮次不重复记录 user 事件，继承所属原始指令的提示词，保证刷新后审计与标题连续。
    const prompt = promptByTurn.get(turnId) ?? lastInstructionPrompt
    if (prompt !== undefined && prompt !== '' && episodePrompts[episode] === undefined) {
      episodePrompts[episode] = prompt
    }
    const model = modelByTurn.get(turnId)
    if (model !== undefined && episodeModels[episode] === undefined) {
      episodeModels[episode] = model
    }
  }

  for (const event of events) {
    switch (event.kind) {
      case 'user':
        promptByTurn.set(event.turnId, event.text)
        if (event.isSteer !== true) {
          lastInstructionPrompt = event.text
          activeInstructionGroup = []
          instructionGroups.push(activeInstructionGroup)
        }
        entries.push({
          kind: 'user',
          id: event.id,
          turnId: event.turnId,
          text: event.text,
          ...(event.images === undefined ? {} : { images: event.images }),
        })
        break
      case 'thinking':
        entries.push({
          kind: 'agent-thinking',
          id: event.id,
          turnId: event.turnId,
          text: event.text,
          done: true,
          ...(event.durationMs === undefined ? {} : { durationMs: event.durationMs }),
        })
        break
      case 'assistant':
        entries.push({
          kind: 'agent-text',
          id: event.id,
          turnId: event.turnId,
          text: event.text,
          done: true,
        })
        break
      case 'error':
        entries.push({
          kind: 'error',
          id: event.id,
          turnId: event.turnId,
          message: event.message,
          retryable: event.retryable,
          appliedTransactions: event.appliedTransactions,
        })
        break
      case 'episode':
        registerEpisode(event.turnId, event.episode)
        break
      case 'tool-call':
        registerEpisode(event.turnId, event.episode)
        records.push({
          callId: event.call.callId,
          toolName: event.call.toolName,
          episode: event.episode,
          turnId: event.turnId,
          inputSummary: JSON.stringify(event.call.input).slice(0, 120),
          status: 'running',
          ...(event.step === undefined ? {} : { step: event.step }),
        })
        break
      case 'tool-result': {
        // 服务商可在重试时复用 callId，原轮失败或中断记录必须保留。
        const index = records.findIndex(
          (record) =>
            record.status === 'running' &&
            record.turnId === event.turnId &&
            record.callId === event.call.callId,
        )
        if (index >= 0) {
          records[index] = {
            ...records[index]!,
            toolName: event.call.toolName,
            inputSummary: JSON.stringify(event.call.input).slice(0, 120),
            input: event.call.input,
            status: event.result.ok ? 'success' : 'failure',
            result: event.result,
            ...(event.step === undefined ? {} : { step: event.step }),
            ...(event.durationMs === undefined ? {} : { durationMs: event.durationMs }),
          }
        }
        break
      }
      case 'request': {
        modelByTurn.set(event.turnId, event.model)
        const ep = episodeByTurn.get(event.turnId)
        if (ep !== undefined) {
          episodeModels[ep] = event.model
        }
        break
      }
      case 'canvas':
      case 'compaction':
      case 'compaction-start':
      case 'compaction-end':
      case 'selection':
      case 'context':
        // context/compaction 不直接生成 UI 条目;保留用于 replay/compaction
        break
      case 'turn': {
        // 页面刷新可能早于 recorder 的卸载回调。旧日志也可能只有 interrupted 终态。
        if (
          event.status === 'interrupted' &&
          event.turnId === latestAttempt?.turnId &&
          event.turnId !== 'legacy' &&
          !entries.some((entry) => entry.turnId === event.turnId && entry.kind === 'error')
        ) {
          entries.push({
            kind: 'error',
            id: event.id,
            turnId: event.turnId,
            message: stopMessage(events, event.turnId, '上次生成已中断'),
            retryable: true,
          })
        }
        // 没有 tool-result 的调用必须在这里收尾,否则刷新后永远显示「运行中」
        const message =
          event.status === 'aborted'
            ? '本轮已取消,该工具调用没有产生结果'
            : event.status === 'interrupted'
              ? '上次会话在工具返回结果前中断,未产生结果'
              : '本轮在工具返回结果前结束'
        for (let index = 0; index < records.length; index += 1) {
          const record = records[index]!
          if (record.status !== 'running') continue
          if (record.turnId !== event.turnId) continue
          records[index] = closeRunningRecords([record], message)[0]!
        }
        break
      }
    }
  }

  // 刷新/崩溃可能留下没有 turn 收尾的 tool-call;恢复时统一标成中断,
  // 否则 UI 会永远显示「执行中」,下一轮用户也无法判断状态。
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index]!
    if (record.status !== 'running') continue
    records[index] = closeRunningRecords([record], '上次会话在工具返回结果前中断,未产生结果')[0]!
  }

  const instructionEpisodes: Record<string, readonly string[]> = {}
  for (const group of instructionGroups) {
    if (group.length === 0) continue
    const frozenGroup = [...group]
    for (const ep of frozenGroup) {
      instructionEpisodes[ep] = frozenGroup
    }
  }

  return { entries, records, episodes, episodePrompts, episodeModels, instructionEpisodes }
}

export { visibleReply } from '../session/visibleReply'
