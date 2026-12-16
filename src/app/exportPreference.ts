/**
 * 导出偏好(issue #161 / 导出菜单「包含归因角标」开关)。
 *
 * 只保存一位开关,不涉及画布内容:导出的 SVG 与 PNG 默认不带「我 / AI」归因角标,
 * 用户主动打开后才保留。读到损坏值或存储不可用时回落到默认关闭,
 * 而不是让导出带着角标。与 `ambientPreference.ts` 同风格。
 */

import type { CanvasDocument } from '../shared/element'
import {
  computeExportRegion,
  type ExportBackground,
  type ExportBoardSize,
  type ExportRegionMode,
  type PngExportOptions,
} from '../canvas/export'

export const EXPORT_INCLUDE_BADGE_KEY = 'ac::app::export-badge::v1'

type ExportPreferenceStorage = Pick<Storage, 'getItem' | 'setItem'>

function defaultStorage(): ExportPreferenceStorage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage
  } catch {
    return undefined
  }
}

/** 读取「包含归因角标」偏好;未设置、值损坏或存储不可用时均返回默认值 false。 */
export function loadExportIncludeBadge(
  storage: ExportPreferenceStorage | undefined = defaultStorage(),
): boolean {
  if (storage === undefined) return false
  try {
    return storage.getItem(EXPORT_INCLUDE_BADGE_KEY) === 'true'
  } catch {
    return false
  }
}

/** 写入偏好;存储不可用时静默失败(开关本次仍然生效)。 */
export function saveExportIncludeBadge(
  enabled: boolean,
  storage: ExportPreferenceStorage | undefined = defaultStorage(),
): boolean {
  if (storage === undefined) return false
  try {
    storage.setItem(EXPORT_INCLUDE_BADGE_KEY, String(enabled))
    return true
  } catch {
    return false
  }
}

/* --------------------------------------------------------------------------
   导出工作台取景 / 背景 / 倍率偏好(issue #294)
   默认值与升级前的导出行为完全一致:完整画板、跟随主题、2 倍。
   -------------------------------------------------------------------------- */

export const EXPORT_LAYOUT_KEY = 'ac::app::export-layout::v1'

export type ExportScale = 1 | 2 | 3

export interface ExportLayoutPreference {
  readonly region: ExportRegionMode
  readonly background: ExportBackground
  readonly scale: ExportScale
}

export const DEFAULT_EXPORT_LAYOUT: ExportLayoutPreference = {
  region: 'board',
  background: 'theme',
  scale: 2,
}

const REGION_VALUES: readonly ExportRegionMode[] = ['board', 'content', 'selection']
const BACKGROUND_VALUES: readonly ExportBackground[] = ['theme', 'white', 'transparent']
const SCALE_VALUES: readonly ExportScale[] = [1, 2, 3]

/** 读取导出工作台偏好;未设置、字段缺失或损坏时逐项回落默认值。 */
export function loadExportLayout(
  storage: ExportPreferenceStorage | undefined = defaultStorage(),
): ExportLayoutPreference {
  if (storage === undefined) return DEFAULT_EXPORT_LAYOUT
  try {
    const raw = storage.getItem(EXPORT_LAYOUT_KEY)
    if (raw === null) return DEFAULT_EXPORT_LAYOUT
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return DEFAULT_EXPORT_LAYOUT
    const record = parsed as Record<string, unknown>
    return {
      region: REGION_VALUES.includes(record.region as ExportRegionMode)
        ? (record.region as ExportRegionMode)
        : DEFAULT_EXPORT_LAYOUT.region,
      background: BACKGROUND_VALUES.includes(record.background as ExportBackground)
        ? (record.background as ExportBackground)
        : DEFAULT_EXPORT_LAYOUT.background,
      scale: SCALE_VALUES.includes(record.scale as ExportScale)
        ? (record.scale as ExportScale)
        : DEFAULT_EXPORT_LAYOUT.scale,
    }
  } catch {
    return DEFAULT_EXPORT_LAYOUT
  }
}

/** 写入导出工作台偏好;存储不可用时静默失败(本次设置仍然生效)。 */
export function saveExportLayout(
  layout: ExportLayoutPreference,
  storage: ExportPreferenceStorage | undefined = defaultStorage(),
): boolean {
  if (storage === undefined) return false
  try {
    storage.setItem(EXPORT_LAYOUT_KEY, JSON.stringify(layout))
    return true
  } catch {
    return false
  }
}

/** 「仅选中」但当前没有选中时，实际按完整画板导出 */
export function effectiveExportRegion(
  layout: ExportLayoutPreference,
  hasSelection: boolean,
): ExportRegionMode {
  return layout.region === 'selection' && !hasSelection ? 'board' : layout.region
}

export interface ResolveExportOptionsInput {
  readonly document: CanvasDocument
  readonly selectedIds: readonly string[]
  readonly includeAttributionBadges: boolean
  readonly board: ExportBoardSize
}

/**
 * 把导出工作台设置换算成导出参数。
 * 默认设置(完整画板、跟随主题、2x)只带角标开关,导出结果与升级前完全一致;
 * 「仅选中」但没有可导出的选中元素时回落为完整画板。
 */
export function resolveExportOptions(
  layout: ExportLayoutPreference,
  input: ResolveExportOptionsInput,
): PngExportOptions {
  const mode = effectiveExportRegion(
    layout,
    input.selectedIds.some((id) => {
      const element = input.document.elements[id]
      return element !== undefined && element.type !== 'connector'
    }),
  )
  const resolved =
    mode === 'board'
      ? null
      : computeExportRegion(input.document, mode, input.selectedIds, input.board)
  return {
    includeAttributionBadges: input.includeAttributionBadges,
    ...(resolved === null ? {} : { region: resolved.region }),
    ...(resolved?.onlyElementIds === undefined ? {} : { onlyElementIds: resolved.onlyElementIds }),
    ...(layout.background === 'theme' ? {} : { background: layout.background }),
    ...(layout.scale === 2 ? {} : { scale: layout.scale }),
  }
}
