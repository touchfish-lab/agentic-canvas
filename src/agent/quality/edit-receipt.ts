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
  const texts = all.flatMap((el) => (el.type === 'shape' || el.type === 'text' ? [el.text] : []))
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
    for (const tense of ['一般过去时', '现在完成时', '过去完成时']) {
      if (
        !texts.some(
          (t) =>
            t.includes(tense) &&
            /\b[A-Za-z]+(?:[ ,']+[A-Za-z]+){2,}[.!?]/u.test(t) &&
            /[\u4e00-\u9fff]{3}/u.test(t.replace(tense, '')),
        )
      )
        gaps.push(tense + '的中英短例句')
    }
    const note = texts.find((t) => /口诀|一句话记/u.test(t))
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
    if (count && sum && sum !== count)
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
  private corrected = false
  private readonly input: string
  private readonly before: CanvasDocument
  private readonly explicit: boolean
  private readonly editing: boolean
  constructor(
    input: string,
    private readonly read: () => CanvasDocument,
  ) {
    this.input = instructionWithoutReference(input)
    this.before = read()
    const question =
      /如何|怎么(?:样)?在|教程|能否|可以吗|只(?:说|分析|解释|建议)|不要|无需|别改|do not|how (?:to|can|do)/iu.test(
        this.input,
      )
    this.editing =
      !question &&
      Object.keys(this.before.elements).length > 0 &&
      /^(?:请|帮我)?(?:添加|新增|插入|删除|调整|修改|重连|替换|add |insert |delete |replace )/iu.test(
        this.input.trim(),
      )
    this.explicit =
      !question && /(?:在|到)(?:画布|图)上(?:直接)?(?:改|画|标|补|写)|直接落图/u.test(this.input)
  }
  get verify() {
    return this.explicit || this.editing || this.ids.size > 0 || this.failed
  }
  record(result: ToolExecutionResult) {
    if (!result.ok) {
      if (!/search|read|inspect|list|analyze|get_/u.test(result.toolName)) this.failed = true
      return
    }
    for (const op of result.transaction?.operations ?? []) {
      const id = op.kind === 'create' ? op.element.id : op.elementId
      if (typeof id === 'string') this.ids.add(id)
    }
  }
  finish(reply: string) {
    const after = this.read()
    if (after.id !== this.before.id) return { text: '画布已切换，未核实本轮改动。' }
    const changes = differences(this.before, after, this.ids)
    const gaps = contentGaps(this.input, after, this.before, this.ids)
    if (this.ids.size && !changes.length) gaps.push('没有保留可核实的净改动')
    const needsDetail =
      !changes.length &&
      /(?:哪一|哪个|哪些|多少|具体|请提供|请指定|缺少|which|what amount).*[?？]/iu.test(reply) &&
      !/已(?:完成|修改|删除|更新)/u.test(reply)
    if (!changes.length && (this.explicit || this.editing)) gaps.push('尚未在画布上落实修改')
    if (
      !this.corrected &&
      !this.failed &&
      !needsDetail &&
      (this.explicit || changes.length > 0) &&
      gaps.length &&
      (changes.length || !this.ids.size) &&
      !/不要|无需|只说|只解释|do not/iu.test(this.input)
    ) {
      this.corrected = true
      return {
        repair:
          '请对照当前画布和用户原指令，只在原有授权范围内用画布工具补齐缺项，保留已完成的修改。若信息不足，只明确询问缺少的具体信息。核查项包括' +
          gaps
            .slice(0, 8)
            .map((g) => (g.startsWith('原连线') ? '插入前后的原有连线是否需要改接' : g))
            .join('、'),
      }
    }
    if (this.failed) gaps.push('有工具未成功，详见执行记录')
    const clarification =
      !changes.length &&
      /[?？]/u.test(reply) &&
      !/已(?:经|完成|修改|添加|删除|更新|调整)/u.test(reply)
        ? '\n' + reply
        : ''
    const summary = changes.length
      ? '本轮实际改动\n' +
        changes
          .slice(0, 16)
          .map((c) => '• ' + c)
          .join('\n') +
        (changes.length > 16 ? '\n另有 ' + (changes.length - 16) + ' 项，详见执行记录。' : '')
      : '本轮未改变画布。'
    return {
      text:
        summary +
        (gaps.length ? '\n未完成或未核实的项目包括' + gaps.join('、') + '。' : '') +
        clarification,
    }
  }
}
