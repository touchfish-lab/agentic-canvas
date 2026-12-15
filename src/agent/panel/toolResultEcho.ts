/**
 * Agent 回复与工具结果原文去重（issue #163）。
 *
 * 一次工具调用的结果先出现在「执行记录」卡片里，Agent 的回复又常把同一段结果原文
 * 原样再写一遍（Mock 的周报 / 归因类回复尤甚）。本模块只做纯文本判定，供消息流
 * 渲染时决定回复该显示什么，不改动会话数据，也不改动 Mock 的回复内容：
 * - toolResultText：一条执行记录的「完整结果原文」，即卡片里折叠在「查看结果」后的文本；
 * - collectToolResultTexts：按 turn 归集可参与比对的工具结果原文；
 * - replyDisplayTexts：算出每条 Agent 回复应当显示的文本；
 * - stripToolResultEcho：剔除回复里与工具结果原文重复的部分，空串表示整条回复都是重复。
 */

import type { ChatEntry, ExecutionRecordEntry } from './types'

/**
 * 「包含」判定要求结果原文达到的最小长度（按 Unicode 码点计）。
 * 过短的原文（如「完成」）更容易只是自然语言里的巧合，只在回复与它完全相同时才视为重复。
 */
export const MIN_ECHO_CODE_POINTS = 6

/** 可以与独立成段的回显片段相邻的字符：空白、标点与符号 */
const SEGMENT_SEPARATOR = /[\s\p{P}\p{S}]/u

/** 句读标点：一句话不会以它们开头，回显片段被剔除后接缝处的这类字符一并清理 */
const CLAUSE_PUNCTUATION = '。，、；：！？…—–.,;:!?'

/** 回显片段位于回复末尾时，其前方不应再残留的「引出下文」类标点 */
const TRAILING_CONNECTORS = new RegExp(`[\\s:：,，;；、…]+$`, 'u')

/** 回显片段之后的接缝：先出现的空白与句读标点 */
const LEADING_SEAM = new RegExp(`^[\\s${CLAUSE_PUNCTUATION}]+`, 'u')

/** 片段是否处在文本开头 / 结尾，或紧邻空白、标点、符号 */
function isEdgeOrSeparator(char: string): boolean {
  return char === '' || SEGMENT_SEPARATOR.test(char)
}

/** 一条执行记录的完整结果原文：仅成功结果有，即卡片里折叠展示的那段文本 */
export function toolResultText(record: ExecutionRecordEntry): string | undefined {
  if (record.status !== 'success' || record.result?.ok !== true) return undefined
  const text = record.result.summary?.trim()
  return text === undefined || text === '' ? undefined : text
}

/**
 * 按 turn 归集工具结果原文。
 * 回复只与本轮的工具结果比对：别的轮次里恰好出现同一段文字时，那是 Agent 在正常作答，不该被去掉。
 */
export function collectToolResultTexts(
  records: readonly ExecutionRecordEntry[],
): ReadonlyMap<string, readonly string[]> {
  const byTurn = new Map<string, string[]>()
  for (const record of records) {
    if (record.turnId === undefined) continue
    const text = toolResultText(record)
    if (text === undefined) continue
    const list = byTurn.get(record.turnId)
    if (list === undefined) byTurn.set(record.turnId, [text])
    else if (!list.includes(text)) list.push(text)
  }
  return byTurn
}

/** 流式片段的结尾是否正好停在某个结果原文的开头处：这段回显还没写完 */
function endsWithPartialEcho(text: string, needle: string): boolean {
  // 逐个取 needle 的真前缀（由长到短），要求它独立成段地出现在片段结尾
  for (let length = needle.length - 1; length >= 1; length -= 1) {
    const prefix = needle.slice(0, length)
    if (!text.endsWith(prefix)) continue
    if (isEdgeOrSeparator(text.charAt(text.length - length - 1))) return true
  }
  return false
}

/** 去掉回显片段后拼接两侧的保留内容，并清理接缝处多出来的标点与空白 */
function joinKept(parts: readonly string[]): string {
  let out = parts[0] ?? ''
  for (const part of parts.slice(1)) {
    const left = out.trimEnd()
    // 被剔除片段两侧原有的空白：用来判断两段内容原本是否隔着换行或空格
    const seam = out.slice(left.length) + part.slice(0, part.length - part.trimStart().length)
    const right = part.replace(LEADING_SEAM, '')
    if (right === '') {
      // 回显片段在回复末尾：其前方不再残留「引出下文」的冒号、逗号
      out = left.replace(TRAILING_CONNECTORS, '')
      continue
    }
    if (left === '') {
      out = right
    } else if (CLAUSE_PUNCTUATION.includes(left.charAt(left.length - 1))) {
      // 左侧以句读标点收尾：直接衔接，原本隔着换行的两段仍保持分段
      out = left + (/\n/u.test(seam) ? '\n\n' : '') + right
    } else {
      // 左侧是普通文字（原本以空白相隔）：以单个空格衔接
      out = left + (/\s/u.test(seam) ? ' ' : '') + right
    }
  }
  return out
}

/**
 * 剔除 text 里所有「独立成段」的 needle（两侧是首尾、空白、标点或符号）。
 * 紧贴普通文字的出现不算回显，原样保留。没有可剔除的片段时返回 null。
 */
function removeStandaloneSegments(text: string, needle: string): string | null {
  const kept: string[] = []
  let cursor = 0
  let removed = false
  for (let index = text.indexOf(needle); index >= 0; index = text.indexOf(needle, cursor)) {
    const end = index + needle.length
    const before = index === 0 ? '' : text.charAt(index - 1)
    const after = end === text.length ? '' : text.charAt(end)
    if (isEdgeOrSeparator(before) && isEdgeOrSeparator(after)) {
      kept.push(text.slice(cursor, index))
      cursor = end
      removed = true
    } else {
      cursor = index + 1
    }
  }
  if (!removed) return null
  kept.push(text.slice(cursor))
  return joinKept(kept)
}

/**
 * 返回 Agent 回复应当显示的文本。
 * - 与某条工具结果原文完全相同：返回空串，卡片里已有同一段文本，回复不再渲染；
 * - 包含某条工具结果原文：只剔除独立成段的回显片段，返回其余内容；
 * - 与工具结果无关：原样返回。
 *
 * streaming 为 true 表示这条回复还在流式输出：结尾正好停在某个结果原文开头处的片段
 * 先不显示（它可能正在回显），等它与原文分道扬镳或定型后再按上面的规则处理。
 */
export function stripToolResultEcho(
  text: string,
  resultTexts: readonly string[],
  streaming = false,
): string {
  const trimmed = text.trim()
  // 空回复，或本轮没有可比对的结果原文：原样显示
  if (trimmed === '' || resultTexts.length === 0) return text
  if (resultTexts.includes(trimmed)) return ''

  let result: string | null = text
  // 先比对更长的原文，避免一段结果原文里恰好包含另一段时只剔除了一部分
  for (const needle of [...resultTexts].sort((left, right) => right.length - left.length)) {
    if (Array.from(needle).length < MIN_ECHO_CODE_POINTS) continue
    const stripped = removeStandaloneSegments(result, needle)
    if (stripped !== null) result = stripped
  }
  if (result !== text) return result.trim().replace(/\n{3,}/gu, '\n\n')

  if (streaming && resultTexts.some((needle) => endsWithPartialEcho(trimmed, needle))) return ''
  return text
}

// 按不可变条目弱引用缓存，工具结果变化时仅重算对应轮次。
const completed = new WeakMap<ChatEntry, { results: readonly string[]; display: string }>()

/**
 * 算出消息流里每条 Agent 回复应当显示的文本（条目 id → 文本，空串表示不渲染）。
 * 右侧协作舱与全屏对话视图共用同一份 entries / records，因此两处结果一致。
 */
export function replyDisplayTexts(
  entries: readonly ChatEntry[],
  records: readonly ExecutionRecordEntry[],
): ReadonlyMap<string, string> {
  const byTurn = collectToolResultTexts(records)
  const display = new Map<string, string>()
  for (const entry of entries) {
    if (entry.kind !== 'agent-text') continue
    const resultTexts = entry.turnId === undefined ? [] : (byTurn.get(entry.turnId) ?? [])
    const cached = entry.done ? completed.get(entry) : undefined
    if (
      cached &&
      cached.results.length === resultTexts.length &&
      resultTexts.every((text, i) => text === cached.results[i])
    ) {
      display.set(entry.id, cached.display)
      continue
    }
    const text = stripToolResultEcho(entry.text, resultTexts, !entry.done)
    if (entry.done) completed.set(entry, { results: resultTexts, display: text })
    display.set(entry.id, text)
  }
  return display
}
