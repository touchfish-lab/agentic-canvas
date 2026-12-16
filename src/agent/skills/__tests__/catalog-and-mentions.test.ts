/**
 * 画布技能目录、内联触发器识别与 ContextBuilder `@` 提及注入单元测试。
 */

import { describe, expect, it } from 'vitest'
import { createCanvasStore } from '../../../canvas/store'
import {
  buildShapeElement,
  buildTextElement,
  buildUserCreateTransaction,
} from '../../../canvas/interactions/userTransactions'
import { buildCanvasContext } from '../../context/build'
import { renderCanvasContext, toPromptPayload } from '../../context/render'
import { detectInlineTrigger, stripInlineTrigger } from '../../panel/contextTrigger'
import {
  CANVAS_SKILLS,
  composePromptWithContext,
  filterCanvasSkills,
  findCanvasSkill,
} from '../catalog'

describe('Canvas Skills 目录与内联触发器', () => {
  it('提供 5 项结构化技能，支持按命令/名称/描述检索', () => {
    expect(CANVAS_SKILLS).toHaveLength(5)
    expect(findCanvasSkill('audit-and-fix')?.command).toBe('audit')
    expect(findCanvasSkill('missing')).toBeUndefined()

    expect(filterCanvasSkills('audit').map((s) => s.id)).toEqual(['audit-and-fix'])
    expect(filterCanvasSkills('排布').map((s) => s.id)).toEqual(['tidy-layout'])
    expect(filterCanvasSkills('')).toHaveLength(5)
  })

  it('composePromptWithContext 正确组合技能、@ 提及元素与自然语言', () => {
    const skill = findCanvasSkill('audit-and-fix')!
    const mention = { id: 'el-gw', label: '网关节点', type: 'shape' }

    expect(composePromptWithContext({ text: '', skill })).toBe(skill.defaultPrompt)
    expect(composePromptWithContext({ text: '只检查左侧分支', skill })).toBe(
      `${skill.promptPrefix}只检查左侧分支`,
    )
    // @ 提及只写元素的可读名称，不回显元素 ID（issue #149）：这段文本会作为用户消息显示在对话里，
    // 元素 ID 由 ContextBuilder 经 mentionedIds 结构化注入 <canvas_context>
    expect(
      composePromptWithContext({
        text: '把字体改大',
        mentionedElements: [mention],
      }),
    ).toBe('针对元素 网关节点：把字体改大')
    expect(
      composePromptWithContext({
        text: '',
        mentionedElements: [mention],
      }),
    ).toBe('针对元素 网关节点：请解释这些选中/提及元素的内容与结构')
  })

  it('技能与引用只加前缀，多行代码保留缩进，普通单行指令仍去掉两端空白', () => {
    const skill = findCanvasSkill('audit-and-fix')!
    const code = '    start()\n\n\tcomplete()  \n'
    expect(
      composePromptWithContext({
        text: code,
        skill,
        mentionedElements: [{ id: 'n', label: '网关', type: 'shape' }],
      }),
    ).toBe('针对元素 网关：' + skill.promptPrefix + code)
    expect(composePromptWithContext({ text: '  普通输入  ' })).toBe('普通输入')
    expect(composePromptWithContext({ text: ' \n\t\n', skill })).toBe(skill.defaultPrompt)
  })

  it('带 @ 提及的指令不含元素 ID，界面传入的名称也不再被二次加引号', () => {
    const mentions = [
      { id: 'el-id-order', label: '矩形「用户指令」', type: 'shape' },
      { id: 'el-id-title', label: '文本「标题」', type: 'text' },
    ]
    const composed = composePromptWithContext({
      text: '补充两个关联节点',
      mentionedElements: mentions,
    })

    expect(composed).toBe('针对元素 矩形「用户指令」、文本「标题」：补充两个关联节点')
    expect(composed).not.toContain('el-id-')
    // 名称里已经带「」，不再嵌套一层
    expect(composed).not.toContain('「矩形「')
    expect(composed).not.toContain('」」')
  })

  it.each(['上下级/求助关系', '周六/周日安排', 'A/B', '1/2', 'https://abc', '请，/flow'])(
    '逐字输入 %s 时斜杠不触发技能',
    (text) => {
      for (let caret = 1; caret <= text.length; caret++) {
        expect(detectInlineTrigger(text, true, caret)).toBeNull()
      }
    },
  )

  it.each(['', '请 ', '请\n', '请\t', '请　'])('允许在 %j 后调用技能', (prefix) => {
    expect(detectInlineTrigger(prefix + '/audit', false)).toEqual({
      kind: 'skills',
      query: 'audit',
      startIndex: prefix.length,
    })
  })

  it('detectInlineTrigger 与 stripInlineTrigger 识别并清理 / 与 @ 触发词', () => {
    expect(detectInlineTrigger('/aud', false)).toEqual({
      kind: 'skills',
      query: 'aud',
      startIndex: 0,
    })
    expect(detectInlineTrigger('/', false)).toEqual({
      kind: 'skills',
      query: '',
      startIndex: 0,
    })
    expect(detectInlineTrigger('/体检', false)).toEqual({
      kind: 'skills',
      query: '体检',
      startIndex: 0,
    })
    // 路径、正则与带空格参数不误触发技能浮层
    expect(detectInlineTrigger('/tmp/x', true)).toBeNull()
    expect(detectInlineTrigger('/^a/', true)).toBeNull()
    expect(detectInlineTrigger('/123', true)).toBeNull()
    expect(detectInlineTrigger('/audit 额外参数', true)).toBeNull()
    expect(detectInlineTrigger('请修改 @网关', false)).toBeNull()
    // 邮箱地址不误触发 @ 提及，中文紧邻 @ 正常触发
    expect(detectInlineTrigger('联系 user@example.com', true)).toBeNull()
    expect(detectInlineTrigger('请修改@网关', true)).toEqual({
      kind: 'mentions',
      query: '网关',
      startIndex: 3,
    })

    const mentionMatch = detectInlineTrigger('请修改 @网关', true)
    expect(mentionMatch).toEqual({
      kind: 'mentions',
      query: '网关',
      startIndex: 4,
    })
    expect(stripInlineTrigger('请修改 @网关', mentionMatch)).toBe('请修改')
    expect(stripInlineTrigger('/flow', detectInlineTrigger('/flow', true))).toBe('')
  })
})

describe('ContextBuilder @ 提及优先级与渲染', () => {
  it('低预算裁剪时 @ 提及元素完整保留在 mentioned 中且不重复出现在 elementIndex', () => {
    const store = createCanvasStore()
    const target = buildShapeElement({ x: 900, y: 600 }, 'rectangle', '核心支付网关')
    const others = Array.from({ length: 14 }, (_, idx) =>
      buildTextElement({ x: idx * 70, y: 120 }, `普通节点 ${idx}`),
    )
    store.applyTransaction(buildUserCreateTransaction([target, ...others], 'ep-mention'))

    const context = buildCanvasContext(store, {
      mentionedIds: [target.id, 'non-existent-id'],
      maxChars: 4300,
    })

    expect(context.mentioned?.map((item) => item.id)).toEqual([target.id])
    expect(context.elementIndex.map((item) => item.id)).not.toContain(target.id)

    const payload = toPromptPayload(context)
    expect(payload.mentioned?.map((item) => item.id)).toEqual([target.id])

    const rendered = renderCanvasContext(context)
    expect(rendered).toContain('核心支付网关')
    expect(rendered).toContain('通过 @ 明确点名的目标元素')
    expect(context.estimatedChars).toBe(rendered.length)
  })

  it('无 @ 提及时 payload 与 system prompt 不注入多余 mentioned 字段与指令', () => {
    const store = createCanvasStore()
    const node = buildTextElement({ x: 100, y: 100 }, '单节点')
    store.applyTransaction(buildUserCreateTransaction([node], 'ep-plain'))

    const context = buildCanvasContext(store)
    const payload = toPromptPayload(context)

    expect('mentioned' in payload).toBe(false)
    expect(renderCanvasContext(context)).not.toContain('通过 @ 明确点名的目标元素')
  })
})
