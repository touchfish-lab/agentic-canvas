/**
 * 顶栏导出菜单浮层：提供 SVG / PNG / JSON 导出、来源角标开关与开发者故障复现包分组。
 *
 * 导出工作台(issue #294)：传入 layout 时在顶部展示实时预览与取景 / 背景 / 倍率设置，
 * 并提供「复制 PNG 到剪贴板」。默认设置(完整画板、跟随主题、2x)下导出结果与升级前一致；
 * 不传 layout 时保持升级前的纯按钮菜单。
 */

import { useEffect, useState } from 'react'
import { Switch } from '@components/ui/switch'
import { clampPngScale, type ExportBackground, type ExportRegionMode } from '../../canvas/export'
import {
  effectiveExportRegion,
  type ExportLayoutPreference,
  type ExportScale,
} from '../exportPreference'
import '../styles/export-workbench.css'

/** 预览图:SVG 数据地址与取景尺寸(画布坐标,即 1x 像素) */
export interface ExportPreviewResult {
  readonly src: string
  readonly width: number
  readonly height: number
}

export interface ExportPopoverProps {
  readonly exportIncludeBadge: boolean
  readonly attributionEnabled: boolean
  readonly exportDeveloperOpen: boolean
  readonly onExportSvg: () => void
  readonly onExportPng: () => void
  readonly onExportJson: () => void
  readonly onExportRepro: () => void
  readonly onToggleIncludeBadge: (next: boolean) => void
  readonly onToggleDeveloperOpen: () => void
  /** 导出工作台设置;不传则不展示预览与设置 */
  readonly layout?: ExportLayoutPreference
  readonly onLayoutChange?: (next: ExportLayoutPreference) => void
  /** 当前是否有可导出的选中元素;没有时「仅选中」不可用 */
  readonly hasSelection?: boolean
  /** 按设置生成预览;返回 null 表示画布尚未显示。画布内容或选区变化时调用方应更换该函数引用以刷新预览 */
  readonly renderPreview?: (layout: ExportLayoutPreference) => ExportPreviewResult | null
  /** 其它会改变画布外观的标识(如主题);变化时重新生成预览 */
  readonly previewKey?: unknown
  /** 复制 PNG 到剪贴板 */
  readonly onCopyPng?: () => void
}

const REGION_OPTIONS: readonly { readonly value: ExportRegionMode; readonly label: string }[] = [
  { value: 'board', label: '完整画板' },
  { value: 'content', label: '自适应内容' },
  { value: 'selection', label: '仅选中' },
]

const BACKGROUND_OPTIONS: readonly { readonly value: ExportBackground; readonly label: string }[] =
  [
    { value: 'theme', label: '跟随主题' },
    { value: 'white', label: '纯白' },
    { value: 'transparent', label: '透明' },
  ]

const SCALE_OPTIONS: readonly ExportScale[] = [1, 2, 3]

interface SegmentedProps<T extends string | number> {
  readonly label: string
  readonly testIdPrefix: string
  readonly options: readonly {
    readonly value: T
    readonly label: string
    readonly disabled?: boolean
    readonly title?: string
  }[]
  readonly value: T
  readonly onChange: (value: T) => void
}

function Segmented<T extends string | number>({
  label,
  testIdPrefix,
  options,
  value,
  onChange,
}: SegmentedProps<T>) {
  return (
    <div className="export-setting-row">
      <span className="export-setting-label">{label}</span>
      <div className="export-segmented" role="radiogroup" aria-label={label}>
        {options.map((option) => (
          <button
            key={String(option.value)}
            type="button"
            role="radio"
            aria-checked={option.value === value}
            className={`export-segmented-item${option.value === value ? ' is-active' : ''}`}
            data-testid={`${testIdPrefix}-${option.value}`}
            disabled={option.disabled}
            title={option.title}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  )
}

export function ExportPopover({
  exportIncludeBadge,
  attributionEnabled,
  exportDeveloperOpen,
  onExportSvg,
  onExportPng,
  onExportJson,
  onExportRepro,
  onToggleIncludeBadge,
  onToggleDeveloperOpen,
  layout,
  onLayoutChange,
  hasSelection = false,
  renderPreview,
  previewKey,
  onCopyPng,
}: ExportPopoverProps) {
  const scale = layout?.scale ?? 2
  const activeRegion = layout === undefined ? 'board' : effectiveExportRegion(layout, hasSelection)
  const background = layout?.background

  // 预览依赖画布 DOM 序列化:在提交后的下一帧生成,读到的是本次更新后的画布,且不阻塞菜单弹出
  const [preview, setPreview] = useState<ExportPreviewResult | null>(null)
  useEffect(() => {
    if (background === undefined || renderPreview === undefined) return
    const frame = window.requestAnimationFrame(() => {
      setPreview(renderPreview({ region: activeRegion, background, scale }))
    })
    return () => window.cancelAnimationFrame(frame)
  }, [activeRegion, background, scale, renderPreview, previewKey])
  const effectiveScale =
    preview === null ? scale : clampPngScale(preview.width, preview.height, scale)
  const outputWidth = preview === null ? 0 : Math.round(preview.width * effectiveScale)
  const outputHeight = preview === null ? 0 : Math.round(preview.height * effectiveScale)

  const update = (patch: Partial<ExportLayoutPreference>) => {
    if (layout === undefined) return
    onLayoutChange?.({ ...layout, ...patch })
  }

  return (
    <div className="topbar-popover export-popover" data-testid="export-popover">
      {layout !== undefined && (
        <div className="export-workbench" data-testid="export-workbench">
          <div
            className={`export-preview${layout.background === 'transparent' ? ' is-transparent' : ''}`}
            data-testid="export-preview"
          >
            {preview !== null ? (
              <img
                className="export-preview-img"
                data-testid="export-preview-img"
                src={preview.src}
                alt="导出预览"
                draggable={false}
              />
            ) : (
              <span className="export-preview-empty">切回画布视图后可预览</span>
            )}
          </div>
          <div className="export-preview-meta">
            <span className="export-preview-size" data-testid="export-preview-size">
              {preview === null
                ? ''
                : `PNG ${outputWidth} × ${outputHeight} px${effectiveScale < scale ? ' · 已按上限降低倍率' : ''}`}
            </span>
            {onCopyPng !== undefined && (
              <button
                type="button"
                className="export-copy-btn"
                data-testid="export-copy-png-btn"
                title="按当前设置生成 PNG 并复制，可直接粘贴进文档或聊天"
                onClick={onCopyPng}
              >
                复制 PNG
              </button>
            )}
          </div>
          <Segmented
            label="范围"
            testIdPrefix="export-region"
            options={REGION_OPTIONS.map((option) =>
              option.value === 'selection' && !hasSelection
                ? { ...option, disabled: true, title: '先在画布上选中要导出的元素' }
                : option,
            )}
            value={activeRegion}
            onChange={(region) => update({ region })}
          />
          <Segmented
            label="背景"
            testIdPrefix="export-bg"
            options={BACKGROUND_OPTIONS}
            value={layout.background}
            onChange={(background) => update({ background })}
          />
          <Segmented
            label="倍率"
            testIdPrefix="export-scale"
            options={SCALE_OPTIONS.map((value) => ({ value, label: `${value}x` }))}
            value={scale}
            onChange={(next) => update({ scale: next })}
          />
        </div>
      )}
      <button
        type="button"
        className="popover-action-item"
        data-testid="export-svg-btn"
        onClick={onExportSvg}
      >
        <strong>导出 SVG 矢量图</strong>
        <span>纯净画布矢量文件，支持浏览器与设计工具打开</span>
      </button>
      <button
        type="button"
        className="popover-action-item"
        data-testid="export-png-btn"
        onClick={onExportPng}
      >
        <strong>导出高清 PNG 位图 ({scale}x)</strong>
        <span>高分辨率位图截图，适合文档插入与汇报演示</span>
      </button>
      <button
        type="button"
        className="popover-action-item"
        data-testid="export-json-btn"
        onClick={onExportJson}
      >
        <strong>导出 JSON 数据</strong>
        <span>保存画布全部内容，可用于备份或再次导入</span>
      </button>

      {/* 「包含归因角标」开关：导出内容默认不带角标；位于常规导出项之后、「开发者」分组之前 */}
      <div className="export-option-block" data-testid="export-attribution-option">
        <label className="export-option">
          <span className="export-option-text">
            <strong>包含来源标记</strong>
            <span>导出 SVG 与 PNG 时保留元素上的「我 / AI」标记</span>
          </span>
          <Switch
            unstyled
            className="settings-switch"
            data-testid="export-attribution-switch"
            aria-label="包含来源标记"
            checked={exportIncludeBadge}
            onCheckedChange={onToggleIncludeBadge}
          />
        </label>
        {exportIncludeBadge && !attributionEnabled && (
          <p className="export-option-hint" data-testid="export-attribution-hint">
            画布当前未显示来源标记，导出结果也不会包含；可在顶栏点「来源」打开
          </p>
        )}
      </div>

      {/* 「开发者」分组默认收起：故障复现包面向开发回归，不与常规导出项混排 */}
      <div className="export-developer-group" data-testid="export-developer-group">
        <button
          type="button"
          className="export-developer-toggle"
          data-testid="export-developer-toggle"
          aria-expanded={exportDeveloperOpen}
          aria-controls="export-developer-items"
          onClick={onToggleDeveloperOpen}
        >
          <span>开发者</span>
          <span className="export-developer-hint">{exportDeveloperOpen ? '收起' : '展开'}</span>
        </button>
        {exportDeveloperOpen && (
          <div className="export-developer-items" id="export-developer-items">
            <button
              type="button"
              className="popover-action-item"
              data-testid="export-repro-btn"
              onClick={onExportRepro}
            >
              <strong>导出故障复现包</strong>
              <span>包含当前画布数据、操作历史与对话记录，便于排查问题</span>
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
