/**
 * Agent 对话 Markdown 渲染组件：使用 react-markdown + remark-gfm 安全渲染粗体、斜体、
 * 列表、行内代码、代码块、表格与外链，避免把原始星号或语法符号直接暴露给用户。
 */

import { memo } from 'react'
import ReactMarkdown, { type Components, type Options } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import './MarkdownText.css'

export interface MarkdownTextProps {
  readonly content: string
}

const plugins = [remarkGfm]
const remarkRehypeOptions: Options['remarkRehypeOptions'] = {
  handlers: {
    // 仅转换独立的无属性换行标签，代码、实体与转义字符由 Markdown 自身处理。
    html: (_, { value }: { value: string }) =>
      /^<br[ \t]*\/?>$/i.test(value)
        ? { type: 'element', tagName: 'br', properties: {}, children: [] }
        : { type: 'text', value },
    inlineCode: (_, { value }: { value: string }) => {
      const parts = value.replace(/\r\n?|\n/g, ' ').split(/(?<=[._])|(?<=[a-z0-9])(?=[A-Z])/)
      return {
        type: 'element',
        tagName: 'code',
        properties: { className: ['agent-inline-code'] },
        children: parts.flatMap((part, index) => [
          ...(index
            ? [{ type: 'element' as const, tagName: 'wbr', properties: {}, children: [] }]
            : []),
          { type: 'text' as const, value: part },
        ]),
      }
    },
  },
}

const components: Components = {
  p: ({ children }) => <p className="agent-message">{children}</p>,
  table: ({ children }) => (
    <div className="agent-table-scroll" role="region" aria-label="回复表格" tabIndex={0}>
      <table>{children}</table>
    </div>
  ),
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  ),
}
export const MarkdownText = memo(function MarkdownText({ content }: MarkdownTextProps) {
  return (
    <div className="agent-markdown">
      <ReactMarkdown
        remarkPlugins={plugins}
        remarkRehypeOptions={remarkRehypeOptions}
        components={components}
      >
        {content}
      </ReactMarkdown>
    </div>
  )
})
