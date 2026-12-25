import { instructionWithoutReference } from '../referenceAttachment'

export interface MentionCandidate {
  readonly id: string
  readonly label?: string
}

const LOCAL_SCOPE_PATTERN =
  /(?<!不)(?:只|仅)(?:需要?|要|想|能|允许|限于?|可以)?\s*(?:改|动|针对|对|给|在|调整|修改|更改|更新|替换|重命名|补|增|新建|新增|添加|扩展|展开|处理|编辑|操作|优化|将|把|为|删除|移动|涉及|影响|限于?|这|提及|@)|就改这|局部(?:修改|编辑)|\bonly\s+(?:edit|change|modify|update|touch|expand)\b/iu

/** 仅匹配「不碰其余/其他/全图」这类限定补集的保护语句，不把「不要动 @主标题」误判为只改 @主标题。 */
const COMPLEMENT_PROTECT_PATTERN =
  /(?:其他|其它|其余|别的|无关).{0,12}(?:不(?:动|改|变|要|能)|别|保持原|原样|保留)|(?:绝)?(?:不(?:要|能|可|许|得)?|别|禁止|勿|切勿)(?:再|去)?(?:动|碰|改|影响|触碰|移动|调整|修改|变更|挪)[^，,。；;\n]*(?:其他|其它|其余|别的|无关|全图|整张图|整个画布|其余区域|左侧|右侧)/u

const WHOLE_CANVAS_PATTERN =
  /(?:整理|改动?|修改|更新|对齐|排版|重排|调整|优化|布局|重构|美化|清理|应用到)(?:整个画布|(?:全部|所有)(?:元素|节点|卡片|图形)|全图|全局|整张图)|(?:全图|整张图|整个画布|所有元素)(?:统一|一起|重新|都)?(?:整理|修改|更新|对齐|排版|重排|调整|优化|布局|重构|美化|清理)/u

const LEADING_PROHIBITION_PATTERN =
  /(?:请)?(?:绝)?(?:不(?:要|能|可|许|得)?|别|禁止|勿|切勿)(?:再|去)?(?:动|碰|改|影响|触碰|移动|调整|修改|变更|挪|删(?:除|掉)?)([^，,。；;\n]*)/gu

const TRAILING_PRESERVE_PATTERN =
  /([^，,。；;\n]*?)(?:请)?(?:不动|别动|不要动|不能动|不要改|别改|不变|保持原样|保持不变|原样保留|保留原位|保留不变)/gu

const COMPLEMENT_PHRASE_PATTERN =
  /(?:其他|其它|其余|别的|无关|全图|整张图|整个画布|所有元素|其余区域)/u

const GENERIC_PROTECT_REF_PATTERN =
  /(?:@|提及|点名|手动引用|选区|选中|框选|它们?|这个|这些|该(?:元素|节点|卡片|标题))/u

function stripPromptHeader(prompt: string): string {
  // 标签和附件中的指令词不代表本轮意图。
  return instructionWithoutReference(prompt).replace(
    /^针对元素\s+(?:[^「：:]|「[^」]*」)*[：:]\s*/u,
    '',
  )
}

function stripProtectionClauses(request: string): string {
  // 「不用重排全图」「别动选区」「不要动 @主标题」只表达保护范围，不能从中授予额外写权限。
  return request
    .replace(
      /(?:选区|选中|框选|@|提及|点名|手动引用)\s*的?(?:元素|节点|卡片)?(?:请)?(?:不动|别动|不要动|不变|保持原样|保持不变|(?:仅|只)?(?:作为|用作|供)参考)/gu,
      '',
    )
    .replace(
      /(?:绝)?(?:不用|无需|不要|不能|不可|不许|不得|别动|别改|别|禁止|勿|切勿)[^，,。；;\n]*/gu,
      '',
    )
}

function extractProtectionSegments(request: string): string[] {
  const segments: string[] = []
  for (const clause of request.split(/[，,。；;\n]+/u)) {
    const trimmed = clause.trim()
    if (trimmed === '') continue
    LEADING_PROHIBITION_PATTERN.lastIndex = 0
    let matchedLeading = false
    for (const match of trimmed.matchAll(LEADING_PROHIBITION_PATTERN)) {
      const target = match[1]?.trim() ?? ''
      if (target !== '') {
        segments.push(target)
        matchedLeading = true
      }
    }
    if (matchedLeading) continue
    TRAILING_PRESERVE_PATTERN.lastIndex = 0
    for (const match of trimmed.matchAll(TRAILING_PRESERVE_PATTERN)) {
      const subject = match[1]?.trim() ?? ''
      if (subject !== '') segments.push(subject)
    }
  }
  return segments
}

function labelAliases(label: string | undefined): string[] {
  if (!label) return []
  const trimmed = label.trim()
  if (trimmed === '') return []
  const aliases = new Set<string>()
  const firstLine = trimmed.split('\n')[0]?.trim() ?? ''
  if (firstLine.length >= 2) aliases.add(firstLine)
  const quoted = trimmed.match(/「([^」]+)」/u)?.[1]?.trim()
  if (quoted && quoted.length >= 2) aliases.add(quoted)
  return [...aliases]
}

/**
 * 识别指令中处于保护从句（如「把全图整理一下，不要动 @主标题」「保持主标题不变」）内的提及元素 ID。
 * 这些 ID 应写入 MentionScope.protectedIds 予以排除保护，不进入受限白名单。
 */
export function identifyProtectedMentionIds(
  prompt: string,
  mentions: readonly (string | MentionCandidate)[],
  resolveLabel?: (id: string) => string | undefined,
): string[] {
  if (mentions.length === 0) return []
  const candidates = mentions
    .map((item) => {
      const id = (typeof item === 'string' ? item : item.id).trim()
      const label =
        typeof item === 'string' ? resolveLabel?.(id) : (item.label ?? resolveLabel?.(id))
      return { id, aliases: labelAliases(label) }
    })
    .filter((item) => item.id !== '')
  if (candidates.length === 0) return []

  const request = stripPromptHeader(prompt)
  const segments = extractProtectionSegments(request)
  if (segments.length === 0) return []

  const protectedIds = new Set<string>()
  const targets = stripProtectionClauses(request)
  const isWholeOrOpen = !LOCAL_SCOPE_PATTERN.test(targets) || WHOLE_CANVAS_PATTERN.test(targets)

  for (const segment of segments) {
    let matchedExplicit = false
    for (const candidate of candidates) {
      if (
        segment.includes(candidate.id) ||
        candidate.aliases.some((alias) => segment.includes(`@${alias}`) || segment.includes(alias))
      ) {
        protectedIds.add(candidate.id)
        matchedExplicit = true
      }
    }
    if (matchedExplicit) continue
    if (
      isWholeOrOpen &&
      !COMPLEMENT_PHRASE_PATTERN.test(segment) &&
      GENERIC_PROTECT_REF_PATTERN.test(segment)
    ) {
      for (const candidate of candidates) protectedIds.add(candidate.id)
    }
  }
  return [...protectedIds]
}

/** 选区与手动引用可并存，限定局部修改时优先使用手动点名的目标。 */
export function editScope(
  prompt: string,
): 'unrestricted' | 'references' | 'mentions' | 'selection' {
  const request = stripPromptHeader(prompt)
  const local = LOCAL_SCOPE_PATTERN.test(request)
  const complementProtect = COMPLEMENT_PROTECT_PATTERN.test(request)
  if (!local && !complementProtect) return 'unrestricted'

  const targets = stripProtectionClauses(request)
  if (WHOLE_CANVAS_PATTERN.test(targets)) return 'unrestricted'
  const manual = /@|提及|点名|手动引用|\bmentioned\b/iu.test(targets)
  const selected = /选区|选中|框选|\bselect(?:ion|ed)\b/iu.test(targets)
  if (selected && manual) return 'references'
  if (selected) return 'selection'
  // 选择 @ 候选后触发词会从正文移除，「只针对这两个节点」仍指向手动标签。
  return 'mentions'
}
