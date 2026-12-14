/**
 * 顶栏导出菜单浮层：提供 SVG / PNG / JSON 导出、来源角标开关与开发者故障复现包分组。
 */

import { Switch } from '@components/ui/switch'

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
}: ExportPopoverProps) {
  return (
    <div className="topbar-popover export-popover" data-testid="export-popover">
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
        <strong>导出高清 PNG 位图 (2x)</strong>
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
