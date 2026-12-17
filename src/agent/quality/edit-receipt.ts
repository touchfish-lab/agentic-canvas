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
  if (
    /例句/u.test(input) &&
    ['一般过去时', '现在完成时', '过去完成时'].every(
      (tense) => texts.some((t) => t.includes(tense)) || input.includes(tense),
    )
  ) {
    // 分卡时只合并显式相连的正文，不把远处无关文字算作翻译。
    const groups = touched.flatMap((node) => {
      if (node.type !== 'shape' && node.type !== 'text') return []
      const nearby = all.flatMap((edge) => {
        if (edge.type !== 'connector') return []
        const other =
          doc.elements[
            edge.fromId === node.id ? edge.toId : edge.toId === node.id ? edge.fromId : ''
          ]
        return other?.type === 'shape' || other?.type === 'text' ? [other.text] : []
      })
      return [[node.text, ...nearby].join('\n')]
    })
    for (const tense of ['一般过去时', '现在完成时', '过去完成时']) {
      if (
        !groups.some(
          (t) =>
            t.includes(tense) &&
            /\b[A-Za-z]+(?:[ ,']+[A-Za-z]+){2,}[.!?]/u.test(t) &&
            /[\u4e00-\u9fff]{3}/u.test(t.replace(tense, '')),
        )
      )
        gaps.push(tense + '的中英短例句')
    }
    const note = groups.find((t) => /口诀|一句话记/u.test(t))
    if (
      (note || input.includes('口诀')) &&
      !['一般过去', '现在完成', '过去完成'].every((t) => note?.includes(t))
    )
      gaps.push('三时态口诀')
  }
  if (/组织架构|汇报线|团队人数/u.test(input)) {
    const total = texts.find((t) => /架构|总计|共计|合计/u.test(t) && /\d+\s*人/u.test(t))
    const count = Number(total?.match(/(\d+)\s*人/u)?.[1])
    const parts = texts
      .filter((t) => t !== total)
      .map((t) => Number(t.match(/(\d+)\s*人/u)?.[1] ?? 0))
    const sum = parts.reduce((x, y) => x + y, 0)
    if (count && parts.filter(Boolean).length >= 2 && sum !== count)
      gaps.push('人数不符，标题 ' + count + ' 人，卡片合计 ' + sum + ' 人')
  }
  if (/晚间|早睡|健身|时段/u.test(input)) {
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

export class EditReceipt {
  private readonly ids = new Set<string>()
  private failed = false
  private replayed = false
  private readonly committed = new Map<string, CanvasElement | undefined>()
  private corrected = false
  private readonly input: string
  private readonly before: CanvasDocument
  private readonly explicit: boolean
  private readonly editing: boolean
  constructor(
    input: string,
    private readonly read: () => CanvasDocument,
    private readonly episode?: string,
  ) {
    this.input = instructionWithoutReference(input)
    this.before = read()
    const intent = this.input.replace(
      /不要只(?:给)?建议|无需(?:再)?问(?:我)?确认|不用(?:再)?确认/gu,
      '',
    )
    const question =
      /如何|怎么(?:样)?在|教程|能否|可以吗|只(?:说|分析|解释|建议)|不要(?:改|画|操作|动)|无需(?:改|画|操作)|别改|do not|how (?:to|can|do)/iu.test(
        intent,
      )
    this.editing =
      !question &&
      /添加|新增|增加|插入|删除|调整|修改|重连|替换|改接|改为|改成|挪到|只留|精简|换成|顺延|汇报线|重新理顺|统一样式|\b(?:add|insert|delete|replace|move|reconnect)\b/iu.test(
        intent,
      )
    this.explicit =
      !question &&
      /(?:在|到)(?:画布|图)上(?:直接)?(?:改|画|标|补|写)|直接落图|落实到(?:画布|图)上/u.test(intent)
  }
  get verify() {
    return this.explicit || this.editing || this.ids.size > 0 || this.replayed
  }
  record(result: ToolExecutionResult) {
    if (!result.ok) {
      this.failed = true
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
      tx &&
      (tx.origin !== 'agent' || tx.reverts || (this.episode && tx.episode !== this.episode))
    )
      return
    if (!tx && !/^(?:create|update|delete|connect|arrange|reflow|move)_/u.test(result.toolName))
      return
    const affected = new Set(result.affectedIds)
    for (const op of result.transaction?.operations ?? []) {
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
    const after = this.read()
    if (after.id !== this.before.id) return { text: '画布已切换，未核实本轮改动。' }
    // 外部改写、撤回后不再归功于本轮。没有净改动时不从整张画布猜测内容缺口。
    const live = new Set(
      [...this.ids].filter((id) => this.committed.get(id) === after.elements[id]),
    )
    const changes = differences(this.before, after, live)
    const gaps = changes.length ? contentGaps(this.input, after, this.before, live) : []
    if (live.size < this.ids.size) gaps.push('部分对象随后发生变化')
    if (this.ids.size && !changes.length) gaps.push('没有保留可核实的净改动')
    const detail = reply
      .split(/(?<=[。！？?])|\n/u)
      .find(
        (s) =>
          /(?:哪一|哪个|哪些|多少|具体|请提供|请指定|缺少|请明确|which|what amount)/iu.test(s) &&
          !/已(?:经|完成|修改|添加|删除|更新|调整)/u.test(s),
      )
    if (!changes.length && !this.replayed && (this.explicit || this.editing))
      gaps.push('尚未在画布上落实修改')
    if (this.failed) gaps.push('有工具未成功，详见执行记录')
    let repair: string | undefined
    if (
      !this.corrected &&
      !this.failed &&
      !this.replayed &&
      !detail &&
      live.size === this.ids.size &&
      gaps.length &&
      ((this.explicit && !this.ids.size) || changes.length > 0)
    ) {
      this.corrected = true
      repair =
        '请对照当前画布和用户原指令，只在原有授权范围内用画布工具补齐缺项，保留已完成的修改。若信息不足，只明确询问缺少的具体信息。核查项包括' +
        gaps
          .slice(0, 8)
          .map((g) => (g.startsWith('原连线') ? '插入前后的原有连线是否需要改接' : g))
          .join('、')
    }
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
