import type { CanvasDocument, CanvasElement } from '../../shared/element'
import { amountGaps } from './receipt-language'

function label(el?: CanvasElement): string {
  if (!el) return '缺失节点'
  return (
    ('text' in el && el.text?.trim().split('\n')[0]?.slice(0, 40)) ||
    (el.type === 'image' ? '图片' : '未命名节点')
  )
}
function name(doc: CanvasDocument, el: CanvasElement) {
  return el.type === 'connector'
    ? label(doc.elements[el.fromId]) + ' → ' + label(doc.elements[el.toId])
    : label(el)
}
export function differences(before: CanvasDocument, after: CanvasDocument, ids: Set<string>) {
  const changes: string[] = []
  for (const id of ids) {
    const a = before.elements[id],
      b = after.elements[id]
    if (!a && b) changes.push('新增「' + name(after, b) + '」')
    else if (a && !b) changes.push('删除原件「' + name(before, a) + '」')
    else if (a && b && JSON.stringify(a) !== JSON.stringify(b)) {
      const from = name(before, a),
        to = name(after, b)
      const action =
        a.type === 'connector' &&
        b.type === 'connector' &&
        (a.fromId !== b.fromId || a.toId !== b.toId)
          ? '重连'
          : '原位修改'
      changes.push(action + '「' + from + '」' + (from === to ? '' : '为「' + to + '」'))
    }
  }
  return changes
}

function peopleGaps(input: string, doc: CanvasDocument, ids: Set<string>) {
  const all = Object.values(doc.elements)
  const gaps: string[] = []
  if (/组织架构|汇报线|团队人数|团队.{0,25}调到/u.test(input)) {
    // 局部调整不能只加总写过的卡片。仅在整张图形成单棵 CEO 汇报树时使用未改动的人数。
    const cards = all.filter((el) => el.type === 'shape' || el.type === 'text')
    const partial = cards.some((el) => !ids.has(el.id) && /\d+\s*人/u.test(el.text))
    const texts = cards.map((el) => el.text)
    const company = texts
      .map((t) => t.match(/(?:全公司|公司总计|公司共计)\s*(\d+)\s*人/u)?.[1])
      .find(Boolean)
    const total = texts.find(
      (t) =>
        /架构|^\s*(?:总计|合计|共计)/u.test(t) &&
        /\d+\s*人/u.test(t) &&
        !/\bCEO\b.*全公司/iu.test(t),
    )
    const count = Number(company ?? total?.match(/(\d+)\s*人/u)?.[1])
    const declared = new Map<string, number>()
    const people = new Map<string, number>()
    for (const el of cards) {
      if (el.text === total) continue
      const individual = el.text.replace(
        /(?:全公司|公司总计|公司共计)\s*\d+\s*人|团队合计\s*\d+\s*人/gu,
        '',
      )
      const n = individual.match(/(\d+)\s*人/u)
      if (n) people.set(el.id, Number(n[1]))
      const subtotal = el.text.match(/团队合计\s*(\d+)\s*人/u)
      if (subtotal && n) declared.set(el.id, Number(subtotal[1]))
    }
    if (count && people.size >= 2) {
      // CEO 单列一人，部门卡片已含下属。只有整棵树的层级可确认时才采用该口径。
      const links = all
        .filter((e) => e.type === 'connector')
        .filter((e) => people.has(e.fromId) && people.has(e.toId))
      const children = new Set(links.map((e) => e.toId))
      const roots = [...people.keys()].filter((id) => !children.has(id))
      const root = roots[0]
      const leader = root ? doc.elements[root] : undefined
      const isChief =
        leader &&
        (leader.type === 'shape' || leader.type === 'text') &&
        /\bCEO\b|首席执行官/iu.test(leader.text)
      let sum = [...people.values()].reduce((a, b) => a + b, 0)
      if (
        root &&
        roots.length === 1 &&
        people.get(root) === 1 &&
        children.size === links.length &&
        isChief
      ) {
        const reports = new Map<string, string[]>()
        for (const edge of links) {
          const group = reports.get(edge.fromId) ?? []
          group.push(edge.toId)
          reports.set(edge.fromId, group)
        }
        const visited = new Set([root])
        for (const id of visited) for (const child of reports.get(id) ?? []) visited.add(child)
        if (visited.size !== people.size) return gaps
        const totals = new Map(people)
        // 从叶子往上汇总。单人主管加其直属团队；部门小计已含下属，不重复累加。
        for (const id of [...visited].reverse()) {
          const n = (reports.get(id) ?? []).reduce((acc, child) => acc + totals.get(child)!, 0)
          const head = people.get(id)!
          if (head === 1) {
            totals.set(id, n + 1)
            if (declared.has(id) && declared.get(id) !== n + 1)
              gaps.push(label(doc.elements[id]!) + '与主管及下属合计 ' + (n + 1) + ' 人不符')
          } else if (n > head)
            gaps.push(label(doc.elements[id]!) + '的下属合计 ' + n + ' 人，超过部门人数')
        }
        sum = totals.get(root)!
      } else if (links.length || partial) return gaps
      if (sum !== count) gaps.push('人数不符，标题 ' + count + ' 人，卡片合计 ' + sum + ' 人')
    }
  }
  return gaps
}

// 插入后原有前后节点应经新节点连通。只沿新增节点查找，避免拿其他旧支路充数。
function insertionGaps(
  input: string,
  before: CanvasDocument,
  after: CanvasDocument,
  ids: Set<string>,
) {
  if (!/插入|right before|insert .*before/iu.test(input)) return []
  const original = Object.values(before.elements).filter((e) => e.type === 'connector')
  if (!original.length) return []
  const outgoing = new Map<string, Set<string>>()
  const inserted = new Set<string>()
  for (const e of Object.values(after.elements)) {
    if (e.type === 'connector') {
      if (!outgoing.has(e.fromId)) outgoing.set(e.fromId, new Set())
      outgoing.get(e.fromId)!.add(e.toId)
    } else if (ids.has(e.id) && !before.elements[e.id]) inserted.add(e.id)
  }
  const gaps: string[] = []
  const strict = /依赖|之间插入|before/iu.test(input)
  let linked = false
  for (const edge of original) {
    const { fromId, toId } = edge
    if (!after.elements[fromId] || !after.elements[toId]) continue
    const next = outgoing.get(fromId)
    const via = new Set([...(next ?? [])].filter((id) => inserted.has(id)))
    for (const id of via)
      for (const target of outgoing.get(id) ?? []) {
        if (inserted.has(target)) via.add(target)
      }
    const connected = [...via].some((id) => outgoing.get(id)?.has(toId))
    if (connected) linked = true
    if (!next?.has(toId)) {
      if (!connected && strict) gaps.push('插入节点缺少依赖路径（' + name(before, edge) + '）')
    } else if (
      (strict || !connected) &&
      [...inserted].some(
        (id) => after.elements[id]?.type === 'shape' && outgoing.get(id)?.has(toId),
      )
    ) {
      gaps.push('原连线仍绕过插入节点（' + name(after, edge) + '）')
    }
  }
  if (strict && !linked && !gaps.length) gaps.push('未核实插入节点前后的依赖路径')
  return gaps
}

function weeklyGrid(doc: CanvasDocument, ids: Set<string>) {
  // 周表内各卡的文字可能换行，按中心线而非左上角核对行列。
  const cells = Object.values(doc.elements)
    .filter((el) => el.type === 'text' || el.type === 'shape')
    .map((c) => ({
      x: c.position.x + c.size.width / 2,
      y: c.position.y + c.size.height / 2,
      tolerance: c.size.height / 3,
      text: c.text.trim(),
      id: c.id,
    }))
  const axis = cells.find((c) => /^时段/u.test(c.text))
  if (!axis) return
  const days = cells.filter(
    (c) => Math.abs(c.y - axis.y) < 5 && /^周[一二三四五六日天]/u.test(c.text),
  )
  const rows = cells
    .filter((c) => Math.abs(c.x - axis.x) < 5 && c.y > axis.y)
    .sort((a, b) => a.y - b.y)
  const entries = cells.filter((c) => c.y > axis.y + 5 && days.some((d) => Math.abs(c.x - d.x) < 5))
  const touched = [axis, ...days, ...rows, ...entries].some((cell) => ids.has(cell.id))
  return { days, rows, entries, touched }
}

export function contentGaps(
  input: string,
  doc: CanvasDocument,
  before: CanvasDocument,
  ids: Set<string>,
) {
  const all = Object.values(doc.elements)
  const touched = all.filter((el) => ids.has(el.id))
  const texts = touched.flatMap((el) =>
    el.type === 'shape' || el.type === 'text' ? [el.text] : [],
  )
  const gaps = [...insertionGaps(input, before, doc, ids), ...amountGaps(input, texts)]
  // 仅校验明确声明的表关联，不推断任意图的边方向。
  const link = input.match(
    /\b([a-z][\w]*)\s*[^，。]{0,14}表关联\s*([a-z][\w]*)\s*(?:与|和|、)\s*([a-z][\w]*)/iu,
  )
  if (link) {
    const table = (key: string) =>
      all.filter(
        (el) => el.type !== 'connector' && new RegExp('\\b' + key + '\\b', 'i').test(label(el)),
      )
    const targets = table(link[1]!)
    for (const source of link.slice(2)) {
      const origins = table(source)
      if (
        !all.some(
          (e) =>
            e.type === 'connector' &&
            origins.some((o) => o.id === e.fromId) &&
            targets.some((t) => t.id === e.toId),
        )
      )
        gaps.push(source + ' → ' + link[1] + ' 关联')
    }
  }
  const cards = all.filter((el) => el.type === 'text' || el.type === 'shape')
  const tenses = ['一般过去时', '现在完成时', '过去完成时']
  const notePattern = /口诀|一句话记|记一句/u
  if (
    /例句/u.test(input) &&
    tenses.every(
      (t) =>
        input.includes(t) ||
        cards.some((c) => c.text.includes(t)) ||
        Object.values(before.elements).some((e) => 'text' in e && e.text?.includes(t)),
    )
  ) {
    for (const tense of tenses) {
      const valid = cards.some((header) => {
        if (
          !header.text.includes(tense) ||
          tenses.some((other) => other !== tense && header.text.includes(other))
        )
          return false
        // 只用当前标题里的例句或紧贴其下的唯一同列正文。公式和标题不属于译文。
        const bodies = /例句[：:]/u.test(header.text)
          ? [header]
          : cards.filter((el) => {
              const gap = el.position.y - header.position.y - header.size.height
              return (
                el.id !== header.id &&
                Math.abs(el.position.x - header.position.x) <= 1 &&
                Math.abs(el.size.width - header.size.width) <= 1 &&
                gap >= -1 &&
                gap <= 4 &&
                /例句[：:]/u.test(el.text)
              )
            })
        return (
          bodies.length === 1 &&
          /例句[：:]\s*[A-Za-z]+(?:[ ,']+[A-Za-z]+){2,}[.!?]\s*[（(]?(?:译文[：:])?[\u4e00-\u9fff]{3}/u.test(
            bodies[0]!.text,
          )
        )
      })
      if (!valid) gaps.push(tense + '的中英短例句')
    }
    const notes = cards.filter((c) => notePattern.test(c.text))
    const expectsNote =
      notes.length ||
      notePattern.test(input) ||
      /对比图/u.test(input) ||
      Object.values(before.elements).some((c) => 'text' in c && notePattern.test(c.text ?? ''))
    if (
      expectsNote &&
      !notes.some(
        ({ text }) =>
          ['一般过去', '现在完成', '过去完成'].every((t) => text.includes(t)) ||
          [/\bdid\b/iu, /\bhave done\b/iu, /\bhad done\b/iu].every((re) => re.test(text)),
      )
    )
      gaps.push('三时态口诀')
  }
  gaps.push(...peopleGaps(input, doc, ids))
  if (/晚间|早睡|健身|时段/u.test(input)) {
    // 只有删除操作时，终态已没有受影响的格子，需从轮初周表确定核查范围。
    const moving = /挪到|调到|换到|改到/u.test(input) && !/删除|删掉|去掉|合并|取消/u.test(input)
    const prior = moving ? weeklyGrid(before, ids) : undefined
    const changedWeek = prior?.touched && prior.days.length >= 5
    const grid = weeklyGrid(doc, ids)
    if (changedWeek && !grid) gaps.push('时段表头缺失')
    if (grid && (changedWeek || (grid.days.length >= 5 && grid.touched))) {
      const { days, rows, entries } = grid
      if (days.length !== 7 || new Set(days.map((d) => d.text.slice(0, 2))).size !== 7)
        gaps.push('星期列缺失或重复')
      if (!rows.length || entries.some((c) => !rows.some((r) => Math.abs(c.y - r.y) < r.tolerance)))
        gaps.push('时间段缺失')
      // 整行连同标题都消失时，其他格子仍会形成合法矩阵。
      if (changedWeek) {
        for (const item of prior.rows) {
          if (!ids.has(item.id) || doc.elements[item.id]) continue
          const time = item.text.match(/^([01]?\d|2[0-3])[:：][0-5]\d/u)?.[0]
          if (time && !rows.some((r) => r.text.startsWith(time))) gaps.push('时间段缺失 ' + time)
        }
      }
      let last = ''
      for (const row of rows) {
        const time = row.text
          .match(/^(?:[01]?\d|2[0-3])[:：][0-5]\d/u)?.[0]
          ?.replace('：', ':')
          .padStart(5, '0')
        if (!time) {
          gaps.push('时间段缺失')
          continue
        }
        if (time <= last) gaps.push('时间段顺序异常 ' + time)
        last = time
        for (const day of days) {
          const matches = entries.filter(
            (c) => Math.abs(c.x - day.x) < 5 && Math.abs(c.y - row.y) < row.tolerance,
          )
          if (matches.length !== 1 || !matches[0]?.text)
            gaps.push(day.text.slice(0, 2) + ' ' + time + ' 活动缺失或重复')
        }
      }
    }
    const intervals = texts
      .flatMap((t) =>
        Array.from(
          t.matchAll(/([012]?\d[:：][0-5]\d)\s*[-~—–至]\s*([012]?\d[:：][0-5]\d)/gu),
          (m) => m.slice(1).map((s) => s.replace('：', ':').padStart(5, '0')),
        ),
      )
      .sort()
    let end = ''
    for (const [a, b] of intervals) {
      if (!a || !b || a >= b) continue
      if (end && end < a) gaps.push('时间段缺失 ' + end + '–' + a)
      if (b > end) end = b
    }
  }
  return gaps
}
