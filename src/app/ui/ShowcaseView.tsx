/**
 * 独立炫彩产品展示页（Showcase）：
 * 完整承接原版三层动态极光、网格与彩虹渐变标题，并由「环境光效」开关控制流光漂移。
 * 进出展示页不会破坏既有画布与会话数据，同时支持直接带选定主题进入工作台。
 * 页面文案只写用户能理解的说明：内部术语（时序、并发协议、服务端点等）不在这里出现。
 */

import { useRef } from 'react'
import { THEME_PRESETS, type ThemePreset, type ThemePresetId } from '../themePresets'
import type { TemplateId } from '../templates'
import { useAmbientPalette } from './ambient'
import { SettingsIcon, SparklesIcon } from './icons'

export interface ShowcaseViewProps {
  readonly activePreset: ThemePreset
  readonly ambientEnabled: boolean
  readonly hasCanvasElements: boolean
  readonly onEnterWorkspace: (presetId?: ThemePresetId) => void
  readonly onStartDemo: (template: TemplateId) => void
  readonly onOpenSettings: () => void
  readonly onExitShowcase: () => void
}

const HIGHLIGHTS: readonly {
  /** 稳定标识，同时用作卡片 data-testid 后缀 */
  readonly id: string
  readonly badge: string
  readonly title: string
  /** 一句面向用户的说明：能做什么 */
  readonly summary: string
  /** 一句话技术点：用可理解的话解释是怎么做到的 */
  readonly techNote: string
}[] = [
  {
    id: 'canvas-engine',
    badge: '01 · 画布引擎',
    title: '每一笔改动都可追溯、可撤回',
    summary:
      '无论是你亲手绘制、AI 生成，还是同伴远程修改，画布都会完整记录每一次改动，随时可以按轮次整批撤回。',
    techNote:
      '技术点：改动以事务为单位整批写入，要么全部生效、要么全部不生效，撤回时不会波及其他轮次。',
  },
  {
    id: 'agent-collab',
    badge: '02 · 智能协作',
    title: 'AI 直接在画布上作图，随时可以介入',
    summary:
      '用一句话描述需求，AI 会画出流程图、时间线或对比表；执行过程中你可以随时补充要求、调整方向，也可以选中节点就地微调。',
    techNote: '技术点：支持在应用内切换多家模型，运行中可实时插入新指令，批量删除前会先请你确认。',
  },
  {
    id: 'visual-themes',
    badge: '03 · 视觉克制',
    title: '8 套主题与专注模式',
    summary:
      '纸感、排版、蓝图、便利贴等 8 套明暗主题一键切换，画布配色随之统一；需要沉浸时，一键隐去所有边栏。',
    techNote: '技术点：浅色与深色各记住一套首选主题，导出的图片与画布上的配色保持一致。',
  },
  {
    id: 'realtime-collab',
    badge: '04 · 实时协同',
    title: '多人实时协作，断网也能接着画',
    summary:
      '把房间链接发给同伴就能一起编辑同一张画布；断网时自动转为单机继续创作，恢复联网后改动自动合并。',
    techNote:
      '技术点：多人改动同一处时按时间先后自动收敛，并内置画布结构体检，提示孤立项与重叠遮挡。',
  },
]

export function ShowcaseView({
  activePreset,
  ambientEnabled,
  hasCanvasElements,
  onEnterWorkspace,
  onStartDemo,
  onOpenSettings,
  onExitShowcase,
}: ShowcaseViewProps) {
  const showcaseRef = useRef<HTMLElement>(null)
  useAmbientPalette(showcaseRef, ambientEnabled)

  return (
    <main ref={showcaseRef} className="showcase-page" data-testid="showcase-page">
      <div className="landing-aurora aurora-a" aria-hidden="true" />
      <div className="landing-aurora aurora-b" aria-hidden="true" />
      <div className="landing-aurora aurora-c" aria-hidden="true" />
      <div className="landing-grid" aria-hidden="true" />

      <header className="showcase-nav">
        <div className="showcase-brand">
          <span className="brand-mark">
            <SparklesIcon size={16} />
          </span>
          <div>
            <strong>Agentic Canvas</strong>
            <span data-testid="showcase-brand-caption">
              产品展示页 · {ambientEnabled ? '背景光效缓慢流动' : '背景光效静止'}
            </span>
          </div>
        </div>
        <div className="showcase-nav-actions">
          <button
            type="button"
            className="showcase-nav-btn"
            data-testid="showcase-open-settings"
            onClick={onOpenSettings}
          >
            <SettingsIcon size={14} />
            <span>主题与设置</span>
          </button>
          <button
            type="button"
            className="showcase-nav-btn is-primary"
            data-testid="showcase-enter-workspace"
            onClick={onExitShowcase}
          >
            <span>{hasCanvasElements ? '返回当前画布' : '进入工作台'}</span>
          </button>
        </div>
      </header>

      <section className="showcase-hero">
        <div className="landing-kicker">
          <span className="landing-kicker-dot" />
          AGENTIC CANVAS · 产品展示
        </div>
        <h1>
          把想法，
          <span className="gradient-text">画成一张图</span>
        </h1>
        <p className="landing-subtitle">
          这里可以概览 Agentic Canvas 能帮你做的事，并挑选喜欢的工作台主题。
          <br />
          进入工作台后，界面会安静下来，让画布上的内容成为主角。
        </p>

        <div className="showcase-cta-row">
          <button
            type="button"
            className="showcase-cta-primary"
            data-testid="showcase-start-blank"
            onClick={() => onEnterWorkspace()}
          >
            <SparklesIcon size={15} />
            <span>{hasCanvasElements ? '继续编辑当前画布' : '立即进入工作台'}</span>
          </button>
          <button
            type="button"
            className="showcase-cta-secondary"
            data-testid="showcase-demo-arch"
            onClick={() => onStartDemo('architecture')}
          >
            加载系统架构图演示 →
          </button>
        </div>
      </section>

      <section className="showcase-features" aria-label="核心能力">
        {HIGHLIGHTS.map((item) => (
          <article
            key={item.id}
            className="showcase-feature-card"
            data-testid={`showcase-feature-${item.id}`}
          >
            <span className="showcase-feature-badge">{item.badge}</span>
            <h3>{item.title}</h3>
            <p>{item.summary}</p>
            <p className="showcase-feature-tech">{item.techNote}</p>
          </article>
        ))}
      </section>

      <section className="showcase-presets" aria-label="一键选择工作台主题">
        <div className="showcase-presets-head">
          <strong>点击任意工作台主题，直接进入体验</strong>
          {/* 主题只展示名称：编号是设计文档里的内部代号，不对用户展示 */}
          <span data-testid="showcase-current-preset">当前：{activePreset.name}</span>
        </div>
        <div className="showcase-preset-strip">
          {THEME_PRESETS.map((preset) => {
            const isCurrent = preset.id === activePreset.id
            return (
              <button
                key={preset.id}
                type="button"
                className={`showcase-preset-pill${isCurrent ? ' active' : ''}`}
                data-testid={`showcase-preset-${preset.id}`}
                onClick={() => onEnterWorkspace(preset.id)}
              >
                <span
                  className="showcase-preset-swatch"
                  style={{ background: preset.swatchBg, borderColor: preset.swatchAccent }}
                  aria-hidden="true"
                >
                  <span style={{ background: preset.swatchAccent }} />
                </span>
                <span>{preset.name}</span>
              </button>
            )
          })}
        </div>
      </section>
    </main>
  )
}
