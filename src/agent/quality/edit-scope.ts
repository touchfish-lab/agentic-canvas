import { instructionWithoutReference } from '../referenceAttachment'

/** 选区与手动引用可并存，限定局部修改时优先使用手动点名的目标。 */
export function editScope(
  prompt: string,
): 'unrestricted' | 'references' | 'mentions' | 'selection' {
  // 标签和附件中的指令词不代表本轮意图。
  const request = instructionWithoutReference(prompt).replace(
    /^针对元素\s+(?:[^「：:]|「[^」]*」)*[：:]\s*/u,
    '',
  )
  const local =
    /(?<!不)(?:只|仅)(?:需要?|要|想|能|允许|限于?|可以)?\s*(?:改|动|针对|对|给|在|调整|修改|更改|更新|替换|重命名|补|增|新建|新增|添加|扩展|展开|处理|编辑|操作|优化|将|把|为|删除|移动|涉及|影响|限于?|这|提及|@)|就改这|局部(?:修改|编辑)|\bonly\s+(?:edit|change|modify|update|touch|expand)\b/iu.test(
      request,
    )
  const protect =
    /(?:不(?:要|能|可|许|得)?|别|禁止|勿)(?:再|去)?(?:动|碰|改|影响|触碰|移动|调整|修改|变更|挪)|(?:其他|其它|其余|别的|无关).{0,12}(?:不变|保持原|原样|保留)/u.test(
      request,
    )
  if (!local && !protect) return 'unrestricted'

  // “不用重排全图”“别动选区”只表达保护范围，不能从中授予额外写权限。
  const targets = request
    .replace(
      /(?:选区|选中|框选|@|提及|点名|手动引用)\s*的?(?:元素|节点|卡片)?(?:请)?(?:不动|别动|不要动|不变|保持原样|保持不变|(?:仅|只)?(?:作为|用作|供)参考)/gu,
      '',
    )
    .replace(/(?:不用|无需|不要|不能|别动|别改|禁止|勿)[^，,。；;\n]*/gu, '')
  const whole =
    /(?:整理|改动?|修改|更新|对齐|排版|重排|应用到)(?:整个画布|(?:全部|所有)(?:元素|节点|卡片|图形)|全图|全局|整张图)|(?:全图|整张图|整个画布|所有元素)(?:统一|一起|重新|都)?(?:整理|修改|更新|对齐|排版|重排)/u.test(
      targets,
    )
  if (whole && !protect) return 'unrestricted'
  const manual = /@|提及|点名|手动引用|\bmentioned\b/iu.test(targets)
  const selected = /选区|选中|框选|\bselect(?:ion|ed)\b/iu.test(targets)
  if (selected && manual) return 'references'
  if (selected) return 'selection'
  // 选择 @ 候选后触发词会从正文移除，“只针对这两个节点”仍指向手动标签。
  return 'mentions'
}
