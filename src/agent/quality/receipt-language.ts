// 分句后先排除禁令和咨询，再分别判断哪些请求需要核验、哪些允许零写入补做。
const prohibition =
  /不(?=在(?:图|画布)上|直接落图|重排|重新(?:排版|布局|排列))|不要|不用|无需|不必|不想|不希望|不需要|勿|不许|不准|不得|不允许|(?<!能)不能|不可|禁止|严禁|(?<!特|识|分|区|级|类)别|\b(?:do not|don't)\b/iu

// 引号和附件中的措辞不产生约束。只认指令分句里的配置编辑或明确的重排禁令。
const configEdit =
  /^(?:(?:只|仅)(?:需要?|要|能|允许|想|限)?)?\s*(?:修改|更新|编辑|调整|更改|改动?|保存)\s*(?:(?:当前|已有|这个|该|原有)?(?:场景|导图|思维导图|时间轴|scene)\s*的?)?\s*(?:配置|规格|(?:scene)?spec)(?!表|文件|节点|卡片|清单|说明)/iu

const reflowAction =
  /^(?:自动|直接|擅自|调用|使用)?\s*(?:重排|重新(?:排版|布局|排列)|reflow(?:_scene)?\b)/iu

function bansReflow(clause: Clause) {
  if (clause.kind !== 'forbid') return false
  if (clause.protect) return /^(?:(?:场景|导图|画布)的?)?(?:布局|排版)$/u.test(clause.subject)
  const action = clause.subject.replace(
    /^(?:对|把|将)(?:当前|已有|现有|这个|这张|原有|整个|该)?(?:场景|画布|思维导图|导图|时间轴|原图|图面)(?:进行)?\s*/u,
    '',
  )
  return reflowAction.test(action)
}

// 连接词只有在左侧已有独立谓语时才结束禁令。方法咨询中的并列动作仍然受咨询约束。
const method = /如何|怎么|怎样|how (?:to|can|do)/iu
const joins = /另外|同时|并且|并(?=请|帮我|把|在图上|直接落图)/gu
function splitActions(part: string) {
  const actions: string[] = []
  let start = 0
  for (const join of part.matchAll(joins)) {
    const left = part.slice(start, join.index).trim()
    const right = part.slice(join.index + join[0].length).trimStart()
    if (
      method.test(left) &&
      consultation(left) &&
      !right.startsWith('请') &&
      !right.startsWith('帮我')
    )
      continue
    // 否定词尚未绑定动作时，连接词仍在同一禁令内。
    if (prohibition.test(left) && !deniedAction(left).verb) continue
    actions.push(left)
    start = join[0] === '另外' ? join.index : join.index + join[0].length
  }
  actions.push(part.slice(start).trim())
  return actions.flatMap((action) => {
    const denial = action.match(prohibition)
    if (!denial?.index) return [action]
    const prefix = action.slice(0, denial.index).trim()
    // 局部限制可紧随编辑谓语。必须先有一项独立任务，单独的前缀不能变成命令。
    if (!prefix || consultation(prefix) || requiresConfirmation(action)) return [action]
    const first = classifyClause(prefix, false)
    if (
      first.kind !== 'command' &&
      !(first.kind === 'edit' && (instruction.test(prefix) || configEdit.test(first.subject)))
    )
      return [action]
    return [prefix, action.slice(denial.index)]
  })
}

function requestClauses(input: string) {
  const intent = input
    .replace(/「[^」]*」|『[^』]*』|“[^”]*”|"[^"]*"/gu, '内容')
    .replace(/不要只(?:给)?建议|无需(?:再)?问(?:我)?确认|不用(?:再)?确认/gu, '')
    .replace(/(?<=\d),(?=\d{3}(?:\D|$))/gu, '')

  return intent
    .split(/[，,。；;！!？?\n]|(?<!不)但是?|而是/u)
    .flatMap(splitActions)
    .filter(Boolean)
}

function consultation(clause: string) {
  const subject = subjectOf(clause)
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

// 语言层只负责把输入归入一种请求。后续是否可以重试、提交、结算由轮次状态决定。
export type ReceiptIntent =
  'hold' | 'query' | 'guidance' | 'append' | 'revision' | 'command' | 'edit' | 'conversation'

function subjectOf(clause: string) {
  return clause.replace(/^(?:并)?(?:请问|请)?(?:能不能|能否|可以|能)?(?:帮我|给我)?/u, '')
}

const canvasTerm =
  /画|图|白板|卡片|分支|节点|便签|元素|连线|流程|布局|矩阵|清单|排布|标成|连到|转成|整理|改一下|加进|上色|排一张|\b(?:canvas|draw|diagram)\b/iu
const instruction =
  /^(?:把|将)|加上|添加|新增|增加|插入|删除|调整|修改|重连|替换|改接|改为|改成|改出来|补上|补充|补全|挪到|只留|精简|换成|顺延|汇报线|重新理顺|统一样式|加进|转成|排一张|标成重点|标出|标红|调到|连起来|统一成同一种样式|绘制|生成|画一|画个|(?:帮我|给我|请)画|\b(?:add|insert|delete|replace|move|reconnect)\b/iu

type Clause =
  | { kind: 'wait' | 'protect' | 'query' | 'guidance' | 'description' }
  | { kind: 'forbid'; subject: string; protect?: boolean }
  | { kind: 'command'; subject: string; separate?: boolean }
  | { kind: 'edit'; subject: string; revision?: boolean; implicit?: boolean }

// 否定约束作用于对象。没有局部对象时禁止整轮提交，不能从另外一句推断已获同意。
const modifiers = [
  '再',
  '又',
  '去',
  '擅自',
  '帮我',
  '另外',
  '同时',
  '并且',
  '在图上',
  '在画布上',
  '直接',
]
function deniedAction(body: string) {
  const denial = body.match(prohibition)!
  let action = body.slice(denial.index! + denial[0].length).trim()
  // 把修饰成分与动作分开解析。同一结果同时决定能否切分，以及哪个对象受到保护。
  while (action) {
    const modifier = modifiers.find((token) => action.startsWith(token))
    if (!modifier) break
    action = action.slice(modifier.length).trimStart()
  }
  const verb = [
    '修改',
    '改动',
    '改',
    '移动',
    '动手',
    '动',
    '删除',
    '编辑',
    '画图',
    '画',
    '落图',
    '执行',
    '操作',
    'edit',
    'draw',
    'modify',
  ].find((v) => action.toLowerCase().startsWith(v))
  return {
    verb,
    subject: action
      .slice(verb?.length ?? 0)
      .replace(/了$/u, '')
      .trim(),
  }
}

function restriction(body: string): Clause {
  const { verb, subject } = deniedAction(body)
  if (!verb || (verb === '执行' && reflowAction.test(subject))) return { kind: 'forbid', subject }
  if (['改', '修改', '改动'].includes(verb) && ['图', '原图', '旧图', '出来'].includes(subject))
    return { kind: 'protect' }
  if (
    !subject ||
    ['图', '画布', '白板'].includes(subject) ||
    ['执行', '操作', 'edit', 'draw', 'modify'].includes(verb)
  )
    return { kind: 'wait' }
  return { kind: 'forbid', subject, protect: true }
}

// 仅识别作用在当前请求上的条件，引用内容已在分句时移除。
function requiresConfirmation(body: string) {
  const gates = ['确认', '同意', '审核', '批准', '许可']
  const conditional = [
    '等我',
    '待我',
    '我说',
    '经过我',
    '让我',
    '向我',
    '给我',
    '先',
    '之后',
    '后再',
    '之前',
    '前先',
  ]
  return (
    body.startsWith('等我') ||
    body.startsWith('待我') ||
    (body.includes('我说') && body.includes('再')) ||
    (gates.some((g) => body.includes(g)) && conditional.some((c) => body.includes(c)))
  )
}

function classifyClause(raw: string, question: boolean): Clause {
  const separate = raw.startsWith('另外')
  const clause = separate ? raw.slice('另外'.length).trim() : raw
  const body = subjectOf(clause)
  if (requiresConfirmation(body)) return { kind: 'wait' }
  if (consultation(clause) || body.startsWith('先告诉我'))
    return { kind: method.test(body) ? 'guidance' : 'query' }
  if (prohibition.test(body)) {
    // 禁令是要绘制的内容时仍核验，不能仅凭它发起补写。
    if (/^(?:在(?:画布|图)上)?(?:加上|添加|标出|画一|绘制|生成)/u.test(body))
      return { kind: 'edit', subject: body }
    return restriction(body)
  }
  const head = body.replace(/^(?:暂时|暂|先)/u, '')
  if (configEdit.test(head)) return { kind: 'edit', subject: head }
  // 取消一个明确的标记是局部编辑，不能据此取消同轮的另一项独立请求。
  if (head.startsWith('取消') && ['标注', '高亮', '标记'].some((object) => head.endsWith(object)))
    return { kind: 'edit', subject: head.slice(2) }
  if (
    ['取消', '算了', '暂停', '停止', '只要文字', '只给建议', '只给方案'].some((word) =>
      head.startsWith(word),
    )
  )
    return { kind: 'wait' }
  const placement = body.match(
    /^(?:在(?:画布|图)上(?:直接)?(?:改|画|标|补|写|圈出|高亮)|直接落图|落实到(?:画布|图)上)/u,
  )
  if (placement) {
    if (clause.startsWith('请问')) return { kind: 'query' }
    const subject = body.slice(placement[0].length)
    if (['什么', '几步', '是否', '为什么', '需要', '之前'].some((key) => subject.includes(key)))
      return { kind: 'query' }
    return { kind: subject.endsWith('吗') || subject.endsWith('呢') ? 'edit' : 'command', subject }
  }
  if (!question && separate && drawCommand(body.startsWith('生成') ? '绘制' + body.slice(2) : body))
    return { kind: 'command', subject: body, separate: true }
  if (!question && (drawCommand(clause) || /^把.+(?:调到|改成|改为)\s*\d+\s*(?:元)?$/u.test(body)))
    return { kind: 'command', subject: body }
  if (instruction.test(body)) {
    // 既有内容的修订要有独立的内容缺口作佐证，不能只凭动词要求模型重做。
    const revision =
      !question &&
      ['只留', '精简', '补全', '补充', '新增', '插入', '挪到', '调到'].some((action) =>
        body.includes(action),
      )
    return { kind: 'edit', subject: body, revision }
  }
  if (
    /谁|哪(?:个|条|些|里|一)|是啥|什么含义|有何作用|有什么|有哪些|有几|有多少|是什么|为什么|在哪里|怎么用|代表什么/u.test(
      body,
    )
  )
    return { kind: 'query' }
  // 仅提及画布对象也需要核验回执，但不能据此推断另有写入目标。
  return canvasTerm.test(body)
    ? { kind: 'edit', subject: body, implicit: true }
    : { kind: 'description' }
}

// 只把紧接配置编辑或独立成句的重排动作视为授权，不能从“等需要时再重排”中截取动词。
function requestsReflow(part: string) {
  if (prohibition.test(part) || consultation(part) || requiresConfirmation(part)) return false
  const step = part
    .replace(/^(?:请)?(?:帮我|给我)?(?:先)?/u, '')
    .replace(configEdit, '')
    .trimStart()
    .replace(/^(?:然后|之后|并且|并|再)?\s*(?:请)?(?:帮我|给我)?/u, '')
  const action = step.match(reflowAction)
  if (!action) return false
  return /^(?:一下)?(?:(?:当前|这个|该|整张)?(?:场景|画布|思维导图|导图|时间轴|图面))?(?:吧)?$/u.test(
    step.slice(action[0].length).trim(),
  )
}

export function planRequest(input: string) {
  const question = /[?？]/u.test(input)
  const raw = requestClauses(input)
  const clauses = raw.map((s) => classifyClause(s, question))
  const protectedSubjects = clauses.flatMap((c) =>
    c.kind === 'forbid' && c.protect && c.subject ? [c.subject] : [],
  )
  const edits = clauses.filter((c) => c.kind === 'edit' || c.kind === 'command')
  const editsConfig = edits.some((c) => configEdit.test(c.subject))
  const independentEdit = edits.some((c) => {
    if (configEdit.test(c.subject)) return false
    if (c.kind === 'command') return true
    // “把图面保持不变”等分句也能命中宽泛的编辑动词，不能借此扩大配置授权。
    return !c.implicit && !/(?:保持|维持).*(?:不变|原样|原状)/u.test(c.subject)
  })
  // “先只改配置，然后重排”限定的是第一步。引用、咨询和等待确认均不能授权下一步。
  const limited = clauses.findIndex(
    (c) => c.kind === 'edit' && /^[只仅]/u.test(c.subject) && configEdit.test(c.subject),
  )
  const explicitReflow = limited >= 0 && !question && raw.slice(limited).some(requestsReflow)
  const forbidReflow = clauses.some(bansReflow) || (limited >= 0 && !explicitReflow)
  return {
    intent: resolveIntent(clauses),
    protectedSubjects,
    forbidReflow,
    editsConfig,
    restrictToConfig: limited >= 0 && !explicitReflow && !independentEdit,
    independentEdit,
    onlyReflowBan: forbidReflow && clauses.every(bansReflow),
  }
}

export function classifyRequest(input: string) {
  return planRequest(input).intent
}

function resolveIntent(clauses: Clause[]): ReceiptIntent {
  const edits = clauses.filter((c) => c.kind === 'command' || c.kind === 'edit')
  const bans = clauses.filter((c) => c.kind === 'forbid')
  const waiting = clauses.some((c) => c.kind === 'wait')
  const query = clauses.some((c) => c.kind === 'query' || c.kind === 'guidance')
  const protect = clauses.some((c) => c.kind === 'protect')
  if (!edits.length && clauses.some((c) => c.kind === 'guidance')) return 'guidance'
  if (!edits.length) return query || protect || waiting || bans.length ? 'query' : 'conversation'
  const conflicts = bans.some((b) => b.subject && edits.some((e) => e.subject.includes(b.subject)))
  if (waiting || conflicts) return 'hold'
  if (protect) return edits.every((c) => c.kind === 'command' && c.separate) ? 'append' : 'hold'
  if (edits.some((c) => c.kind === 'command')) return 'command'
  if (!query && edits.some((c) => c.kind === 'edit' && c.revision)) return 'revision'
  return 'edit'
}

export function claimsEdit(text: string) {
  return text.split(/[，,。！？!?\n]/u).some((part) => {
    const clause = part.trim()
    // 独立的只读状态不能掩盖同一回复里另一句的改图声明。
    if (['查询', '检索', '分析'].some((task) => clause === task + '已完成')) return false
    return claimsAction(clause)
  })
}

function claimsAction(text: string) {
  return /已.{0,30}放到|都放到(?!哪)|(?:已|都).{0,30}(?:写入|接入|补上|画出|连好)|已(?:经)?(?:全部|成功|为你|帮你)?(?:完成|修改|改好|改为|改成|更新|删除|添加|画好|连接|调整|落实|创建|新增|插入|补齐)|全部完成|(?:改好|调整好|更新好|画好)了|(?:修改|调整|更新|绘制|编辑)完毕|^(?:完成了?|搞定|done)[！!。.]?$|\b(?:added|updated|deleted|edited|created)\b/iu.test(
    text.trim(),
  )
}

const clarificationPrefix = /^请(?:问|告诉我|确认|提供|补充|说明|给出|指定|明确)[，,。]?$/u

// “项目什么时候完成？”问的是时间。已然声明由 isClarification 单独排除。
function dateQuestion(s: string) {
  if (!/[？?]$/u.test(s)) return false
  if (
    /哪[天日年月]|几[年月日号点]|何[时日年月]|什么时候|什么(?:日期|时间)|(?:日期|时间)是/u.test(s)
  )
    return true
  // 模型给出了候选日期，仍需等用户确认。
  return (
    /日期|时间|[今明后]天|\d{1,2}月\d{1,2}[日号]|\d{4}[-/]\d{1,2}[-/]\d{1,2}/u.test(s) &&
    /(?:吗|么|可否|合适|可以|行)[？?]$/u.test(s)
  )
}

// 人数矛盾时不转述未经证实的增减方向，独立的时间、金额、位置等问题仍需用户回答。
export function independentQuestion(s: string) {
  if (
    /人数|名额|员工|[增减裁删]|移除|调离|调出|缩编|人[？?]|[\d零一二两三四五六七八九十百千万几多]\s*[个名位]?\s*人/u.test(
      s,
    )
  )
    return false
  return (
    dateQuestion(s) ||
    /^(?:请问|请确认)?(?:项目)?(?:预算|金额|时间|日期|位置|开始日期|截止日期)(?:是|要|改|定|放|设|为|在|应|有)/u.test(
      s,
    )
  )
}

export function isClarification(s: string) {
  // 回执按逗号切句，单独的引导语不能抢占后面的具体问题。
  if (clarificationPrefix.test(s)) return false
  // 要求选择具体参数时可以含有「都放到」等动词，不能把完成声明一起复述。
  const question = s.endsWith('？') || s.endsWith('?')
  if (question) {
    const stem = s.slice(0, -1).replace(/^请问/u, '')
    const quantity = ['多少', '几个', '几张', '几项', '几条']
    if (
      quantity.some((q) => ['改好', '调整好', '更新好', '画好'].some((v) => stem === v + '了' + q))
    )
      return true
    // 决策的宾语是尚未指定的目的地，和已执行的动作分开。
    if (stem.startsWith('已决定')) s = stem.slice('已决定'.length) + '？'
  }
  if (s.includes('已') || claimsEdit(s)) return false
  if (dateQuestion(s)) return true
  // 具体的参数疑问独立成句即可，不依赖前一个分句的引导语。
  if (question && /哪|几[个位名人张项条组]|谁|何人|多少|什么|还是.+|which|what amount/iu.test(s))
    return true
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
  return /请(?:给出|告诉|补充|提供|指定|明确).{2,}/u.test(s)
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
