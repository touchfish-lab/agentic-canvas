// 分句后先排除禁令和咨询，再分别判断哪些请求需要核验、哪些允许零写入补做。
const prohibition =
  /不(?=在(?:图|画布)上|直接落图)|不要|不用|无需|不必|不想|不希望|不需要|勿|不许|不准|不得|不允许|(?<!能)不能|不可|禁止|严禁|(?<!特|识|分|区|级|类)别|\b(?:do not|don't)\b/iu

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
    .split(/[，,。；;！!？?\n]|(?<!不)但是?|而是|另外/u)
    .flatMap((part) => {
      // 「如何做 A 并且做 B」中的两个动作都属于方法咨询。明确的新请求单独处理。
      if (/如何|怎么|怎样|how (?:to|can|do)/iu.test(part) && consultation(part.trim()))
        return part.split(/(?:同时|并且|并)(?=请|帮我)/u)
      return part.split(/同时|并且|并(?=请|帮我|把|在图上|直接落图)/u)
    })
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
    /^(?:我)?(?:只是|只)?(?:想了解|想知道|了解一下|请教|咨询)|(?:的方法|的步骤|怎么做|需要几步|需要几个步骤)(?:是什么|有哪些)?$/u.test(
      subject,
    ) ||
    /如何|怎样|怎么(?:样)?(?:在|修改|调整|添加|删除|理解|用|操作|改|画)|(?:代表什么|是什么意思)(?:呢|吗)?$/u.test(
      subject,
    )
  )
}

// 只接受独立的命令及具体绘制对象，不从正文里搜索孤立的“画”或“图”。
function drawCommand(clause: string) {
  return (
    /^(?:请)?(?:帮我|给我)?(?:再)?(?:画(?:一?[张个条]|出)|绘制|排一张).+(?:图|表|时间轴|决策树)/u.test(
      clause,
    ) || /^(?:please )?draw\s+.+\b(?:diagram|chart|flowchart|map)\b/iu.test(clause)
  )
}

// 后置撤回也生效。局部禁令（如“不要改标题”）仍按分句处理。
function cancelsDrawing(clause: string) {
  return /^(?:请)?(?:暂时|暂|先)?(?:算了|取消|只(?:要|给|提供)(?:文字|建议|方案)|(?:不要|别|不用|无需|禁止|严禁)(?:再)?(?:动手|操作|执行|落图|直接落图|画(?:图)?了?$|(?:改|修改|改动)(?:图|画布)了?$))|\b(?:do not|don't) (?:edit|draw|modify)\b/iu.test(
    clause,
  )
}

export function classifyRequest(input: string) {
  const clauses = requestClauses(input)
  // 禁令出现在操作对象中（如「添加禁止访问的示意」）时仍需核实，但不放宽补做。
  const actionable = clauses.filter(
    (s) =>
      !consultation(s) &&
      (!prohibition.test(s) ||
        /^(?:请|帮我)?(?:在(?:画布|图)上)?(?:加上|添加|标出|画一|绘制|生成)/u.test(s)),
  )
  const cancelled = clauses.some(cancelsDrawing)
  const explicit =
    !cancelled &&
    actionable.some(
      (s) =>
        !prohibition.test(s) &&
        ((drawCommand(s) && !/[?？]/u.test(input)) ||
          /(?:在|到)(?:画布|图)上(?:直接)?(?:改|画|标|补|写|圈出|高亮)|直接落图|落实到(?:画布|图)上/u.test(
            s,
          ) ||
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
  return { explicit, plainText, readOnly, cancelled }
}

export function claimsEdit(text: string) {
  return /已.{0,30}放到|都放到(?!哪)|(?:已|都).{0,30}(?:写入|接入|补上|画出|连好)|已(?:经)?(?:全部|成功|为你|帮你)?(?:完成|修改|改好|改为|改成|更新|删除|添加|画好|连接|调整|落实|创建|新增|插入|补齐)|全部完成|(?:改好|调整好|更新好|画好)了|(?:修改|调整|更新|绘制|编辑)完毕|^(?:完成了?|搞定|done)[！!。.]?$|\b(?:added|updated|deleted|edited|created)\b/iu.test(
    text.trim(),
  )
}

export function isClarification(s: string) {
  // 要求选择具体参数时可以含有「都放到」等动词，不能把完成声明一起复述。
  if (/^(?:请问)?(?:改好|调整好|更新好|画好)了多少[？?]$/u.test(s)) return true
  if (claimsEdit(s) || /已(?:经)?被/u.test(s)) return false
  if (
    /^(?:请问)?(?:要|需要|应该|请|将|把|目标|具体|预算|金额|哪个|哪条|哪些|哪一)/u.test(s) &&
    /哪里|哪[个条些一组]|多少|什么|何时|还是.+/u.test(s) &&
    /金额|预算|日期|时间|位置|节点|卡片|分组|写到|放到|对象|名称/u.test(s) &&
    !/已|完成|搞定|成功|完毕|[。！!]$/u.test(s)
  )
    return true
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

export function amountGaps(input: string, texts: string[]) {
  const gaps = new Set<string>()
  for (const s of requestClauses(input)) {
    if (prohibition.test(s) || consultation(s)) continue
    const target =
      s.match(/(?:把|将)(预算|金额|保险)(?:金额)?(?:调到|改成|改为)\s*[￥¥]?\s*(\d+(?:\.\d+)?)/u) ??
      s.match(/(?:交|缴|增加|新增)(?:年度)?(保险)\s*[￥¥]?\s*(\d+(?:\.\d+)?)/u)
    if (!target || /^(?:万|千|百|%|％)/u.test(s.slice(target.index! + target[0].length).trim()))
      continue
    const key = target[1]!,
      value = target[2]!
    const matched = texts.some((text) =>
      text
        .replace(/(?<=\d),(?=\d{3}(?:\D|$))/gu, '')
        .split(/[\n，,；;。·]/u)
        .some((part) => {
          const index = part.indexOf(key)
          if (index < 0) return false
          const final = part
            .slice(index + key.length)
            .split(/→|改为|改成|调到/u)
            .at(-1)!
          const amount = final.match(/^[^\d-]{0,10}(\d+(?:\.\d+)?)\s*([万千百%％]?)/u)
          return !!amount && !amount[2] && Number(amount[1]) === Number(value)
        }),
    )
    if (!matched) gaps.add((key === '金额' ? '' : key) + '金额 ' + value)
  }
  return [...gaps]
}
