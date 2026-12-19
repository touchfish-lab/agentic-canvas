import {
  directedConnectors,
  directedConnector,
  connectorLabel,
} from '../../canvas/layout/connectorDirection'
import type { CanvasDocument, CanvasElement } from '../../shared/element'
import { checkInsertion, checkTransfer, type Evidence } from './receipt-graph'
import { amountGaps, claimsEdit } from './receipt-language'

// 标题仅用于标识场景，原始标题仍用于匹配同轮纠正。避免生成新的回执段落或结论。
export function sceneLabel(title: string, fallback = '未命名场景') {
  const value = title.trim()
  if (!value || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}「」•]/u.test(value) || claimsEdit(value)) return fallback
  return value.slice(0, 40)
}

function label(el?: CanvasElement): string {
  if (!el) return '缺失节点'
  if (el.type === 'scene') return sceneLabel(el.title)
  return (
    ('text' in el && el.text?.trim().split('\n')[0]?.slice(0, 40)) ||
    (el.type === 'image' ? '图片' : '未命名节点')
  )
}
function name(doc: CanvasDocument, el: CanvasElement) {
  if (el.type !== 'connector') return label(el)
  // 导图分支虽没有箭头，但层级确实由父节点指向子节点。
  const scene = el.sceneId ? doc.elements[el.sceneId] : undefined
  return connectorLabel(
    el,
    (id) => label(doc.elements[id]),
    scene?.type === 'scene' && scene.template === 'mindmap',
  )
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

function peopleGaps(input: string, doc: CanvasDocument, ids: Set<string>, evidence: Evidence) {
  const all = Object.values(doc.elements)
  const { missing: gaps, unknown } = evidence
  const initial = gaps.length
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
    if (!count || people.size < 2) {
      unknown.push('缺少总人数或明细，无法核实人数合计')
      return
    }
    // CEO 单列一人，部门卡片已含下属。只有整棵树的层级可确认时才采用该口径。
    const links = directedConnectors(all).filter((e) => people.has(e.fromId) && people.has(e.toId))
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
      if (visited.size !== people.size) {
        unknown.push('汇报树存在不可达节点，无法核实人数合计')
        return
      }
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
    } else if (links.length || partial) {
      unknown.push('汇报树不完整或不唯一，无法核实人数合计')
      return
    }
    if (sum !== count) {
      gaps.push('人数不符，标题 ' + count + ' 人，卡片合计 ' + sum + ' 人')
      return 'total'
    }
    if (gaps.length > initial) return 'subtotal'
  }
}

// 每种时态都需要一条独立的解释，标题列表、重复形式和占位不计。
function hasMnemonic(text: string) {
  const parts = text.split(/[｜|，,；;、。\n]/u)
  const forms = [
    ['一般过去时', '一般过去', 'did'],
    ['现在完成时', '现在完成', 'have done'],
    ['过去完成时', '过去完成', 'had done'],
  ]
  const definitions = new Set<number>()
  for (const part of parts) {
    const line = part.toLowerCase().trim()
    const keys = forms.map((group) => group.find((key) => line.includes(key)))
    if (keys.filter(Boolean).length !== 1) continue
    const i = keys.findIndex(Boolean)
    const tail = line.slice(line.indexOf(keys[i]!) + keys[i]!.length)
    const definition = forms[i]!.reduce((s, key) => s.replaceAll(key, ''), tail).replace(
      /[^\p{L}]/gu,
      '',
    )
    if (
      definition.length >= 3 &&
      !['待补', '待写', '暂无', '占位', 'todo', 'tbd'].some((word) => definition.includes(word))
    )
      definitions.add(i)
  }
  return definitions.size === forms.length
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

// 与 ElementView 读取的样式字段一致。style 可带任意扩展元数据，不能以此证明已经改图。
const shapeStyleKeys = ['fill', 'stroke', 'strokeWidth', 'borderRadius']
const sceneStyleKeys = {
  text: [
    'fontSize',
    'fontFamily',
    'fontWeight',
    'fontStyle',
    'letterSpacing',
    'textTransform',
    'textStroke',
    'textStrokeWidth',
    'textShadow',
    'textFill',
    'color',
    'textAlign',
    'opacity',
  ],
  shape: [...shapeStyleKeys, 'color', 'fontSize', 'fontWeight', 'textAlign'],
  image: ['fit', 'filter'],
  connector: ['stroke', 'strokeWidth', 'strokeStyle', 'pathStyle', 'arrowStart', 'arrowEnd'],
}

function childAppearance(child: CanvasElement | undefined) {
  if (!child || child.type === 'scene') return
  const { style, ...element } = child
  // 空白图形不渲染标签，改字形样式不会改变图面。
  const keys =
    child.type === 'shape' && child.text === '' ? shapeStyleKeys : sceneStyleKeys[child.type]
  return JSON.stringify([element, ...keys.map((key) => style[key])])
}

export function sceneChanged(
  sceneId: string,
  before: CanvasDocument['elements'],
  after: CanvasDocument['elements'],
  ids: Iterable<string>,
) {
  for (const id of ids) {
    const a = before[id]
    const b = after[id]
    if (a === b || (a?.sceneId !== sceneId && b?.sceneId !== sceneId)) continue
    if (childAppearance(a) !== childAppearance(b)) return true
  }
  return false
}

export function contentGaps(
  input: string,
  doc: CanvasDocument,
  before: CanvasDocument,
  ids: Set<string>,
  sceneBases?: ReadonlyMap<string, CanvasDocument['elements']>,
) {
  const all = Object.values(doc.elements)
  const touched = all.filter((el) => ids.has(el.id))
  const texts = touched.flatMap((el) =>
    el.type === 'shape' || el.type === 'text' ? [el.text] : [],
  )
  const evidence: Evidence = { missing: amountGaps(input, texts), unknown: [] }
  const gaps = evidence.missing
  // scene 本身不渲染。修改 spec 后，必须看到该场景的子元素实际变化才能确认图面已更新。
  const pendingScenes: string[] = []
  for (const scene of touched) {
    if (scene.type !== 'scene') continue
    const baseline = sceneBases?.get(scene.id) ?? before.elements
    const previous = baseline[scene.id]
    if (previous?.type !== 'scene' || JSON.stringify(previous.spec) === JSON.stringify(scene.spec))
      continue
    if (!sceneChanged(scene.id, baseline, doc.elements, ids)) {
      gaps.push('「' + label(scene) + '」仅更新了场景配置，图面未更新')
      pendingScenes.push(scene.id)
    }
  }
  checkInsertion(input, before, doc, ids, evidence)
  checkTransfer(input, before, doc, evidence)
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
        !all.some((e) => {
          if (e.type !== 'connector') return false
          const edge = directedConnector(e)
          const matches = (from: string, to: string) =>
            origins.some((o) => o.id === from) && targets.some((t) => t.id === to)
          // 表关联可使用无向或双向边，明确指定了箭头时须与引用方向一致。
          return edge
            ? matches(edge.fromId, edge.toId)
            : matches(e.fromId, e.toId) || matches(e.toId, e.fromId)
        })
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
    if (expectsNote && !notes.some(({ text }) => hasMnemonic(text))) gaps.push('三时态口诀')
  }
  const peopleMismatch = peopleGaps(input, doc, ids, evidence)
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
  return { ...evidence, pendingScenes, peopleMismatch }
}
