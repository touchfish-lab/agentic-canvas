/**
 * Agent 对话 Markdown 渲染组件：使用 react-markdown + remark-gfm 安全渲染粗体、斜体、
 * 列表、行内代码、代码块、表格与外链，避免把原始星号或语法符号直接暴露给用户。
 */

import { memo } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'

export interface MarkdownTextProps {
  readonly content: string
}

const plugins = [remarkGfm]
const components: Components = {
  p: ({ children }) => <p className="agent-message">{children}</p>,
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  ),
}
export const MarkdownText = memo(function MarkdownText({ content }: MarkdownTextProps) {
  return (
    <div className="agent-markdown">
      <ReactMarkdown remarkPlugins={plugins} components={components}>
        {content}
      </ReactMarkdown>
    </div>
  )
})
