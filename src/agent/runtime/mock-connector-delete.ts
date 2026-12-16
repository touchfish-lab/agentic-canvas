import { elementTypeName } from '../../canvas/elementDisplayName'
import type { CanvasDocument, CanvasElement } from '../../shared/element'

/** 只有明确列出元素后才允许并列「和连线」，单独的「连线」不能匹配到这里。 */
function explicitElementRequest(text: string): DeletionRequest | undefined {
  const command =
    /^(?:请|麻烦)?(?:帮我)?(?:批量)?(?<action>清空|删除|移除|清除)(?:(?:当前|整个)?画布[上中里内]?的?)?(?<selected>(?:当前)?(?:选中|所选|选区内?)的?)?(?<all>(?:全部|所有)的?)?(?:(?:画布)?(?<noun>元素|节点|内容|对象|图形)(?<links>(?:和|与|及|、)(?:连线|连接线))?)?[。！!，,.;；]?$/u.exec(
      text,
    )
  if (!command?.groups) return
  const { action, selected, all, noun, links } = command.groups
  return {
    target: noun === '节点' ? 'nodes' : noun === '图形' ? 'shapes' : 'elements',
    scope: !selected && (action === '清空' || all) ? 'all' : 'context',
    includeConnectors: Boolean(links),
  }
}

export type DeletionRequest = {
  readonly target: 'connectors' | 'elements' | 'nodes' | 'shapes'
  readonly scope: 'all' | 'context'
  readonly includeConnectors?: boolean
  readonly pendingLinks?: true
  readonly subject?: string
}

function matchesNode(el: CanvasElement | undefined, target: 'nodes' | 'shapes'): boolean {
  if (!el || el.sceneId !== undefined) return false
  return target === 'shapes' ? el.type === 'shape' : el.type !== 'connector' && el.type !== 'scene'
}

/** 限定在已经确定的提及、选区或整图范围内。只请求节点时，关联线交由删除工具级联处理。 */
export function matchesDeletionTarget(
  request: DeletionRequest,
  el: CanvasElement | undefined,
  wholeCanvas: boolean,
  elements: CanvasDocument['elements'],
): boolean {
  if (!el || el.sceneId !== undefined) return false
  const { target } = request
  if (target === 'connectors') return el.type === 'connector'
  if (target === 'elements') return !wholeCanvas || el.type !== 'connector'
  if (el.type !== 'connector') return matchesNode(el, target)
  if (!request.includeConnectors) return false
  // 全图并列删除时，已随端点删除的线不重复提交。局部选区外的端点不参与判断。
  return (
    !wholeCanvas ||
    (!matchesNode(elements[el.fromId], target) && !matchesNode(elements[el.toId], target))
  )
}

/** 只跳过方位和图形本身的字。同句「左边的六边形旁边的边」仍有一个真正的边。 */
function mentionsConnectorAlias(text: string): boolean {
  return /[边线]/u.test(text.replace(/[左右上下前后侧里外旁两这那]边|六边形/gu, ''))
}

/** 遇到连线字样时区分删除对象与后续补线操作。未知限定词也要拦住后续的补线分支。 */
export function parseDeletionRequest(instruction: string): DeletionRequest | 'unclear' | undefined {
  const text = instruction.replace(/[^\S\r\n]/gu, '')
  // 「做一份账号删除的时间线」可以建图，「做一下删除时间线标签」不能建图。
  const drawing =
    /^(?:请|麻烦|能否|能不能|可以|能)?(?:帮我|给我|为我)?(?:生成|创建|绘制|制作|新建|画(?!布)|做(?!什么))(?!(?:一下)?(?:删除|清除|移除|清空)(?:时间线|路线图)).*(?:时间线|路线图)/u.test(
      text,
    )
  const deleting = /删|移除|清空|清除|断开/u.test(text)
  if (!deleting && !text.includes('取消')) return undefined

  const elements = explicitElementRequest(text)
  if (elements) return elements

  const command =
    /^(?:请|麻烦)?(?:帮我)?(?:仅|只)?(?:批量)?(?<action>删除|移除|清空|清除|删掉|删)(?:画布[上中]?的?)?(?<selection>(?:当前)?(?:选中|所选|选区内?)的?)?(?<all>(?:全部|所有)的?)?(?:连线|连接线?|连边|箭头|线条|边|线)[。！!，,.;；]?$/u.exec(
      text,
    )
  if (!command?.groups) {
    const shortName =
      deleting && mentionsConnectorAlias(drawing ? text.replace(/时间线|路线图/gu, '') : text)
    const connector =
      /连线|连接|连边|箭头|线条|线段|虚线|实线|曲线|折线|直线|(?:connector|connection|edge|link|arrow|line)s?\b/iu.test(
        text,
      )
    if (!shortName && !connector) return undefined

    // 后半句的补线不能改变前半句的删除范围，仅放行原有的重复节点体检和选区删除。
    const first = text.replace(
      /(?:[，,]?(?:并且?|再|然后|接着|随后)|[，,])(?:补齐|补充)连线[。！!，,.;；]?$/u,
      '',
    )
    if (first !== text) {
      if (/^(?:请|麻烦)?(?:帮我)?清除重复(?:节点|文本|文案)$/u.test(first)) return undefined
      const request = explicitElementRequest(first)
      if (/选中|所选|选区/u.test(first) && request?.scope === 'context') {
        return { ...request, pendingLinks: true }
      }
      const subject = contextDeletionSubject(first)
      if (
        subject &&
        /^(?:当前)?(?:选中|所选|选区)/u.test(subject) &&
        !mentionsConnectorAlias(subject)
      ) {
        return { target: 'elements', scope: 'context', subject, pendingLinks: true }
      }
    }
    return 'unclear'
  }

  const { action, selection, all } = command.groups
  return {
    target: 'connectors',
    scope: !selection && (action === '清空' || all) ? 'all' : 'context',
  }
}

/** 普通删除入口只提取动词后的对象。保留完整限定词，供确定提及、选区后核对。 */
export function contextDeletionSubject(instruction: string): string | undefined {
  const text = instruction.replace(/[^\S\r\n]/gu, '')
  return /^(?:嗨[，,]?)?(?:请|帮我|麻烦){0,2}(?:批量)?(?:删除|移除|清除|清空)([\s\S]*?)[。！!，,.;；]?$/u.exec(
    text,
  )?.[1]
}

/** 方位与数量只能描述现有目标。画布上的具体类型名在提取宾语时已与唯一目标核对。 */
function matchesNoun(el: CanvasElement | undefined, noun: string): boolean {
  if (!el) return false
  if (noun === '元素') return true
  if (noun === '节点') return matchesNode(el, 'nodes')
  if (noun === '图形' || noun === '卡片' || noun === '便签') return matchesNode(el, 'shapes')
  if (noun === '圆形') return el.type === 'shape' && el.shapeKind === 'circle'
  if (noun === '方块') return el.type === 'shape' && el.shapeKind === 'rectangle'
  return el.type !== 'connector'
}

/** 只允许指向元素本身的完整表达。「选中节点之间的关系」不能被截成「选中节点」。 */
export function allowsContextDeletion(
  subject: string,
  targets: readonly (CanvasElement | undefined)[],
): boolean {
  const object = subject.replace(/^(?:当前)?(?:选中|所选|已选中?|选区内?)的?/u, '')
  if (/^(?:这些|那些|它们)?$/u.test(object)) return true
  if (/^(?:它|这个|那个)$/u.test(object)) return targets.length === 1
  const only = targets.length === 1 ? targets[0] : undefined
  const type = only && elementTypeName(only)
  const noun =
    /(?:元素|节点|卡片|便签|对象|图形|圆形|方块)$/u.exec(object)?.[0] ??
    (only?.type === 'text' && object.endsWith('文本框') ? '文本框' : undefined) ??
    (type && object.endsWith(type) ? type : undefined)
  if (!noun || !targets.every((el) => matchesNoun(el, noun))) return false
  const qualifier = object.slice(0, -noun.length)
  if (/^(?:这些|那些)?$/u.test(qualifier)) return true
  if (
    /^(?:(?:[左右上下前后侧里外旁这那]边|[左右][上下]角|[左右]侧|[上下]方|中间)的?)?(?:第(?:[一二三四五六七八九十]+|[1-9]\d*)[个张块枚]|[这那]?一?[个张块枚])?$/u.test(
      qualifier,
    )
  ) {
    return only !== undefined
  }

  // 如「这两个废弃草稿节点」，数量和名称都应与当前目标一致，不按名称搜索整图。
  const named = /^[这那]([一两二三四五六七八九十]|[1-9]\d*)[个张块枚](.*)$/u.exec(qualifier)
  if (!named) return false
  const count = named[1]!.replace('两', '二')
  const name = named[2]!
  const expected = Number(count) || '一二三四五六七八九十'.indexOf(count) + 1
  return (
    targets.length === expected &&
    targets.every(
      (el) =>
        (el?.type === 'shape' || el?.type === 'text') && el.text.replace(/\s/gu, '').includes(name),
    )
  )
}
