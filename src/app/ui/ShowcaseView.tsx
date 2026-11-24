/**
 * 独立炫彩产品展示页（Showcase）：
 * 完整承接原版三层动态极光、网格与彩虹渐变标题，并由「环境光效」开关控制流光漂移。
 * 进出展示页不会破坏既有画布与会话数据，同时支持直接带选定主题进入工作台。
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
  readonly badge: string
  readonly title: string
  readonly desc: string
}[] = [
  {
    badge: '01 · 画布引擎',
    title: '自研结构化归因事务',
    desc: '用户手绘、Agent 调用与远端协同均带 HLC 时序与轮次标签，支持整批原子提交与按轮次无损撤回。',
  },
  {
    badge: '02 · 智能协作',
    title: '多模型 Harness 与就地微调',
    desc: '支持应用内热切换模型、实时 Steering 介入、批量删除安全护栏，以及节点旁就地微调气泡。',
  },
  {
    badge: '03 · 视觉克制',
    title: '8 套耐看主题 + 专注无界',
    desc: '默认提供 2A 亮灰工业与 2B 深墨石墨，覆盖纸感、排版、蓝图与便利贴预设，一键隐藏边栏沉浸作图。',
  },
  {
    badge: '04 · 实时协同',
    title: '同源房间中继与离线体检',
    desc: '内置 /ws/collab LWW 并发收敛协议与断网单机兜底，并配备画布孤立/重叠结构健康体检。',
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
            <span>炫彩产品展示页 · {ambientEnabled ? '环境光效流光中' : '静态极光模式'}</span>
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
          AGENTIC CANVAS · SHOWCASE
        </div>
        <h1>
          把想法，
          <span className="gradient-text">画成一张图</span>
        </h1>
        <p className="landing-subtitle">
          炫彩极光展示页独立承载品牌氛围与能力巡礼；日常工作台则回归 8 套去噪耐看主题，
          <br />
          让画布内容本身成为真正主角。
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
          <article key={item.badge} className="showcase-feature-card">
            <span className="showcase-feature-badge">{item.badge}</span>
            <h3>{item.title}</h3>
            <p>{item.desc}</p>
          </article>
        ))}
      </section>

      <section className="showcase-presets" aria-label="一键选择工作台主题">
        <div className="showcase-presets-head">
          <strong>点击任意工作台主题，直接进入体验</strong>
          <span>
            当前：{activePreset.code} {activePreset.name}
          </span>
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
                <span>
                  {preset.code} {preset.name}
                </span>
              </button>
            )
          })}
        </div>
      </section>
    </main>
  )
}
