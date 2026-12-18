import type { CanvasDocument, CanvasElement } from '../../shared/element'

type Edge = Extract<CanvasElement, { type: 'connector' }>
type Node = Extract<CanvasElement, { type: 'text' | 'shape' }>
export interface Evidence {
  missing: string[]
  unknown: string[]
}

function nodes(doc: CanvasDocument) {
  return Object.values(doc.elements).filter(
    (e): e is Node => e.type === 'text' || e.type === 'shape',
  )
}

function edges(doc: CanvasDocument) {
  return Object.values(doc.elements).filter((e): e is Edge => e.type === 'connector')
}

function unique(candidates: Node[]) {
  return candidates.length === 1 ? candidates[0] : undefined
}

function title(node: Node) {
  return node.text.split('\n')[0]!.trim()
}

// 用词集合匹配同名目标，允许标题里词序不同。多义目标不能以任意一个命中为据。
function named(candidates: Node[], phrase: string) {
  const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
  const keys = words(phrase).filter(
    (w) => !['the', 'a', 'an', 'add', 'insert', 'stage', 'right'].includes(w),
  )
  if (!keys.length) return
  return unique(
    candidates.filter((n) => {
      const tokens = new Set(words(title(n)))
      return keys.every((w) => tokens.has(w))
    }),
  )
}

function insertionTarget(input: string, original: Node[], added: Node[]) {
  const [task, target] = input.toLowerCase().split(/\bbefore\b/u)
  if (target !== undefined) {
    const to = named(original, target.split(/[,.;]/u)[0]!)
    const via = named(added, task!)
    return { to, via }
  }
  // 位置依据轮初周次，不能用顺延后的标题倒推原 ID。
  const week = input.match(/第\s*(\d+)\s*周/u)?.[1]
  const quoted = [...input.matchAll(/[『「“]([^』」”]+)[』」”]/gu)].map((m) => m[1]!)
  const byName = (list: Node[], key: string) => unique(list.filter((n) => title(n).includes(key)))
  if (week) {
    const from = unique(
      original.filter((n) => {
        const period = title(n).match(/^W(\d+)[–—-](\d+)/iu)
        return period && Number(period[2]) === Number(week)
      }),
    )
    return { from, via: quoted.length ? byName(added, quoted[0]!) : unique(added) }
  }
  if (input.includes('之间插入') && quoted.length >= 2)
    return {
      from: byName(original, quoted[0]!),
      to: byName(original, quoted[1]!),
      via: quoted[2] ? byName(added, quoted[2]) : unique(added),
    }
}

// 从有向图中排除必经节点后再检查可达性。访问集合同时处理回环和并行分支。
function bypasses(outgoing: Map<string, Set<string>>, from: string, to: string, via: string) {
  const seen = new Set([from])
  for (const node of seen) {
    for (const next of outgoing.get(node) ?? []) {
      if (next === via) continue
      if (next === to) return true
      seen.add(next)
    }
  }
  return false
}

// 对每条原始依赖检查指定位置与中间节点。不能用图上另一处任意一条成功路径替代。
export function checkInsertion(
  input: string,
  before: CanvasDocument,
  after: CanvasDocument,
  ids: Set<string>,
  evidence: Evidence,
) {
  if (!/插入|right before|insert .*before/iu.test(input)) return
  const original = edges(before)
  const added = nodes(after).filter((n) => ids.has(n.id) && !before.elements[n.id])
  const target = insertionTarget(input, nodes(before), added)
  if (target && Object.values(target).some((v) => !v)) {
    evidence.unknown.push('无法唯一定位插入节点或原依赖目标')
    return
  }
  if (target) {
    const current = insertionTarget(input, nodes(after), added)
    if (target.from?.id !== current?.from?.id || target.to?.id !== current?.to?.id) {
      evidence.unknown.push('插入位置对应的原节点发生变化')
      return
    }
  }
  const relevant = original.filter(
    (e) =>
      (!target?.from || target.from.id === e.fromId) && (!target?.to || target.to.id === e.toId),
  )
  if (!relevant.length) {
    evidence.unknown.push('缺少可核对的原依赖')
    return
  }
  const outgoing = new Map<string, Set<string>>()
  for (const { fromId, toId } of edges(after)) {
    if (!outgoing.has(fromId)) outgoing.set(fromId, new Set())
    outgoing.get(fromId)!.add(toId)
  }
  const strict = !!target || input.includes('依赖') || input.includes('之间插入')
  const inserted = new Set(added.map((n) => n.id))
  let checked = 0
  for (const { fromId, toId } of relevant) {
    const next = outgoing.get(fromId) ?? new Set<string>()
    const via = target?.via
    const direct = next.has(toId)
    const reaches = (id: string) => outgoing.get(id)?.has(toId)
    const connected = via
      ? next.has(via.id) && reaches(via.id)
      : [...next].some((id) => inserted.has(id) && reaches(id))
    const route = [fromId, toId]
      .map((id) => {
        const e = before.elements[id]
        return e && 'text' in e ? e.text?.split('\n')[0]?.slice(0, 40) : id
      })
      .join(' → ')
    if (connected) checked++
    if (via ? bypasses(outgoing, fromId, toId, via.id) : direct && [...inserted].some(reaches)) {
      evidence.missing.push('原连线仍绕过插入节点（' + route + '）')
    }
    if (!connected && strict && (target || !direct))
      evidence.missing.push('插入节点缺少依赖路径（' + route + '）')
  }
  if (strict && !checked && !target) evidence.unknown.push('未核实插入节点前后的依赖路径')
}

// 将调动绑定到原汇报关系。仅验证数字无法发现接回原上级或同时挂在两个上级的情况。
export function checkTransfer(
  input: string,
  before: CanvasDocument,
  after: CanvasDocument,
  evidence: Evidence,
) {
  const parts = input.split('调到')
  if (parts.length !== 2 || !parts[0]!.includes('从') || !input.includes('团队')) return
  const [subject, originalManager] = parts[0]!.split('从')
  const team = subject!
    .split('团队')[0]!
    .split(/[把将『「“]/u)
    .at(-1)
    ?.trim()
  const original = nodes(before)
  const manager = (s: string, candidates = original) =>
    named(candidates, s.split('下面')[0]!.trim())
  const old = manager(originalManager!)
  const next = manager(parts[1]!)
  const member = team && unique(original.filter((n) => title(n).startsWith(team)))
  if (
    !old ||
    !next ||
    !member ||
    !edges(before).some((e) => e.fromId === old.id && e.toId === member.id)
  ) {
    evidence.unknown.push('无法唯一确认原团队与汇报对象')
    return
  }
  if (manager(parts[1]!, nodes(after))?.id !== next.id) {
    evidence.unknown.push('目标汇报对象发生变化，无法核实归属')
    return
  }
  const parents = edges(after).filter((e) => e.toId === member.id)
  if (parents.length !== 1 || parents[0]?.fromId !== next.id)
    evidence.missing.push('目标汇报线缺失或重复（' + title(next) + ' → ' + title(member) + '）')
}
