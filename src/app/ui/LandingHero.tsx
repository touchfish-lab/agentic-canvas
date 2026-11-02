/**
 * 首页命令行:参考 Codex 的居中 prompt 结构 + 即梦的暗色渐变光效。
 * 提交后由 App 切到画布工作区,并把 prompt 交给 AgentPanel 自动执行。
 */

import { useState } from 'react'
import { ChevronIcon } from '../../agent/panel/icons'
import { SendIcon, SparklesIcon } from './icons'

const SUGGESTIONS = ['生成示例流程图', '画一个三层架构图', '把画布整理成三层']

export interface LandingHeroProps {
  readonly onSubmit: (prompt: string) => void
  readonly onStartBlank: () => void
}

export function LandingHero({ onSubmit, onStartBlank }: LandingHeroProps) {
  const [value, setValue] = useState('')

  const submit = (text: string): void => {
    const prompt = text.trim()
    if (prompt === '') return
    onSubmit(prompt)
  }

  return (
    <main className="landing">
      <div className="landing-aurora aurora-a" aria-hidden="true" />
      <div className="landing-aurora aurora-b" aria-hidden="true" />
      <div className="landing-aurora aurora-c" aria-hidden="true" />
      <div className="landing-grid" aria-hidden="true" />

      <div className="landing-content">
        <div className="landing-kicker">
          <span className="landing-kicker-dot" />
          AGENTIC CANVAS · M1
        </div>
        <h1>
          把想法，
          <span className="gradient-text">画成一张图</span>
        </h1>
        <p className="landing-subtitle">
          用一句话描述，Agent 会通过工具在画布上创建、连接和整理元素。
          <br />
          每一步改动都可追踪，随时可以撤回。
        </p>

        <form
          className="landing-prompt"
          onSubmit={(event) => {
            event.preventDefault()
            submit(value)
          }}
        >
          <div className="landing-prompt-main">
            <span className="landing-prompt-icon">
              <SparklesIcon size={19} />
            </span>
            <input
              aria-label="指令输入"
              data-agent-input
              className="landing-input"
              value={value}
              onChange={(event) => setValue(event.target.value)}
              placeholder="描述你想创建的画布，例如：画一个三层架构图…"
              autoComplete="off"
            />
          </div>

          <div className="landing-prompt-bottom">
            <div className="landing-tools">
              <span className="landing-tool active">
                <SparklesIcon size={13} />
                AI Agent
              </span>
              <span className="landing-tool">Auto</span>
              <span className="landing-tool">@ 引用</span>
            </div>
            <div className="landing-submit">
              <span className="landing-model">Mock · M1</span>
              <button
                type="submit"
                className="landing-send"
                aria-label="发送"
                disabled={value.trim() === ''}
              >
                <SendIcon size={16} />
              </button>
            </div>
          </div>
        </form>

        <div className="landing-suggestions">
          {SUGGESTIONS.map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              className="landing-chip"
              onClick={() => submit(suggestion)}
            >
              {suggestion}
            </button>
          ))}
        </div>

        <div className="landing-foot">
          <button type="button" className="landing-blank" onClick={onStartBlank}>
            从空白画布开始
            <ChevronIcon size={13} />
          </button>
          <span>无需 API Key · 画布数据保存在本地</span>
        </div>
      </div>
    </main>
  )
}
