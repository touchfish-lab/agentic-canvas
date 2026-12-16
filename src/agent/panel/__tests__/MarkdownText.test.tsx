import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { MarkdownText } from '../MarkdownText'

afterEach(() => {
  cleanup()
})

describe('MarkdownText', () => {
  it('表格与正文仅允许无属性 br，保留其他标签和转义文本', () => {
    const content = [
      '|原因|说明|',
      '|---|---|',
      '|报复性补偿<br>说明|甲<BR/>乙<Br />丙|',
      '',
      '甲<BR>乙<br title="文字">丙<script>代码</script> &lt;br&gt; \\<br>',
    ].join('\n')
    const { container } = render(<MarkdownText content={content} />)
    expect(container.querySelectorAll('.agent-table-scroll > table td br')).toHaveLength(3)
    expect(container.querySelectorAll('p br')).toHaveLength(1)
    expect(container.querySelector('script, br[title]')).toBeNull()
    expect(container.querySelector('p')?.textContent).toBe(
      '甲乙<br title="文字">丙<script>代码</script> <br> <br>',
    )
  })

  it('行内代码保留原文并提供折行位置，代码块原样显示', () => {
    const code = 'before.runBefore_tool<BR>'
    const content = '`' + code + '`\n\n~~~html\n' + code + '\n~~~'
    const { container } = render(<MarkdownText content={content} />)
    expect(container.querySelector('p code')?.textContent).toBe(code)
    expect(container.querySelectorAll('p code wbr')).toHaveLength(3)
    expect(container.querySelector('pre code')?.textContent).toBe(code + '\n')
    expect(container.querySelector('br, pre wbr')).toBeNull()
  })

  it('将 Markdown 粗体、斜体、行内代码、列表与外链渲染为语义元素', () => {
    const sample = [
      '已补充 **两个新节点** 并关联到 *用户指令*。',
      '',
      '- 新增 `Agent 决策引擎`',
      '- 查看 [文档](https://example.com)',
    ].join('\n')

    const { container } = render(<MarkdownText content={sample} />)

    expect(container.querySelector('strong')?.textContent).toBe('两个新节点')
    expect(container.querySelector('em')?.textContent).toBe('用户指令')
    expect(container.querySelector('code')?.textContent).toBe('Agent 决策引擎')
    expect(container.querySelectorAll('ul li')).toHaveLength(2)
    const link = container.querySelector('a')
    expect(link?.getAttribute('href')).toBe('https://example.com')
    expect(link?.getAttribute('target')).toBe('_blank')
    expect(container.textContent).not.toContain('**')
  })
})
