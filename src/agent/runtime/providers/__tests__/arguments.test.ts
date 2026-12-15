/**
 * 工具入参 JSON 解析与末尾多余闭合大括号容错单测（issue #317）。
 */

import { describe, expect, it } from 'vitest'
import { parseToolArguments } from '../arguments'

describe('parseToolArguments（#317）', () => {
  it('空字符串返回空对象，合法 JSON 对象原样解析', () => {
    expect(parseToolArguments('', 'OpenAI-compatible')).toEqual({})
    expect(parseToolArguments('   ', 'OpenAI-compatible')).toEqual({})
    expect(
      parseToolArguments('{"template":"mindmap","title":"计组"}', 'OpenAI-compatible'),
    ).toEqual({
      template: 'mindmap',
      title: '计组',
    })
  })

  it('完整根对象末尾多出 1 个或多个多余闭合大括号时可安全剥离并解析', () => {
    const raw =
      '{"branches":[{"children":[{"label":"补码","detail":"包含花括号 } 与 \\"引号\\""}],"label":"数据表示"}],"template":"mindmap","title":"计算机组成原理知识图谱"}}'
    expect(parseToolArguments(raw, 'OpenAI-compatible')).toEqual({
      branches: [
        {
          children: [{ label: '补码', detail: '包含花括号 } 与 "引号"' }],
          label: '数据表示',
        },
      ],
      template: 'mindmap',
      title: '计算机组成原理知识图谱',
    })

    // 多个多余大括号与尾部空白同样安全处理，字符串内的转义反斜杠 \\" 不会干扰引号判定
    const withEscapedBackslash = '{"note":"path\\\\","ok":true} }}  '
    expect(parseToolArguments(withEscapedBackslash, 'OpenAI-compatible')).toEqual({
      note: 'path\\',
      ok: true,
    })
  })

  it('真正被截断、内部语法错误或拼接多个 JSON 对象时仍严格报错', () => {
    expect(() => parseToolArguments('{"elements":[', 'OpenAI-compatible')).toThrow(/不是合法 JSON/)
    expect(() => parseToolArguments('{"a":"未闭合字符串}', 'OpenAI-compatible')).toThrow(
      /不是合法 JSON/,
    )
    expect(() => parseToolArguments('{"a":1}{"b":2}', 'OpenAI-compatible')).toThrow(/不是合法 JSON/)
    expect(() => parseToolArguments('{"a":1}} trailing', 'OpenAI-compatible')).toThrow(
      /不是合法 JSON/,
    )
    expect(() => parseToolArguments('{broken}}', 'OpenAI-compatible')).toThrow(/不是合法 JSON/)
  })

  it('非对象 JSON（数组、字符串、数字、null）仍严格报错', () => {
    expect(() => parseToolArguments('[1,2,3]', 'OpenAI-compatible')).toThrow(/不是对象/)
    expect(() => parseToolArguments('"hello"', 'OpenAI-compatible')).toThrow(/不是对象/)
    expect(() => parseToolArguments('null', 'OpenAI-compatible')).toThrow(/不是对象/)
  })
})
