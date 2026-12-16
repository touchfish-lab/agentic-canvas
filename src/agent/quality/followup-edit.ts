import type { CanvasDocument } from '../../shared/element'
import type { ToolCall } from '../../shared/tool-protocol'
import { instructionWithoutReference } from '../referenceAttachment'

const time = /(?:^|(?<=\s|(?:周|星期)[一二三四五六日天]))([01]?\d|2[0-3])[:：]([0-5]\d)/u
const weekday = /(?:周|星期)([一二三四五六日天])/u
const price = /(?:人均|每人|[¥￥])[^\d\n]{0,8}\d|\d\s*(?:元|块)\s*[/／一]人/u

/** 优先匹配原活动的完整名称，口语多了形容词时逐步缩短到至少两个字。 */
function findActivity(doc: CanvasDocument, subject: string) {
  const day = subject.match(weekday)?.[1]?.replace('天', '日')
  const evening = /晚上|傍晚|晚餐|晚饭/u.test(subject)
  const candidates = Object.values(doc.elements).flatMap((node) => {
    if (node.type !== 'shape' && node.type !== 'text') return []
    const clock = node.text.match(time)
    if (!clock || (evening && Number(clock[1]) < 17)) return []
    const date = node.text.match(weekday)?.[1]?.replace('天', '日')
    if (day && date && day !== date) return []
    return [node]
  })
  const name = subject.trim().replace(/[」』”]$/u, '')
  for (let i = 0; i <= name.length - 2; i++) {
    const matched = candidates.filter((node) => node.text.includes(name.slice(i)))
    if (matched.length) return matched
  }
  return []
}

/** 只在指令明确命中唯一泳道列头时约束追加，保留自由布局的建图方式。 */
function checkStage(prompt: string, before: CanvasDocument, call: ToolCall) {
  const elements = Object.values(before.elements).filter((node) => !node.sceneId)
  const headings = elements
    .filter((node) => node.type === 'text')
    .filter((node) => {
      const title = node.text.replace(/^[①-⑳\d.、\s]+/u, '').trim()
      return title.length >= 2 && prompt.includes(title)
    })
  if (headings.length !== 1) return
  const heading = headings[0]!
  const cards = elements.filter((node) => node.type === 'shape')
  const column = cards.filter(
    (node) =>
      node.position.x === heading.position.x &&
      node.position.y > heading.position.y &&
      cards.some(
        (other) => other.position.y === node.position.y && other.position.x < node.position.x,
      ),
  )
  if (column.length < 2) return
  const rows = new Map(column.map((node) => [node.id, node.text.slice(0, 20)]))
  if (
    call.input.insertMode === 'swimlane' &&
    Array.isArray(call.input.elements) &&
    call.input.elements.every((item) => rows.has(item?.anchorId))
  )
    return
  return (
    '请在「' +
    heading.text +
    '」原列展开，传 insertMode="swimlane"，整批提交各层详情，每项的 anchorId 按所在行选择：' +
    [...rows].map(([id, text]) => id + '（' + text + '）').join('、')
  )
}

/** 按轮初快照定位，保留模型自纠前的名称、日期和卡片 ID。 */
export function checkFollowupEdit(input: string, before: CanvasDocument, call: ToolCall) {
  const prompt = instructionWithoutReference(input)
  if (call.toolName === 'create_elements' && prompt.includes('泳道') && /展开|细化/u.test(prompt))
    return checkStage(prompt, before, call)
  if (
    call.toolName === 'create_elements' &&
    /圈出.{0,12}(?:选哪|推荐|最终选择)/u.test(prompt) &&
    !/另外|新建|另画|另加/u.test(prompt) &&
    Object.values(before.elements).some((n) => n.type === 'shape')
  ) {
    return '请直接在原候选卡片上圈出选择。使用 update_elements，highlightPath 传候选卡片 ID，updates 可传空数组。'
  }
  if (!/(?:人均|每人|每顿.{0,5}多少钱)/u.test(prompt)) return
  const subject = prompt.match(/(?:把|将)([^，。；\n]{2,40}?)(?:替换|换|改)(?:成|为)/u)?.[1]
  if (!subject) return
  const targets = findActivity(before, subject)
  if (targets.length === 0) return
  const { toolName, input: args } = call
  if (
    toolName === 'delete_elements' &&
    Array.isArray(args.elementIds) &&
    !/删除|删掉|去掉|移除/u.test(prompt)
  ) {
    const removingActivity = args.elementIds.some((id) => {
      const node = before.elements[id]
      return (node?.type === 'shape' || node?.type === 'text') && time.test(node.text)
    })
    if (removingActivity) return '请保留原行程卡片，用 update_elements 原位替换餐次并标注人均价格。'
  }
  if (
    toolName === 'create_elements' &&
    Array.isArray(args.elements) &&
    args.elements.some((item) => price.test(item?.text))
  ) {
    return '请把人均价格与餐次写在同一张原卡片上，用 update_elements 更新各餐次，保留原行程时间。'
  }
  if (toolName !== 'update_elements' || !Array.isArray(args.updates)) return
  for (const update of args.updates) {
    if (typeof update?.text !== 'string') continue
    const original = before.elements[update.elementId]
    if (original?.type !== 'shape' && original?.type !== 'text') continue
    const clock = original.text.match(time)?.[0].trim()
    if (!clock) continue
    if (targets.length !== 1) return '多张行程卡片符合替换条件，请先向用户确认具体日期或时段。'
    const target = targets[0]!
    const hint =
      '请核对目标「' +
      target.text.split('\n')[0] +
      '」的 ID ' +
      target.id +
      '，其余餐次只补充人均费用。'
    if (!update.text.includes(clock) && !/改时间|改到|提前到|推迟到|延后到/u.test(prompt))
      return '原行程的时刻与本次写入不符，整批未写入。' + hint
    if (original.id === target.id) {
      if (!price.test(update.text))
        return '请把有依据的人均费用写在原餐次卡片上，缺少依据时先查询或询问用户。' + hint
    } else {
      // 日期标题可能错位，按卡片自身的时刻和活动核对，避免把下一天的景点替换成餐馆。
      const afterTime = original.text.slice(original.text.indexOf(clock) + clock.length).trim()
      const title = afterTime.split('\n')[0]!.trim()
      if (title && !update.text.includes(title))
        return '将覆盖其他行程「' + title + '」，整批未写入。' + hint
    }
  }
}
