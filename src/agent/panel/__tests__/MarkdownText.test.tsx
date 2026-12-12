import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { MarkdownText } from '../MarkdownText'

afterEach(() => {
  cleanup()
})

describe('MarkdownText', () => {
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
