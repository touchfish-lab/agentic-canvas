import type { CanvasDocument, CanvasElement } from '../../shared/element'
import type { ToolExecutionResult } from '../../shared/tool-protocol'
import { instructionWithoutReference } from '../referenceAttachment'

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
function differences(before: CanvasDocument, after: CanvasDocument, ids: Set<string>) {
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
  const touched = all.filter((el) => ids.has(el.id))
  const texts = touched.flatMap((el) =>
    el.type === 'shape' || el.type === 'text' ? [el.text] : [],
  )
  const gaps: string[] = []
  if (/组织架构|汇报线|团队人数|团队.{0,25}调到/u.test(input)) {
    // 公司总数可以与 CEO 自身人数同卡。部门小计不能作为公司总数。
    // 不用局部更新形成的诱导子图推算总人数。整图中仍有未核对的人数卡时保守跳过。
    if (
      all.some(
        (el) =>
          !ids.has(el.id) &&
          (el.type === 'shape' || el.type === 'text') &&
          /\d+\s*人/u.test(el.text),
      )
    )
      return gaps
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
    for (const el of touched) {
      if ((el.type !== 'shape' && el.type !== 'text') || el.text === total) continue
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
      } else if (links.length) return gaps
      if (sum !== count) gaps.push('人数不符，标题 ' + count + ' 人，卡片合计 ' + sum + ' 人')
    }
  }
  return gaps
}

function contentGaps(input: string, doc: CanvasDocument, before: CanvasDocument, ids: Set<string>) {
  const all = Object.values(doc.elements)
  const touched = all.filter((el) => ids.has(el.id))
  const texts = touched.flatMap((el) =>
    el.type === 'shape' || el.type === 'text' ? [el.text] : [],
  )
  const gaps: string[] = []
  if (/插入|right before|insert .*before/iu.test(input)) {
    const edges = all.filter((e) => e.type === 'connector')
    const original = Object.values(before.elements).filter((e) => e.type === 'connector')
    const has = (from: string, to: string) => edges.some((e) => e.fromId === from && e.toId === to)
    for (const node of all) {
      if (!ids.has(node.id) || before.elements[node.id] || node.type !== 'shape') continue
      for (const next of edges.filter((e) => e.fromId === node.id)) {
        for (const old of original.filter((e) => e.toId === next.toId)) {
          if (
            has(old.fromId, next.toId) &&
            (!has(old.fromId, node.id) || /依赖|before/iu.test(input))
          ) {
            gaps.push('原连线仍绕过插入节点（' + name(doc, old) + '）')
          }
        }
      }
    }
  }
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
    tenses.every((t) => input.includes(t) || cards.some((c) => c.text.includes(t)))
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
    // 周表内各卡的文字可能换行，按中心线而非左上角核对行列。
    const cells = cards.map((c) => ({
      x: c.position.x + c.size.width / 2,
      y: c.position.y + c.size.height / 2,
      tolerance: c.size.height / 3,
      text: c.text.trim(),
      id: c.id,
    }))
    const axis = cells.find((c) => /^时段/u.test(c.text))
    if (axis) {
      const days = cells.filter(
        (c) => Math.abs(c.y - axis.y) < 5 && /^周[一二三四五六日天]/u.test(c.text),
      )
      const rows = cells
        .filter((c) => Math.abs(c.x - axis.x) < 5 && c.y > axis.y)
        .sort((a, b) => a.y - b.y)
      const entries = cells.filter(
        (c) => c.y > axis.y + 5 && days.some((d) => Math.abs(c.x - d.x) < 5),
      )
      if (days.length >= 5 && [...days, ...rows, ...entries].some((c) => ids.has(c.id))) {
        if (days.length !== 7 || new Set(days.map((d) => d.text.slice(0, 2))).size !== 7)
          gaps.push('星期列缺失或重复')
        if (
          !rows.length ||
          entries.some((c) => !rows.some((r) => Math.abs(c.y - r.y) < r.tolerance))
        )
          gaps.push('时间段缺失')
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

// 分句后先排除禁令和咨询，再分别判断哪些请求需要核验、哪些允许零写入补做。
const prohibition =
  /不要|不用|无需|不必|不想|不希望|不需要|勿|不许|不准|不得|不允许|(?<!能)不能|不可|禁止|严禁|(?<!特|识|分|区|级|类)别|\b(?:do not|don't)\b/iu

// 先消去紧接否定词的连接词，防止「禁止同时…」「不要另外…」被拆出肯定请求。
const negatedJoin = new RegExp(
  String.raw`(${prohibition.source})\s*(?:(?:再|去|擅自|帮我)\s*)?(?:另外|同时|并且)`,
  'giu',
)

function requestClauses(input: string) {
  const intent = input
    .replace(/「[^」]*」|『[^』]*』|“[^”]*”|"[^"]*"/gu, '内容')
    .replace(/不要只(?:给)?建议|无需(?:再)?问(?:我)?确认|不用(?:再)?确认/gu, '')
    .replace(/(?<=\d),(?=\d{3}(?:\D|$))/gu, '')

  return intent
    .replace(negatedJoin, '$1')
    .split(/[，,。；;！!？?\n]|(?<!不)但是?|而是|另外|同时|并且|并(?=请|帮我|把|在图上|直接落图)/u)
    .map((part) => part.trim())
    .filter(Boolean)
}

function consultation(clause: string) {
  const subject = clause.replace(/^(?:请问|请)?(?:能不能|能否|可以|能)?(?:帮我|给我)?/u, '')
  if (/^(?:把|将).+(?:写[入进在到]|标红|移到|放进)/u.test(subject)) return false
  return (
    /^(?:只(?:说|分析|解释|建议)|讲讲|说说|介绍|讲解|解读|说明|解释|分析|概括|梳理|看看|查找|查询|汇总|等待|how (?:to|can|do))/iu.test(
      subject,
    ) ||
    /如何|怎样|怎么(?:样)?(?:在|修改|调整|添加|删除|理解|用|操作|改|画)|(?:代表什么|是什么意思)(?:呢|吗)?$/u.test(
      subject,
    )
  )
}

function classifyRequest(input: string) {
  const clauses = requestClauses(input)
  // 禁令出现在操作对象中（如「添加禁止访问的示意」）时仍需核实，但不放宽补做。
  const actionable = clauses.filter(
    (s) =>
      !consultation(s) &&
      (!prohibition.test(s) ||
        /^(?:请|帮我)?(?:在(?:画布|图)上)?(?:加上|添加|标出|画一|绘制|生成)/u.test(s)),
  )
  const explicit = actionable.some(
    (s) =>
      !prohibition.test(s) &&
      (/(?:在|到)(?:画布|图)上(?:直接)?(?:改|画|标|补|写)|直接落图|落实到(?:画布|图)上/u.test(s) ||
        (/^(?:请|帮我|请帮我)?把[^？?]+(?:调到|改成|改为)\s*\d+\s*(?:元)?$/u.test(s) &&
          !/[？?]/u.test(input))),
  )
  // 疑问词可能是待写入的正文或卡片标识，不能覆盖同句的编辑谓语。
  const editing = actionable.some((s) =>
    /加上|添加|新增|增加|插入|删除|调整|修改|重连|替换|改接|改为|改成|改出来|补上|补充|补全|挪到|只留|精简|换成|顺延|汇报线|重新理顺|统一样式|加进|转成|排一张|标成重点|标出|标红|调到|连起来|统一成同一种样式|绘制|生成|画一|画个|(?:帮我|给我|请)画|(?:把|将).+(?:放进|移到|写[入进在到])|\b(?:add|insert|delete|replace|move|reconnect)\b/iu.test(
      s,
    ),
  )
  const canvasTerm =
    /画|图|白板|卡片|分支|节点|便签|元素|连线|流程|布局|矩阵|清单|排布|标成|连到|转成|整理|改一下|加进|上色|排一张|\b(?:canvas|draw|diagram)\b/iu
  const canvas = canvasTerm.test(input)
  const plainText = !editing && !explicit && !canvas
  const readOnly =
    !explicit &&
    !editing &&
    ((actionable.length < clauses.length && !actionable.some((s) => canvasTerm.test(s))) ||
      (canvas && /[？?]$|谁|哪(?:个|条|些|里|一)|是啥|什么含义|有何作用/u.test(input.trim())) ||
      /^(?:请问|请|帮我)?能否|(?:有什么|有哪些|有几|有多少|是什么|为什么|在哪里|怎么用|可以吗)[^，。！？?]{0,16}[?？]?$/u.test(
        input.trim(),
      ))
  return { explicit, plainText, readOnly }
}

function matchesCount(s: string, doc: CanvasDocument) {
  const count = s.trim().match(/^画布(?:目前|上)?(?:共)?有\s*(\d+)\s*个元素[。.]?$/u)
  return !!count && Number(count[1]) === Object.keys(doc.elements).length
}

function claimsEdit(text: string) {
  return /已.{0,30}放到|都放到(?!哪)|(?:已|都).{0,30}(?:写入|接入|补上|画出|连好)|已(?:经)?(?:全部|成功|为你|帮你)?(?:完成|修改|改好|改为|改成|更新|删除|添加|画好|连接|调整|落实|创建|新增|插入|补齐)|全部完成|(?:改好|调整好|更新好|画好)了|(?:修改|调整|更新|绘制|编辑)完毕|^(?:完成了?|搞定|done)[！!。.]?$|\b(?:added|updated|deleted|edited|created)\b/iu.test(
    text.trim(),
  )
}

function isClarification(s: string) {
  // 要求选择具体参数时可以含有「都放到」等动词，不能把完成声明一起复述。
  if (/^(?:请问)?(?:改好|调整好|更新好|画好)了多少[？?]$/u.test(s)) return true
  if (claimsEdit(s)) return false
  if (
    /^请(?:确认|明确)/u.test(s) &&
    !/已|完成|搞定/u.test(s) &&
    /哪|多少|是否|还是|金额|日期|位置|名称|时间|对象|内容/u.test(s)
  )
    return true
  return (
    /请(?:给出|告诉|补充|提供|指定|明确).{2,}/u.test(s) ||
    /(?:哪一|哪个|哪些|多少|which|what amount).*[？?]/iu.test(s)
  )
}

export class EditReceipt {
  private readonly readOnly: boolean
  private readonly plainText: boolean
  private unverified = false
  progress(text: string) {
    // 仅放行能从当前快照直接核对的数量陈述，不能混入未提交的改动。
    const safeProgress = (s: string) => {
      if (matchesCount(s, this.read())) return true
      return /^\s*(?:正在|我先|接下来|准备|稍等|checking\b)/iu.test(s) && !claimsEdit(s)
    }
    return text
      .split(/(?<=[。！？?])|(?<=\n)/u)
      .filter(safeProgress)
      .join('')
  }
  private readonly ids = new Set<string>()
  private failed = false
  private writeFailed = false
  private replayed = false
  private readonly committed = new Map<string, CanvasElement | undefined>()
  private corrected = false
  private readonly input: string
  private readonly before: CanvasDocument
  private readonly explicit: boolean
  constructor(
    input: string,
    private readonly read: () => CanvasDocument,
    private readonly episode?: string,
  ) {
    this.input = instructionWithoutReference(input)
    this.before = read()
    const intent = classifyRequest(this.input)
    this.explicit = intent.explicit
    this.plainText = intent.plainText
    this.readOnly = intent.readOnly
  }
  get verify() {
    return (
      !this.readOnly || this.unverified || this.writeFailed || this.ids.size > 0 || this.replayed
    )
  }
  record(result: ToolExecutionResult) {
    if (!result.ok) {
      this.failed = true
      if (/^(?:create|update|delete|connect|arrange|reflow|move)_/u.test(result.toolName))
        this.writeFailed = true
      return
    }
    const output = result.output
    if (
      output &&
      typeof output === 'object' &&
      'replayedIds' in output &&
      Array.isArray(output.replayedIds)
    ) {
      this.replayed = true
      if (!result.transaction) return
    }
    const tx = result.transaction
    if (
      !tx?.id ||
      !tx.operations.length ||
      tx.origin !== 'agent' ||
      tx.reverts ||
      (this.episode && tx.episode !== this.episode)
    ) {
      if (tx || /^(?:create|update|delete|connect|arrange|reflow|move)_/u.test(result.toolName))
        this.unverified = true
      return
    }
    const affected = new Set(result.affectedIds)
    for (const op of tx.operations) {
      const id = op.kind === 'create' ? op.element.id : op.elementId
      if (typeof id === 'string') affected.add(id)
    }
    const current = this.read()
    for (const id of affected) {
      this.ids.add(id)
      this.committed.set(id, current.elements[id])
    }
  }
  finish(reply: string) {
    if (
      !this.verify ||
      (this.plainText &&
        !this.ids.size &&
        !this.writeFailed &&
        !this.unverified &&
        !this.replayed &&
        !claimsEdit(reply))
    )
      return { text: reply }
    const after = this.read()
    if (after.id !== this.before.id) return { text: '画布已切换，未核实本轮改动。' }
    // 外部改写、撤回后不再归功于本轮。稳定快照可以核对内容，但不作为本轮变更。
    const live = new Set(
      [...this.ids].filter((id) => this.committed.get(id) === after.elements[id]),
    )
    const changes = differences(this.before, after, live)
    const unchanged =
      !this.ids.size &&
      !this.replayed &&
      !this.unverified &&
      !this.failed &&
      !this.plainText &&
      after.elements === this.before.elements
    const scope = unchanged ? new Set(Object.keys(after.elements)) : live
    const gaps =
      changes.length || (unchanged && scope.size > 0)
        ? contentGaps(this.input, after, this.before, scope)
        : []
    if (live.size < this.ids.size) gaps.push('部分对象随后发生变化')
    if (this.ids.size && !changes.length) gaps.push('没有保留可核实的净改动')
    const parts = reply.split(/(?<=[。！？?，,])|\n/u).map((s) => s.trim())
    const detail = parts.find(isClarification)
    const answer = /有几|有多少/u.test(this.input)
      ? parts.find((s) => matchesCount(s, after))
      : undefined
    // 旧文档缺口只作提示，不能成为重试时新增的编辑目标。
    const existingGaps = unchanged ? gaps.splice(0) : []
    if (!changes.length && !this.replayed) gaps.push('尚未在画布上落实修改')
    if (this.unverified) gaps.push('缺少本轮有效写入凭据')
    if (this.failed) gaps.push('有工具未成功，详见执行记录')
    let repair: string | undefined
    if (
      !this.corrected &&
      !this.failed &&
      !this.unverified &&
      !this.readOnly &&
      !this.replayed &&
      !detail &&
      live.size === this.ids.size &&
      gaps.length &&
      ((this.explicit && unchanged) || changes.length > 0)
    ) {
      this.corrected = true
      repair =
        '请对照当前画布和用户原指令，只在原有授权范围内用画布工具补齐缺项，保留已完成的修改。若信息不足，只明确询问缺少的具体信息。核查项包括' +
        gaps
          .slice(0, 8)
          .map((g) => (g.startsWith('原连线') ? '插入前后的原有连线是否需要改接' : g))
          .join('、')
    }
    gaps.push(...existingGaps.map((g) => '现有画布待核实：' + g))
    const clarification = detail ? '\n' + detail : ''
    const summary = changes.length
      ? '本轮实际改动\n' +
        changes
          .slice(0, 16)
          .map((c) => '• ' + c)
          .join('\n') +
        (changes.length > 16 ? '\n另有 ' + (changes.length - 16) + ' 项，详见执行记录。' : '')
      : '本轮未改变画布。'
    return {
      repair,
      text:
        (this.replayed ? '已复用上轮提交结果。' : '') +
        (answer ? answer + '\n' : '') +
        summary +
        (gaps.length
          ? '\n未完成或未核实的项目包括' +
            gaps.slice(0, 16).join('、') +
            '。' +
            (gaps.length > 16 ? '另有 ' + (gaps.length - 16) + ' 项待核实。' : '')
          : '') +
        clarification,
    }
  }
}
