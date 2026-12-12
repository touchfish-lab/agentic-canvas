/**
 * src/app —— 组装层:页面布局、Store、单一 Agent 会话源、人机操作日志、双主题与协同装配。
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from 'react'
import { createCanvasStore, deriveAuditTrail, hydrateStoreTransactions } from '../canvas'
import { describeElements } from '../canvas/elementDisplayName'
import {
  attachPersistenceSaver,
  createAppCanvasStorage,
  restoreCanvasFromStorage,
  saveDocumentWithResult,
} from '../canvas/persistence'
import { repairEmptyScenes } from '../canvas/layout/scene'
import { CanvasView, type ElementMoveItem } from '../canvas/renderer/CanvasView'
import { polylineMidpoint } from '../canvas/renderer/connectorPath'
import { useCanvasSnapshot } from '../canvas/renderer/useCanvasSnapshot'
import { InlineTextEditor } from '../canvas/interactions/InlineTextEditor'
import { hasOpenModal } from '../canvas/interactions/modalGuard'
import {
  ATTRIBUTION_PALETTE,
  type AttributionKind,
  deriveElementAttributions,
} from '../canvas/attribution'
import {
  CanvasCollabClient,
  type CollabMode,
  type CollabStatus,
  loadCollabModePreference,
  loadOrCreateSessionPeer,
  saveCollabModePreference,
} from '../canvas/collab'
import {
  exportCanvasAsJson,
  exportCanvasAsPng,
  exportCanvasAsSvg,
  exportCanvasReproBundle,
  parseCanvasReproBundle,
  type ExportOutcome,
  type SerializeCanvasSvgOptions,
} from '../canvas/export'
import { loadExportIncludeBadge, saveExportIncludeBadge } from './exportPreference'
import { checkStructureInvariants } from '../canvas/invariants'
import {
  AgentPanel,
  useAgentHarness,
  type AgentPanelDeps,
  type UseAgentHarnessResult,
} from '../agent/panel'
import {
  createAnthropicProvider,
  createOpenAICompatibleProvider,
  type ThinkingEffort,
} from '../agent/runtime'
import { analyzeCanvasHealth } from '../tools/insights/diagnostics'
import { DraftElementLedger } from './draftElementLedger'
import { MOCK_INLINE_AI_HINT, describeMode, describeModeShort } from './modeLabel'
import {
  SAVE_RECOVERED_NOTICE,
  SaveStatusTracker,
  canExportBackup,
  canRetrySave,
  needsLeaveConfirmation,
  saveBrokenNotice,
  saveShortcutToast,
  saveStatusText,
  saveStatusTitle,
  unavailableSaveStatus,
  type SaveStatus,
} from './saveStatus'
import {
  clearCanvasPromptQueue,
  consumeFirstCanvasPrompt,
  loadCanvasPromptQueue,
  saveCanvasPromptQueue,
  type CanvasPrompt,
} from './canvasPromptQueue'
import { loadAgentMode, resolveAgentMode, saveAgentMode, type AgentMode } from './modePreference'
import {
  activateProviderProfile,
  buildRuntimeFromServerSettings,
  fetchProviderSettings,
  type ProviderSettingsView,
} from './providerSettings'
import type { ModelOptionGroup } from '../agent/panel/ComposerControls'
import { createAppAssembly as createPanelAssembly } from './assembly'
import { useCanvasUndo, type EpisodeRevertPreview } from './useCanvasUndo'
import {
  DEFAULT_SHAPE_SIZE,
  DEFAULT_TEXT_SIZE,
  LOCAL_USER_ACTOR_ID,
  buildConnectorElement,
  buildShapeElement,
  buildTextElement,
  buildUserCreateTransaction,
  buildUserDeleteTransaction,
  buildUserUpdateTransaction,
} from '../canvas/interactions/userTransactions'
import {
  buildSpawnViewport,
  clampSpawnOrigin,
  collectSpawnObstacles,
  resolveElementSpawn,
  resolveSpawnAnchor,
  type SpawnViewport,
} from './elementSpawn'
import { computeConnectorPathPoints, type BoundingBox } from '../shared/geometry'
import { createId } from '../shared/id'
import { DEFAULT_DOCUMENT_STORAGE_KEY, LocalStorageNamespaceAdapter } from '../shared/persistence'
import type { CanvasStore } from '../shared/store'
import {
  createEmptyCanvasDocument,
  type CanvasDocument,
  type CanvasElement,
  type ConnectorElement,
  type Point,
  type ShapeKind,
  type Size,
} from '../shared/element'
import type { AttributedTransaction } from '../shared/transaction'
import type { AgentImage } from '../shared/agent-runtime'
import {
  centerViewportOnBox,
  collectContentBox,
  fitArtboardScale,
  fitViewportToContent,
  resolveViewportReveal,
  resolveWheelPanLimits,
  unionBoxes,
  WHEEL_PAN_FLOOR,
  type ContentFitResult,
  type StageLayout,
  type PanLimits,
} from './viewportFit'
import {
  READABLE_SCALE_FLOOR,
  READABLE_SCALE_PERCENT,
  isBelowReadableScale,
  resolveRightPanelCollapsed,
  type RightPanelChoice,
} from './viewportLayout'
import { useNarrowViewport } from './useNarrowViewport'
import type { MentionedElementRef } from '../agent/skills/catalog'
import { Sidebar } from './ui/Sidebar'
import { AI_COLLAB_LABEL, type NavSurface, type RightTab } from './ui/navSemantics'
import { formatShortcut, withShortcutHint } from './shortcutLabel'
import { loadShortcutsHintSeen, saveShortcutsHintSeen } from './shortcutsHintPreference'
import {
  readSystemPrefersDark,
  resolveEffectiveTheme,
  saveWorkspaceTheme,
  type ResolvedTheme,
} from './workspaceTheme'
import {
  THEME_PRESETS,
  applyThemePresetCssVars,
  getThemePreset,
  resolveActiveThemePreset,
  type DarkThemePresetId,
  type LightThemePresetId,
  type ThemePreset,
  type ThemePresetId,
} from './themePresets'
import { LandingHero } from './ui/LandingHero'
import { SettingsDrawer } from './ui/SettingsDrawer'
import { ThemePickerPopover } from './ui/ThemePickerPopover'
import { TEMPLATES, createTemplateElements, type TemplateId } from './templates'
import {
  MAX_SESSION_TRANSACTIONS,
  copyCanvasAgentSession,
  createCanvasSession,
  deriveCanvasTitleFromPrompt,
  duplicateCanvasSession,
  isDefaultUntitledTitle,
  isDisposableEmptySession,
  loadCanvasSessions,
  nextUntitledCanvasTitle,
  pruneEmptyCanvasSessions,
  renameCanvasSession,
  saveCanvasSessions,
  sortCanvasSessionsByRecency,
  withDocumentTitle,
  type CanvasSession,
  type CanvasSessionState,
} from './canvasSessions'
import { TemplatePreview } from './ui/TemplatePreview'
import {
  NEW_CANVAS_CONFIRM_DESTINATION,
  NEW_CANVAS_CONFIRM_SUMMARY,
  describeCloseCanvasDestination,
  describeCloseCanvasMenuAction,
  describeDeleteCanvasDestination,
} from './canvasDialogCopy'
import { Inspector } from './ui/Inspector'
import { SceneEditor } from './ui/SceneEditor'
import type { SceneElement } from '../shared/element'
import type { SceneSpec } from '../canvas/layout/types'
import { AuditTimeline } from './ui/AuditTimeline'
import { FloatingToolbar, type CanvasToolMode } from './ui/FloatingToolbar'
import { SelectionToolbar } from './ui/SelectionToolbar'
import { Minimap } from './ui/Minimap'
import { CommandPalette } from './ui/CommandPalette'
import { ConfirmDialog } from './ui/ConfirmDialog'
import { ShortcutsHelp } from './ui/ShortcutsHelp'
import {
  buildProviderModelScopeKey,
  loadWorkbenchPreferences,
  sanitizeModelList,
  saveWorkbenchPreferences,
  type WorkbenchPreferences,
} from './modelConfigPreference'
import type { ElementPatchUpdate } from './ui/layoutHelpers'
import {
  ActivityIcon,
  CheckCircleIcon,
  CloseIcon,
  DownloadIcon,
  EditIcon,
  GridIcon,
  HelpIcon,
  MaximizeIcon,
  MinimizeIcon,
  MoonIcon,
  MoreHorizontalIcon,
  PaletteIcon,
  PanelRightIcon,
  RedoIcon,
  SearchIcon,
  ShareIcon,
  SlidersIcon,
  SparklesIcon,
  SunIcon,
  UndoIcon,
} from './ui/icons'

const CANVAS_WIDTH = 1200
const CANVAS_HEIGHT = 800
const CANVAS_SIZE: Size = { width: CANVAS_WIDTH, height: CANVAS_HEIGHT }
const ATTRIBUTION_PREF_KEY = 'ac::canvas::attribution::v1'
/** 首次进入工作台的快捷键提示自动消失的时长(毫秒) */
const SHORTCUTS_HINT_DURATION_MS = 10_000
const MIN_VIEWPORT_SCALE = 0.25
const MAX_VIEWPORT_SCALE = 2.5
const MIN_RIGHT_WIDTH = 300
const MAX_RIGHT_WIDTH = 520

/** 对话输入框下方的发送 / 换行提示: 按平台格式化后传给 Agent 面板(面板层不引用 app 层, issue #157) */
function describeComposerShortcuts(): string {
  return `${formatShortcut(['enter'])} 发送 · ${formatShortcut(['shift', 'enter'])} 换行`
}

/** 全局非阻塞轻提示: 成功与失败两态, 导入 / 导出等跨面板操作的结果统一走这里 */
interface AppToast {
  readonly kind: 'ok' | 'error'
  readonly text: string
}

/**
 * 删除画布时一并清掉它的待发送指令与对话记录(issue #154 起首页列表也能删除画布)。
 * 对话记录延后删除:让对话面板卸载时的落盘先完成,避免刚删掉又被写回来。
 */
function removeCanvasRecords(canvasId: string): void {
  window.setTimeout(() => {
    try {
      window.localStorage.removeItem(`ac::agent::session::v1::${canvasId}`)
    } catch {
      // 忽略本地存储删除异常
    }
  }, 0)
  clearCanvasPromptQueue(canvasId)
}

interface AppShell {
  readonly store: CanvasStore
  readonly storage: LocalStorageNamespaceAdapter
  /** 打开页面时本地存储整体不可用的原因(隐私模式 / 站点数据被拦截); 可用时为 null(issue #159) */
  readonly storageUnavailableReason: string | null
  readonly restoreWarning: string | undefined
  readonly runtime: ReturnType<typeof configuredRuntime>
  readonly sharedRoomParam: string | null
}

const HarnessContext = createContext<UseAgentHarnessResult | null>(null)

function ActiveHarnessProvider({
  deps,
  canvasId,
  previewMode,
  imageMode,
  children,
}: {
  readonly deps: AgentPanelDeps
  readonly canvasId?: string
  readonly previewMode: boolean
  readonly imageMode: 'native' | 'local'
  readonly children: ReactNode
}) {
  const harness = useAgentHarness(deps, canvasId, { previewMode, imageMode })
  return <HarnessContext.Provider value={harness}>{children}</HarnessContext.Provider>
}

function loadAttributionEnabled(): boolean {
  try {
    const saved = window.localStorage?.getItem(ATTRIBUTION_PREF_KEY)
    return saved === 'true'
  } catch {
    return false
  }
}

function saveAttributionEnabled(enabled: boolean): void {
  try {
    window.localStorage?.setItem(ATTRIBUTION_PREF_KEY, enabled ? 'true' : 'false')
  } catch {
    // 忽略存储写入异常
  }
}

function readRoomFromQuery(): string | null {
  if (typeof window === 'undefined' || !window.location?.search) return null
  const raw = new URLSearchParams(window.location.search).get('room')?.trim() ?? ''
  return raw.length > 0 ? raw.slice(0, 128) : null
}

function positiveNumber(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === '') return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined
}

function configuredRuntime(): {
  runtimeProvider?: ReturnType<typeof createOpenAICompatibleProvider>
  runtimeLabel: string
  model?: string
  baseURL?: string
  contextWindow?: number
  outputTokens?: number
} {
  const providerId = import.meta.env.VITE_AGENT_PROVIDER
  const rawModel = import.meta.env.VITE_AGENT_MODEL
  const model = rawModel === undefined || rawModel.trim() === '' ? undefined : rawModel.trim()
  const configuredBaseURL = import.meta.env.VITE_AGENT_BASE_URL
  const contextWindow = positiveNumber(import.meta.env.VITE_AGENT_CONTEXT_WINDOW)
  const outputTokens = positiveNumber(import.meta.env.VITE_AGENT_OUTPUT_TOKENS)
  if (providerId === 'openai-compatible') {
    const baseURL = configuredBaseURL ?? '/api/openai'
    return {
      runtimeProvider: createOpenAICompatibleProvider({
        baseURL,
        imageSupport: import.meta.env.VITE_AGENT_IMAGE_MODE !== 'local',
      }),
      runtimeLabel: 'OpenAI',
      ...(model === undefined ? {} : { model }),
      baseURL,
      ...(contextWindow === undefined ? {} : { contextWindow }),
      ...(outputTokens === undefined ? {} : { outputTokens }),
    }
  }
  if (providerId === 'anthropic') {
    const baseURL = configuredBaseURL ?? '/api/anthropic'
    return {
      runtimeProvider: createAnthropicProvider({
        baseURL,
        imageSupport: import.meta.env.VITE_AGENT_IMAGE_MODE !== 'local',
      }),
      runtimeLabel: 'Anthropic',
      ...(model === undefined ? {} : { model }),
      baseURL,
      ...(contextWindow === undefined ? {} : { contextWindow }),
      ...(outputTokens === undefined ? {} : { outputTokens }),
    }
  }
  return { runtimeLabel: 'Mock' }
}

function createAppShell(): AppShell {
  // localStorage 完全不可访问时这里会退到内存后端, 应用照常可用, 保存状态如实显示「当前不会保存」
  const { storage, unavailableReason } = createAppCanvasStorage()
  const store = createCanvasStore()
  const { warning } = restoreCanvasFromStorage(store, storage)
  // 旧版误删场景子元素后只剩句柄:启动时按 spec 自愈,避免空白画布
  const repaired = repairEmptyScenes(store.getDocument())
  if (repaired.repaired > 0) store.reset(repaired.document)
  return {
    store,
    storage,
    storageUnavailableReason: unavailableReason,
    restoreWarning:
      repaired.repaired > 0
        ? `${repaired.repaired} 个场景的子元素缺失, 已按保存的 spec 自动恢复`
        : warning,
    runtime: configuredRuntime(),
    sharedRoomParam: readRoomFromQuery(),
  }
}

interface CollabIdentityProviders {
  readonly getLocalActorIds: () => ReadonlySet<string>
  readonly getPeerNames: () => Readonly<Record<string, string>>
  readonly setPeerNames: (next: Readonly<Record<string, string>>) => void
}

function createCollabIdentityStore(
  localActorIds: ReadonlySet<string>,
  initialPeerNames: Readonly<Record<string, string>>,
): CollabIdentityProviders {
  let currentPeerNames = initialPeerNames
  return {
    getLocalActorIds: () => localActorIds,
    getPeerNames: () => currentPeerNames,
    setPeerNames: (next) => {
      currentPeerNames = next
    },
  }
}

function buildPeerNameDirectory(
  peers: readonly { readonly actorId: string; readonly name: string }[],
  selfActorId: string,
  localUserName: string,
): Readonly<Record<string, string>> {
  const map: Record<string, string> = {}
  for (const peer of peers) {
    map[peer.actorId] = peer.name
  }
  const trimmedSelf = localUserName.trim()
  if (trimmedSelf !== '') {
    map[selfActorId] = trimmedSelf
    map[LOCAL_USER_ACTOR_ID] = trimmedSelf
  }
  return map
}

function createPanelDepsFor(
  store: CanvasStore,
  mode: AgentMode,
  runtime: ReturnType<typeof configuredRuntime>,
  effectiveModel: string | undefined,
  thinkingEffort: ThinkingEffort,
  collabIdentity?: CollabIdentityProviders,
  getMentionedIds?: () => readonly string[],
): ReturnType<typeof createPanelAssembly>['panelDeps'] {
  const useReal = resolveAgentMode(mode, runtime.runtimeProvider !== undefined) === 'real'
  return createPanelAssembly(store, {
    ...(useReal && runtime.runtimeProvider !== undefined
      ? { runtimeProvider: runtime.runtimeProvider }
      : {}),
    ...(collabIdentity === undefined
      ? {}
      : {
          getLocalActorIds: collabIdentity.getLocalActorIds,
          getPeerNames: collabIdentity.getPeerNames,
        }),
    ...(getMentionedIds === undefined ? {} : { getMentionedIds }),
    runtimeConfig: {
      ...(useReal && effectiveModel !== undefined ? { model: effectiveModel } : {}),
      ...(useReal && runtime.baseURL !== undefined ? { baseURL: runtime.baseURL } : {}),
      ...(useReal && runtime.contextWindow !== undefined
        ? { contextWindow: runtime.contextWindow }
        : {}),
      ...(useReal && runtime.outputTokens !== undefined
        ? { outputTokens: runtime.outputTokens }
        : {}),
      options: { thinkingEffort },
    },
  }).panelDeps
}

function useCanvasScale(
  stageRef: RefObject<HTMLDivElement | null>,
  width: number,
  height: number,
  enabled: boolean,
): number {
  const [scale, setScale] = useState(1)

  useEffect(() => {
    if (!enabled) return
    const element = stageRef.current
    if (element === null) return
    const update = () => {
      const rect = element.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      // 自动适配有可读下限(issue #153): 舞台放不下完整画板时停在 50%, 余下部分靠平移查看, 不再继续缩小
      setScale(fitArtboardScale(rect, { width, height }, READABLE_SCALE_FLOOR))
    }
    update()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    observer?.observe(element)
    window.addEventListener('resize', update)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', update)
    }
  }, [stageRef, width, height, enabled])

  return scale
}

/**
 * 「适应」进入内容适配态(有元素超出画板)后, 随舞台尺寸变化重新计算缩放与平移并经 applyFit 写回视图,
 * 与原先按画板自适应跟随舞台尺寸的行为一致(窗口缩放、右侧舱折叠等)。
 * 适配目标只在点击「适应」时确定, 之后元素增删不会自行改变视图。
 */
function useContentFit(
  stageRef: RefObject<HTMLDivElement | null>,
  contentBox: BoundingBox | null,
  enabled: boolean,
  applyFit: (fit: ContentFitResult) => void,
): void {
  useEffect(() => {
    if (!enabled || contentBox === null) return
    const element = stageRef.current
    if (element === null) return
    const update = () => {
      const fit = measureContentFit(element, contentBox)
      if (fit !== null) applyFit(fit)
    }
    update()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    observer?.observe(element)
    window.addEventListener('resize', update)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', update)
    }
  }, [stageRef, contentBox, enabled, applyFit])
}

/** 自下而上累加 offsetLeft / offsetTop, 得到元素相对祖先的未变换布局位置; 链路不通时返回 null */
function layoutOffsetWithin(element: HTMLElement, ancestor: HTMLElement): Point | null {
  let x = 0
  let y = 0
  let node: HTMLElement | null = element
  while (node !== null && node !== ancestor) {
    x += node.offsetLeft
    y += node.offsetTop
    node = node.offsetParent instanceof HTMLElement ? node.offsetParent : null
  }
  return node === ancestor ? { x, y } : null
}

/**
 * 解析计算样式里的 transform-origin(兼容 px 与百分比写法), 换算为相对画板 (0,0) 的偏移。
 * 画板外框有边框, 百分比基准取外框尺寸, 再扣掉边框得到画板坐标系下的原点。
 */
function resolveCanvasTransformOrigin(frame: HTMLElement, canvasInset: Point): Point | null {
  const [xToken, yToken] = window.getComputedStyle(frame).transformOrigin.split(/\s+/)
  if (xToken === undefined || yToken === undefined) return null
  const resolveAxis = (token: string, basis: number): number | null => {
    const value = Number.parseFloat(token)
    if (!Number.isFinite(value)) return null
    return token.endsWith('%') ? (value / 100) * basis : value
  }
  const x = resolveAxis(xToken, frame.offsetWidth)
  const y = resolveAxis(yToken, frame.offsetHeight)
  if (x === null || y === null) return null
  return { x: x - canvasInset.x, y: y - canvasInset.y }
}

/**
 * 读取舞台与画板的实时布局(未变换的画板位置、舞台内边距、变换原点); 无布局(或尚未挂载)时返回 null。
 *
 * 画板的平移缩放带过渡动画, 这里刻意不读画板的实时变换矩形, 而是取未变换的布局位置
 * (offsetLeft / offsetTop 不受 transform 影响), 调用方再代入当前 panOffset / 缩放,
 * 这样动画进行期间点击工具条, 落点也按动画结束后的视图计算。
 */
function measureStageLayout(stage: HTMLElement | null): StageLayout | null {
  if (stage === null) return null
  const frame = stage.querySelector<HTMLElement>('.canvas-frame')
  if (frame === null) return null
  const stageRect = stage.getBoundingClientRect()
  if (stageRect.width <= 0 || stageRect.height <= 0) return null
  const layout = layoutOffsetWithin(frame, stage)
  if (layout === null) return null

  const stageStyle = window.getComputedStyle(stage)
  const canvasInset = { x: frame.clientLeft, y: frame.clientTop }
  const transformOrigin = resolveCanvasTransformOrigin(frame, canvasInset) ?? {
    // 样式里画板以顶部中点为变换原点; 读不到计算样式时按同一规则兜底
    x: CANVAS_WIDTH / 2,
    y: 0,
  }
  return {
    stageRect: {
      x: stageRect.left,
      y: stageRect.top,
      width: stageRect.width,
      height: stageRect.height,
    },
    // 舞台上下内边距即顶部视口工具条与底部工具岛预留的占位, 内容不落入其中
    paddingTop: Number.parseFloat(stageStyle.paddingTop),
    paddingBottom: Number.parseFloat(stageStyle.paddingBottom),
    canvasOrigin: {
      x: stageRect.left + stage.clientLeft + layout.x + canvasInset.x,
      y: stageRect.top + stage.clientTop + layout.y + canvasInset.y,
    },
    transformOrigin,
  }
}

/** 在舞台布局上代入当前平移缩放, 得到画板坐标 ↔ 页面坐标的视口投影 */
function measureSpawnViewport(
  stage: HTMLElement | null,
  pan: Point,
  scale: number,
): SpawnViewport | null {
  const layout = measureStageLayout(stage)
  return layout === null ? null : buildSpawnViewport({ ...layout, pan, scale })
}

/** 舞台内压在画布上方的悬浮遮挡物(小地图)矩形 */
function collectStageOccluders(stage: HTMLElement): BoundingBox[] {
  return Array.from(stage.querySelectorAll<HTMLElement>('.canvas-minimap')).map((node) => {
    const rect = node.getBoundingClientRect()
    return { x: rect.left, y: rect.top, width: rect.width, height: rect.height }
  })
}

const STAGE_HUD_SELECTOR =
  '.zoom-pill, .floating-toolbar, .selection-toolbar, .canvas-minimap, .minimap-collapsed-btn, .attribution-legend, .template-card, .shortcuts-hint-toast, .canvas-context-menu'

function isStageHudTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(STAGE_HUD_SELECTOR) !== null
}

/** 统一不同鼠标驱动与浏览器的 wheel 位移量纲（像素 / 行 / 页） */
function normalizeWheelDelta(delta: number, deltaMode: number): number {
  if (deltaMode === 1) return delta * 24
  if (deltaMode === 2) return delta * 240
  return delta
}

/** 单向边界夹取：阻止继续向界外滑动，且不把已越界位置在反向或轻触时瞬移弹回 */
function clampDeltaTowardsRange(current: number, delta: number, min: number, max: number): number {
  const next = current + delta
  if (delta < 0) return Math.min(current, Math.max(min, next))
  if (delta > 0) return Math.max(current, Math.min(max, next))
  return current
}

/** 读取舞台实时布局, 计算让全部元素完整进入视野的「适应」视图; 无布局时返回 null */
function measureContentFit(
  stage: HTMLElement,
  contentBox: BoundingBox | null,
): ContentFitResult | null {
  const layout = measureStageLayout(stage)
  if (layout === null) return null
  return fitViewportToContent({
    layout,
    contentBox,
    canvasSize: CANVAS_SIZE,
    occluders: collectStageOccluders(stage),
    minScale: MIN_VIEWPORT_SCALE,
    maxScale: MAX_VIEWPORT_SCALE,
  })
}

/**
 * 滚轮平移允许的范围: 保底 ±800 / ±600, 内容超出画板时按内容范围放大。
 * 结果只取决于缩放与布局(与当前平移无关); 无法测量布局时返回保底范围。
 */
function measureWheelPanLimits(
  stage: HTMLElement | null,
  scale: number,
  region: BoundingBox,
): PanLimits {
  const layout = measureStageLayout(stage)
  const limits =
    layout === null
      ? null
      : resolveWheelPanLimits({ source: { ...layout, pan: { x: 0, y: 0 }, scale }, region })
  return (
    limits ?? {
      x: { min: -WHEEL_PAN_FLOOR.x, max: WHEEL_PAN_FLOOR.x },
      y: { min: -WHEEL_PAN_FLOOR.y, max: WHEEL_PAN_FLOOR.y },
    }
  )
}

/**
 * 用户此刻是否正在输入: 焦点落在可编辑控件里, 且其中有尚未提交的内容。
 * 只看焦点不够 —— 发送指令后焦点仍留在输入框, 这时不应把视图跟随判成「正在输入」。
 */
function isEditableDraftActive(): boolean {
  const active = document.activeElement
  if (!(active instanceof HTMLElement)) return false
  const isTextField =
    active instanceof HTMLTextAreaElement ||
    (active instanceof HTMLInputElement &&
      !['button', 'checkbox', 'color', 'file', 'radio', 'range', 'submit'].includes(active.type))
  if (!active.isContentEditable && !isTextField) return false
  const draft = active.isContentEditable
    ? (active.textContent ?? '')
    : (active as HTMLInputElement | HTMLTextAreaElement).value
  return draft.trim() !== ''
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 校验并规范化导入的画布 JSON 或故障复现包（保证 schemaVersion 与结构不变量完备） */
function normalizeImportedCanvasPayload(
  raw: string,
  fallbackTitle: string,
): {
  readonly document: CanvasDocument
  readonly transactions: readonly AttributedTransaction[]
  readonly selectedIds: readonly string[]
  readonly title: string
} {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error('JSON 解析失败，请检查文件内容')
  }
  if (!isPlainRecord(parsed)) {
    throw new Error('不支持的画布 JSON 格式')
  }

  const normalizeDoc = (
    candidate: Record<string, unknown>,
    titleFallback: string,
  ): CanvasDocument => {
    if (!isPlainRecord(candidate.elements)) {
      throw new Error('画布数据缺少合法的 elements 对象')
    }
    const elements = candidate.elements as Record<string, CanvasElement>
    checkStructureInvariants(elements)
    const base = createEmptyCanvasDocument({
      ...(typeof candidate.id === 'string' && candidate.id.trim() !== ''
        ? { id: candidate.id.trim() }
        : {}),
      title:
        typeof candidate.title === 'string' && candidate.title.trim() !== ''
          ? candidate.title.trim()
          : titleFallback,
    })
    return {
      ...base,
      schemaVersion:
        typeof candidate.schemaVersion === 'number' && Number.isFinite(candidate.schemaVersion)
          ? candidate.schemaVersion
          : base.schemaVersion,
      createdAt:
        typeof candidate.createdAt === 'number' && Number.isFinite(candidate.createdAt)
          ? candidate.createdAt
          : base.createdAt,
      updatedAt:
        typeof candidate.updatedAt === 'number' && Number.isFinite(candidate.updatedAt)
          ? candidate.updatedAt
          : Date.now(),
      elements,
    }
  }

  if (parsed.kind === 'agentic-canvas-repro') {
    const bundle = parseCanvasReproBundle(raw)
    const title = bundle.title.trim() || fallbackTitle
    const document = normalizeDoc(bundle.document as unknown as Record<string, unknown>, title)
    const selectedIds = bundle.selectedIds.filter(
      (id): id is string =>
        typeof id === 'string' && Object.prototype.hasOwnProperty.call(document.elements, id),
    )
    return {
      document,
      transactions: bundle.transactions,
      selectedIds,
      title,
    }
  }

  const title =
    typeof parsed.title === 'string' && parsed.title.trim() !== ''
      ? parsed.title.trim()
      : fallbackTitle
  const document = normalizeDoc(parsed, title)
  return {
    document,
    transactions: [],
    selectedIds: [],
    title,
  }
}

export interface AppProps {
  /** 首屏自动同步服务端 `/api/settings/providers` 配置；单测环境默认关闭以避免干扰无服务端 fetch 桩 */
  readonly autoSyncProviderSettings?: boolean
}

export function App({ autoSyncProviderSettings = import.meta.env.MODE !== 'test' }: AppProps = {}) {
  const [{ store, storage, storageUnavailableReason, restoreWarning, runtime, sharedRoomParam }] =
    useState(createAppShell)
  const [modePreference, setModePreference] = useState(loadAgentMode)
  const [workbenchPrefs, setWorkbenchPrefs] =
    useState<WorkbenchPreferences>(loadWorkbenchPreferences)
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(readSystemPrefersDark)

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)')
    if (!mq) return
    const handleChange = (event: MediaQueryListEvent) => {
      setSystemPrefersDark(event.matches)
    }
    mq.addEventListener?.('change', handleChange)
    return () => {
      mq.removeEventListener?.('change', handleChange)
    }
  }, [])

  const effectiveTheme: ResolvedTheme = resolveEffectiveTheme(
    workbenchPrefs.theme,
    systemPrefersDark,
  )
  const activePreset = resolveActiveThemePreset(
    effectiveTheme,
    workbenchPrefs.lightPreset,
    workbenchPrefs.darkPreset,
  )

  const [mentionHolder] = useState(() => {
    let ids: readonly string[] = []
    return {
      get: () => ids,
      set: (next: readonly string[]) => {
        ids = next
      },
    }
  })
  const handleMentionedIdsChange = useCallback(
    (ids: readonly string[]) => {
      mentionHolder.set(ids)
    },
    [mentionHolder],
  )

  const updateWorkbenchPrefs = useCallback((patch: Partial<WorkbenchPreferences>) => {
    if (patch.theme !== undefined) {
      saveWorkspaceTheme(patch.theme)
    }
    const normalizedPatch: Partial<WorkbenchPreferences> =
      patch.customModel !== undefined ? { ...patch, customModel: patch.customModel.trim() } : patch
    setWorkbenchPrefs((prev) => {
      const next = { ...prev, ...normalizedPatch }
      saveWorkbenchPreferences(next)
      return next
    })
  }, [])

  const handleSelectPreset = useCallback(
    (presetId: ThemePresetId) => {
      const preset = getThemePreset(presetId)
      updateWorkbenchPrefs(
        preset.polarity === 'dark'
          ? {
              darkPreset: preset.id as DarkThemePresetId,
              ...(effectiveTheme !== 'dark' ? { theme: 'dark' } : {}),
            }
          : {
              lightPreset: preset.id as LightThemePresetId,
              ...(effectiveTheme !== 'light' ? { theme: 'light' } : {}),
            },
      )
    },
    [effectiveTheme, updateWorkbenchPrefs],
  )

  const imageMode: 'native' | 'local' =
    import.meta.env.VITE_AGENT_IMAGE_MODE === 'local' ? 'local' : 'native'
  const [serverProviderSettings, setServerProviderSettings] = useState<ProviderSettingsView | null>(
    null,
  )
  const [providerSettingsLoading, setProviderSettingsLoading] = useState(autoSyncProviderSettings)
  const settingsReqSeqRef = useRef(0)
  const [appToast, setAppToast] = useState<AppToast | null>(null)

  useEffect(() => {
    if (appToast === null) return
    const timer = window.setTimeout(() => setAppToast(null), 3200)
    return () => window.clearTimeout(timer)
  }, [appToast])

  // 保存状态(issue #159): 画布文档、会话列表、待发送队列三处本地写入的结果都汇到这里,
  // 顶栏照它显示真实的保存状态, 不再是一段写死的「已自动保存」
  const [saveTracker] = useState(
    () =>
      new SaveStatusTracker(
        storageUnavailableReason === null ? undefined : unavailableSaveStatus(),
      ),
  )
  const saveStatus = useSyncExternalStore(saveTracker.subscribe, saveTracker.getSnapshot)

  // 保存状态变坏或恢复时弹一次全局轻提示; 连续失败不重复打扰, 顶栏状态会一直在
  useEffect(
    () =>
      saveTracker.onTransition((transition, status) => {
        if (transition === 'broken') setAppToast(saveBrokenNotice(status))
        else if (transition === 'recovered') setAppToast(SAVE_RECOVERED_NOTICE)
      }),
    [saveTracker],
  )

  useEffect(() => {
    if (!autoSyncProviderSettings) return
    let cancelled = false
    const reqSeq = settingsReqSeqRef.current + 1
    settingsReqSeqRef.current = reqSeq
    void fetchProviderSettings()
      .then((next) => {
        if (!cancelled && settingsReqSeqRef.current === reqSeq && next !== null) {
          setServerProviderSettings(next)
        }
      })
      .finally(() => {
        if (!cancelled && settingsReqSeqRef.current === reqSeq) {
          setProviderSettingsLoading(false)
        }
      })
    return () => {
      cancelled = true
    }
  }, [autoSyncProviderSettings])

  const activeRuntime = useMemo(
    () =>
      serverProviderSettings !== null
        ? buildRuntimeFromServerSettings(serverProviderSettings, runtime, imageMode !== 'local')
        : runtime,
    [serverProviderSettings, runtime, imageMode],
  )

  const providerModelScopeKey = useMemo(
    () =>
      buildProviderModelScopeKey(
        serverProviderSettings?.activePreset ?? activeRuntime.runtimeLabel,
        serverProviderSettings?.baseURL ?? activeRuntime.baseURL,
      ),
    [
      activeRuntime.baseURL,
      activeRuntime.runtimeLabel,
      serverProviderSettings?.activePreset,
      serverProviderSettings?.baseURL,
    ],
  )
  const configuredModels = useMemo(() => {
    if (activeRuntime.runtimeProvider === undefined) return [] as readonly string[]
    const activeProfile = serverProviderSettings?.profiles?.find(
      (item) => item.id === serverProviderSettings.activeProfileId,
    )
    const extra = workbenchPrefs.extraModelsByProvider[providerModelScopeKey] ?? []
    return sanitizeModelList([activeRuntime.model, ...(activeProfile?.models ?? []), ...extra])
  }, [
    activeRuntime.model,
    activeRuntime.runtimeProvider,
    providerModelScopeKey,
    serverProviderSettings,
    workbenchPrefs.extraModelsByProvider,
  ])
  const modelGroups = useMemo<readonly ModelOptionGroup[]>(() => {
    const profiles = serverProviderSettings?.profiles ?? []
    if (profiles.length > 0) {
      return profiles
        .map((profile) => {
          const isActive = profile.id === serverProviderSettings?.activeProfileId
          const scopeKey = buildProviderModelScopeKey(profile.preset, profile.baseURL)
          const extra = workbenchPrefs.extraModelsByProvider[scopeKey] ?? []
          const models = sanitizeModelList([profile.model, ...profile.models, ...extra])
          return {
            profileId: profile.id,
            providerLabel: profile.name,
            defaultModel: profile.model,
            models,
            isActiveProvider: isActive,
          }
        })
        .filter((group) => group.models.length > 0)
    }
    if (configuredModels.length === 0) return []
    return [
      {
        providerLabel: activeRuntime.runtimeLabel,
        defaultModel: activeRuntime.model,
        models: configuredModels,
        isActiveProvider: true,
      },
    ]
  }, [
    activeRuntime.model,
    activeRuntime.runtimeLabel,
    configuredModels,
    serverProviderSettings,
    workbenchPrefs.extraModelsByProvider,
  ])
  const effectiveModel =
    workbenchPrefs.customModel !== '' && configuredModels.includes(workbenchPrefs.customModel)
      ? workbenchPrefs.customModel
      : activeRuntime.model
  const agentMode = resolveAgentMode(
    modePreference.mode,
    activeRuntime.runtimeProvider !== undefined,
  )
  const runtimeLabel = agentMode === 'real' ? activeRuntime.runtimeLabel : 'Mock'
  const runtimeModel = agentMode === 'real' ? effectiveModel : undefined
  const handleExtraModelsChange = useCallback(
    (scopeKey: string, models: readonly string[]) => {
      const cleaned = sanitizeModelList(models)
      const nextMap: Record<string, readonly string[]> = {
        ...workbenchPrefs.extraModelsByProvider,
      }
      if (cleaned.length > 0) {
        nextMap[scopeKey] = cleaned
      } else {
        delete nextMap[scopeKey]
      }
      const nextCustomModel =
        scopeKey === providerModelScopeKey &&
        workbenchPrefs.customModel !== '' &&
        workbenchPrefs.customModel !== activeRuntime.model &&
        !cleaned.includes(workbenchPrefs.customModel)
          ? ''
          : workbenchPrefs.customModel
      updateWorkbenchPrefs({
        extraModelsByProvider: nextMap,
        ...(nextCustomModel !== workbenchPrefs.customModel ? { customModel: nextCustomModel } : {}),
      })
    },
    [
      activeRuntime.model,
      providerModelScopeKey,
      updateWorkbenchPrefs,
      workbenchPrefs.customModel,
      workbenchPrefs.extraModelsByProvider,
    ],
  )
  const modeOptions = useMemo(
    () => [
      { value: 'mock', label: '离线演示' },
      ...(activeRuntime.runtimeProvider === undefined
        ? []
        : [{ value: 'real', label: describeMode(activeRuntime.runtimeLabel, effectiveModel) }]),
    ],
    [activeRuntime, effectiveModel],
  )

  const handleModeChange = useCallback((next: string) => {
    const mode: AgentMode = next === 'real' ? 'real' : 'mock'
    setModePreference({ mode })
    saveAgentMode(mode)
  }, [])

  const handleProviderSettingsSaved = useCallback(
    (next: ProviderSettingsView) => {
      // 递增请求序号使所有在途 GET 响应自动作废，避免旧快照覆盖最新保存结果
      settingsReqSeqRef.current += 1
      setProviderSettingsLoading(false)
      const prev = serverProviderSettings
      setServerProviderSettings(next)
      const providerOrModelChanged =
        prev === null ||
        prev.activePreset !== next.activePreset ||
        prev.protocol !== next.protocol ||
        prev.model !== next.model ||
        !next.configured
      if (providerOrModelChanged && workbenchPrefs.customModel !== '') {
        updateWorkbenchPrefs({ customModel: '' })
      }
      if (next.configured) {
        handleModeChange('real')
      } else {
        handleModeChange('mock')
      }
    },
    [handleModeChange, serverProviderSettings, updateWorkbenchPrefs, workbenchPrefs.customModel],
  )

  const handleSelectProviderModel = useCallback(
    (profileId: string, modelId: string) => {
      void activateProviderProfile(profileId, modelId)
        .then((updated) => {
          handleProviderSettingsSaved(updated)
          updateWorkbenchPrefs({ customModel: '' })
        })
        .catch((error) => {
          setAppToast({
            kind: 'error',
            text: error instanceof Error ? error.message : '切换服务商模型失败',
          })
        })
    },
    [handleProviderSettingsSaved, updateWorkbenchPrefs],
  )

  const [sessionsLoad] = useState(loadCanvasSessions)
  const [sessionState, setSessionState] = useState<CanvasSessionState>(() => {
    if (sessionsLoad.state) return sessionsLoad.state
    const session = createCanvasSession('未命名画布', store.getDocument())
    return { sessions: [session], activeId: session.id }
  })
  const sessionsWarning = sessionsLoad.warning
  const { sessions, activeId } = sessionState
  const activeIdRef = useRef(activeId)
  const activeSession = sessions.find((session) => session.id === activeId) ?? sessions[0]

  const [started, setStarted] = useState(
    () =>
      sharedRoomParam !== null ||
      Object.keys(activeSession?.document.elements ?? {}).length > 0 ||
      restoreWarning !== undefined ||
      sessionsWarning !== undefined,
  )
  const [view, setView] = useState<'feed' | 'canvas'>(() =>
    sharedRoomParam !== null ||
    Object.keys(activeSession?.document.elements ?? {}).length > 0 ||
    restoreWarning !== undefined ||
    sessionsWarning !== undefined
      ? 'canvas'
      : 'feed',
  )
  const [initialPrompt, setInitialPrompt] = useState<string | undefined>(undefined)
  const [initialImages, setInitialImages] = useState<readonly AgentImage[]>([])
  const [conversationKey, setConversationKey] = useState(0)
  const [canvasPrompts, setCanvasPrompts] = useState<readonly CanvasPrompt[]>(() =>
    loadCanvasPromptQueue(activeSession?.id ?? 'default'),
  )
  const [settingsOpen, setSettingsOpen] = useState(false)
  // 设置抽屉打开后要定位到的区域(issue #165):从错误气泡「打开设置」进来时定位到供应商配置,关闭后清空
  const [settingsLocate, setSettingsLocate] = useState<'provider' | null>(null)
  // 稳定的关闭回调:设置抽屉的焦点与 Esc 副作用以它为依赖,引用一旦变化就会在 App 重渲染时
  // 把焦点抢回抽屉面板,导致压在抽屉上的确认弹窗关闭后焦点无法归还给触发按钮
  const closeSettings = useCallback(() => {
    setSettingsOpen(false)
    setSettingsLocate(null)
  }, [])
  /** 错误气泡「打开设置」(issue #165):打开设置抽屉并直接定位到供应商配置 */
  const openProviderSettings = useCallback(() => {
    setSettingsLocate('provider')
    setSettingsOpen(true)
  }, [])

  // 全局快捷键 Ctrl+, / Cmd+, 打开或关闭独立设置页（桌面应用与主流 Agent 约定）
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        !(event.metaKey || event.ctrlKey) ||
        event.altKey ||
        event.shiftKey ||
        event.key !== ','
      ) {
        return
      }
      if (hasOpenModal() && !settingsOpen) return
      event.preventDefault()
      if (settingsOpen) {
        closeSettings()
      } else {
        setSettingsOpen(true)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [closeSettings, settingsOpen])
  const [confirmClearAllOpen, setConfirmClearAllOpen] = useState(false)
  // 首页「最近画布」列表里待删除的画布(issue #154):非 null 时显示删除确认弹窗
  const [deleteCanvasId, setDeleteCanvasId] = useState<string | null>(null)
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false)
  // 右侧面板是否收起(issue #153): 用户的选择优先; 尚未选择时由窗口宽度决定默认态(窄窗口默认收起, 给画布留出可读视野)。
  // 记的是「选择」而不是当前折叠态, 所以调整窗口大小只影响默认态, 不会改写用户已经展开 / 收起的结果
  const narrowViewport = useNarrowViewport()
  const [rightPanelChoice, setRightPanelChoice] = useState<RightPanelChoice>(null)
  const rightCollapsed = resolveRightPanelCollapsed(rightPanelChoice, narrowViewport)
  /** 用户点面板开关 / 面板内收起, 或某个入口为了给用户看内容而展开面板, 都算用户对右侧面板做出的选择 */
  const setRightCollapsed = useCallback((collapsed: boolean) => {
    setRightPanelChoice(collapsed)
  }, [])
  // 右侧面板当前标签与「最近操作面」归属 App(issue #155):首页主导航也要能把用户直接送到执行历史
  // (右侧「操作日志」标签),且二者与视图、折叠态共同决定左侧主导航高亮
  const [rightTab, setRightTab] = useState<RightTab>('agent')
  const [navSurface, setNavSurface] = useState<NavSurface>('canvas')
  /** 切到右侧某个标签:被切到的面板就是用户当前操作的面,主导航高亮随之同步 */
  const openRightTab = useCallback((tab: RightTab) => {
    setNavSurface('panel')
    setRightTab(tab)
  }, [])
  /** 离开工作区回到首页时复位右侧面板与导航高亮(此前这两项是 WorkspaceShell 的局部状态,随卸载丢失) */
  const resetWorkbenchPanels = useCallback(() => {
    setRightTab('agent')
    setNavSurface('canvas')
  }, [])
  const [zenMode, setZenMode] = useState(false)
  const zenRestoreRef = useRef<{
    readonly sidebarCollapsed: boolean
    readonly rightCollapsed: boolean
  } | null>(null)
  // 归因着色与图例筛选状态 (A3 / P1)
  const [attributionEnabled, setAttributionEnabled] = useState(loadAttributionEnabled)

  // 专注模式临时把两侧面板都收起, 退出时把进入专注前的折叠态原样写回: 写回的是「用户选择」,
  // 所以即使专注期间改了窗口宽度, 退出后也回到进入前的样子(issue #153 之后折叠态默认值会随窗口宽度变化)
  const handleToggleZenMode = useCallback(
    (force?: boolean) => {
      const next = force ?? !zenMode
      if (next === zenMode) return
      if (next) {
        zenRestoreRef.current = { sidebarCollapsed, rightCollapsed }
        setSidebarCollapsed(true)
        setRightCollapsed(true)
        setZenMode(true)
      } else {
        const restored = zenRestoreRef.current
        zenRestoreRef.current = null
        if (restored !== null) {
          setSidebarCollapsed(restored.sidebarCollapsed)
          setRightCollapsed(restored.rightCollapsed)
        }
        setZenMode(false)
      }
    },
    [rightCollapsed, setRightCollapsed, sidebarCollapsed, zenMode],
  )

  useEffect(() => {
    if (!settingsOpen) return
    let cancelled = false
    const reqSeq = settingsReqSeqRef.current + 1
    settingsReqSeqRef.current = reqSeq
    void fetchProviderSettings().then((next) => {
      if (!cancelled && settingsReqSeqRef.current === reqSeq && next !== null) {
        setServerProviderSettings(next)
        setProviderSettingsLoading(false)
      }
    })
    return () => {
      cancelled = true
    }
  }, [settingsOpen])

  const [selfPeer] = useState(loadOrCreateSessionPeer)
  const effectiveRoomId = sharedRoomParam ?? activeSession?.id ?? 'default-room'
  const [collabMode, setCollabMode] = useState<CollabMode>(() =>
    sharedRoomParam !== null ? 'collab' : loadCollabModePreference(),
  )
  const collabClientRef = useRef<CanvasCollabClient | null>(null)
  const [collabStatus, setCollabStatus] = useState<CollabStatus>(() => ({
    mode: collabMode,
    state: collabMode === 'collab' ? 'connecting' : 'standalone',
    roomId: effectiveRoomId,
    self: selfPeer,
    peers: collabMode === 'collab' ? [selfPeer] : [],
  }))

  const [collabIdentity] = useState(() =>
    createCollabIdentityStore(
      new Set([LOCAL_USER_ACTOR_ID, selfPeer.actorId]),
      buildPeerNameDirectory(collabStatus.peers, selfPeer.actorId, workbenchPrefs.userName),
    ),
  )
  useEffect(() => {
    collabIdentity.setPeerNames(
      buildPeerNameDirectory(collabStatus.peers, selfPeer.actorId, workbenchPrefs.userName),
    )
  }, [collabIdentity, collabStatus.peers, selfPeer.actorId, workbenchPrefs.userName])

  const basePanelDeps = useMemo(
    () =>
      createPanelDepsFor(
        store,
        agentMode,
        activeRuntime,
        effectiveModel,
        workbenchPrefs.thinkingEffort,
        collabIdentity,
        mentionHolder.get,
      ),
    [
      store,
      agentMode,
      activeRuntime,
      effectiveModel,
      workbenchPrefs.thinkingEffort,
      collabIdentity,
      mentionHolder,
    ],
  )

  useEffect(() => {
    const client = new CanvasCollabClient({
      store,
      roomId: effectiveRoomId,
      mode: collabMode,
      peer: selfPeer,
    })
    collabClientRef.current = client
    let disposed = false
    const unsub = client.subscribe((next) => {
      if (!disposed) setCollabStatus(next)
    })
    queueMicrotask(() => {
      if (!disposed) setCollabStatus(client.getStatus())
    })
    return () => {
      disposed = true
      unsub()
      client.dispose()
      collabClientRef.current = null
    }
    // 仅在 store 或初始身份变化时重建实例
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, selfPeer])

  useEffect(() => {
    collabClientRef.current?.setRoom(effectiveRoomId)
  }, [effectiveRoomId])

  const handleCollabModeChange = useCallback((nextMode: CollabMode) => {
    setCollabMode(nextMode)
    saveCollabModePreference(nextMode)
    collabClientRef.current?.setMode(nextMode)
  }, [])

  const appRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    document.documentElement.dataset.theme = effectiveTheme
    document.documentElement.dataset.preset = activePreset.id
    document.documentElement.style.colorScheme = effectiveTheme
    applyThemePresetCssVars(document.documentElement, activePreset)
    if (appRef.current !== null) {
      applyThemePresetCssVars(appRef.current, activePreset)
    }
  }, [activePreset, effectiveTheme])

  useEffect(
    () =>
      attachPersistenceSaver(store, storage, DEFAULT_DOCUMENT_STORAGE_KEY, (result) => {
        // 写入结果已由自动保存算出, 这里只并入保存状态
        saveTracker.report('document', result, store.getDocument())
      }),
    [saveTracker, store, storage],
  )
  useEffect(() => {
    activeIdRef.current = activeId
  }, [activeId])

  useEffect(() => {
    saveTracker.run('sessions', sessionState, () => saveCanvasSessions(sessionState))
  }, [saveTracker, sessionState])

  useEffect(() => {
    const canvasId = activeSession?.id ?? 'default'
    saveTracker.run('prompts', canvasPrompts, () => saveCanvasPromptQueue(canvasId, canvasPrompts))
  }, [activeSession?.id, canvasPrompts, saveTracker])

  // 启动水合:同时恢复画布文档与历史归因事务流
  const hydratedSessions = useRef(false)
  useEffect(() => {
    if (hydratedSessions.current) return
    hydratedSessions.current = true
    if (activeSession) {
      if (activeSession.document !== store.getDocument()) {
        store.reset(activeSession.document)
      }
      if ((activeSession.transactions?.length ?? 0) > 0) {
        hydrateStoreTransactions(store, activeSession.transactions ?? [])
      }
    }
  }, [activeSession, store])

  useEffect(
    () =>
      store.subscribe((snap) => {
        setSessionState((prev) => {
          const currentId = activeIdRef.current
          const current = prev.sessions.find((session) => session.id === currentId)
          if (
            !current ||
            (current.document === snap.document && current.transactions === snap.transactions)
          ) {
            return prev
          }
          return {
            ...prev,
            sessions: prev.sessions.map((session) =>
              session.id === currentId
                ? {
                    ...session,
                    // 画布名称以会话标题为准:写回快照时一并盖到文档上,导出的 JSON 才是当前显示的名字
                    document: withDocumentTitle(snap.document, current.title),
                    transactions: snap.transactions.slice(-MAX_SESSION_TRANSACTIONS),
                    updatedAt: Date.now(),
                  }
                : session,
            ),
          }
        })
      }),
    [store],
  )

  // 打开页面时的首轮写入(把刚读出来的内容原样再写一遍)到这里结束: 此后的写入才代表新的改动,
  // 没写进去时才有数据处于风险中, 才需要离开确认
  useEffect(() => saveTracker.arm(), [saveTracker])

  // 保存失败期间刷新或关闭页面前确认(issue #159): 内存里还有没写入本机的改动
  useEffect(() => {
    if (!needsLeaveConfirmation(saveStatus)) return
    const confirmLeave = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', confirmLeave)
    return () => window.removeEventListener('beforeunload', confirmLeave)
  }, [saveStatus])

  /** 把最新的画布文档、会话列表与待发送队列重新写一遍(「重试」与 Ctrl+S 共用), 返回重试之后的保存状态 */
  const retrySave = useCallback((): SaveStatus => {
    const document = store.getDocument()
    saveTracker.run('document', document, () => saveDocumentWithResult(storage, document))
    saveTracker.run('sessions', sessionState, () => saveCanvasSessions(sessionState))
    saveTracker.run('prompts', canvasPrompts, () => saveCanvasPromptQueue(activeId, canvasPrompts))
    const next = saveTracker.getSnapshot()
    // 用户主动重试后仍然失败: 把原因再提示一次, 让人知道重试确实执行过
    if (next.kind === 'failed' || next.kind === 'unavailable') setAppToast(saveBrokenNotice(next))
    return next
  }, [activeId, canvasPrompts, saveTracker, sessionState, storage, store])

  /** 切换或新建画布前把当前画布的待发送队列落盘: 切走之后这段队列就不在状态里了 */
  const savePromptQueue = useCallback(
    (canvasId: string, prompts: readonly CanvasPrompt[]) => {
      saveTracker.run('prompts', prompts, () => saveCanvasPromptQueue(canvasId, prompts))
    },
    [saveTracker],
  )

  const startWorkspace = (prompt?: string, images: readonly AgentImage[] = []) => {
    if (prompt !== undefined && prompt.trim() !== '' && activeSession !== undefined) {
      if (isDefaultUntitledTitle(activeSession.title)) {
        const otherSessions = sessions.filter((item) => item.id !== activeSession.id)
        const nextTitle = deriveCanvasTitleFromPrompt(prompt, otherSessions)
        setSessionState((prev) => ({
          ...prev,
          sessions: prev.sessions.map((item) =>
            item.id === activeSession.id
              ? {
                  ...item,
                  title: nextTitle,
                  document: withDocumentTitle(item.document, nextTitle),
                  updatedAt: Date.now(),
                }
              : item,
          ),
        }))
      }
      // 首页提交指令直接进入画布同屏视图并展开右侧 AI 协作面板，实时呈现绘制结果
      setRightCollapsed(false)
      openRightTab('agent')
    }
    setInitialPrompt(prompt)
    setInitialImages(images)
    setView('canvas')
    setStarted(true)
  }

  const handleImportCanvasFile = useCallback(
    async (file: File) => {
      try {
        const raw = await file.text()
        const fallbackTitle = file.name.replace(/\.(repro\.)?json$/i, '') || '导入画布'
        const {
          document: nextDoc,
          transactions: nextTransactions,
          selectedIds: nextSelectedIds,
          title: nextTitle,
        } = normalizeImportedCanvasPayload(raw, fallbackTitle)

        const prevId = activeIdRef.current
        savePromptQueue(prevId, canvasPrompts)

        const session = createCanvasSession(nextTitle, nextDoc)
        const hydratedSession = {
          ...session,
          transactions: nextTransactions.slice(-MAX_SESSION_TRANSACTIONS),
        }
        // 先 reset store，确认不抛错后再更新会话指针与队列，防止异常导致状态撕裂
        store.reset(nextDoc)
        if (nextTransactions.length > 0) {
          hydrateStoreTransactions(store, nextTransactions)
        }
        if (nextSelectedIds.length > 0) {
          store.setSelection(nextSelectedIds)
        }
        mentionHolder.set([])
        setInitialPrompt(undefined)
        setInitialImages([])
        setCanvasPrompts([])
        clearCanvasPromptQueue(hydratedSession.id)
        activeIdRef.current = hydratedSession.id
        setSessionState((prev) => {
          const leaving = prev.sessions.find((item) => item.id === prev.activeId)
          if (leaving !== undefined && isDisposableEmptySession(leaving)) {
            removeCanvasRecords(leaving.id)
          }
          const kept = prev.sessions.filter((item) => !isDisposableEmptySession(item))
          return {
            sessions: [...kept, hydratedSession],
            activeId: hydratedSession.id,
          }
        })
        setConversationKey((key) => key + 1)
        setStarted(true)
        setView('canvas')
        setAppToast({
          kind: 'ok',
          text: `已导入画布「${nextTitle}」（${Object.keys(nextDoc.elements).length} 个元素）`,
        })
      } catch (error) {
        setAppToast({
          kind: 'error',
          text: `导入画布失败：${error instanceof Error ? error.message : String(error)}`,
        })
      }
    },
    [canvasPrompts, mentionHolder, savePromptQueue, store],
  )

  // 「最近画布」列表按更新时间由新到旧展示;首页过滤所有未使用的空草稿
  const recentSessions = sortCanvasSessionsByRecency(sessions)
  const landingVisibleSessions = recentSessions.filter(
    (session) => !isDisposableEmptySession(session),
  )
  const deleteCanvasTarget =
    deleteCanvasId === null ? undefined : sessions.find((session) => session.id === deleteCanvasId)

  /** 首页列表菜单「重命名」:名称为空或与其它画布重名时提示原因并保留原名称 */
  const renameCanvasFromList = (canvasId: string, title: string): boolean => {
    const result = renameCanvasSession(sessions, canvasId, title)
    if (!result.ok) {
      setAppToast({ kind: 'error', text: result.message })
      return false
    }
    if (result.sessions !== sessions) {
      setSessionState((prev) => {
        const next = renameCanvasSession(prev.sessions, canvasId, title)
        return next.ok ? { ...prev, sessions: next.sessions } : prev
      })
    }
    return true
  }

  /** 首页列表菜单里某张画布的「更多」按钮:删除确认弹窗关闭后把焦点还给它 */
  const findCanvasMenuButton = (canvasId: string): HTMLElement | null =>
    document.querySelector<HTMLElement>(
      `.recent-item[data-canvas-id="${canvasId}"] [data-testid="recent-canvas-menu-button"]`,
    )

  const doClearAllCanvas = () => {
    for (const key of Object.keys(window.localStorage)) {
      if (key.startsWith('ac::')) window.localStorage.removeItem(key)
    }
    window.location.reload()
  }

  /**
   * 首页列表删除画布:删的不是当前画布时只把它移出列表,其它画布不受影响;
   * 删的是当前画布时切到剩余画布里的第一个,一张不剩时新建一张空白画布。
   */
  const doDeleteCanvas = (canvasId: string) => {
    const closing = sessions.find((session) => session.id === canvasId)
    setDeleteCanvasId(null)
    if (closing === undefined) return
    removeCanvasRecords(closing.id)
    if (closing.id !== activeId) {
      setSessionState((prev) => ({
        ...prev,
        sessions: prev.sessions.filter((session) => session.id !== closing.id),
      }))
      return
    }
    const remaining = recentSessions.filter((session) => session.id !== closing.id)
    const next = remaining[0] ?? createCanvasSession('未命名画布')
    saveCanvasPromptQueue(activeIdRef.current, canvasPrompts)
    activeIdRef.current = next.id
    setSessionState((prev) => ({
      sessions:
        remaining.length === 0
          ? [next]
          : prev.sessions.filter((session) => session.id !== closing.id),
      activeId: next.id,
    }))
    setCanvasPrompts(remaining.length === 0 ? [] : loadCanvasPromptQueue(next.id))
    mentionHolder.set([])
    store.reset(next.document)
    hydrateStoreTransactions(store, next.transactions ?? [])
  }

  /** 首页列表里切到一张画布并进入工作区，切走空草稿时自动丢弃该空画布 */
  const activateCanvas = (target: CanvasSession) => {
    const leavingId = activeIdRef.current
    const leavingSession = sessions.find((session) => session.id === leavingId)
    const dropLeaving =
      leavingSession !== undefined &&
      leavingSession.id !== target.id &&
      isDisposableEmptySession(leavingSession)
    if (dropLeaving) {
      removeCanvasRecords(leavingId)
    } else {
      saveCanvasPromptQueue(leavingId, canvasPrompts)
    }
    setCanvasPrompts(loadCanvasPromptQueue(target.id))
    mentionHolder.set([])
    activeIdRef.current = target.id
    setSessionState((prev) =>
      pruneEmptyCanvasSessions(
        {
          sessions: dropLeaving
            ? prev.sessions.filter((session) => session.id !== leavingId)
            : prev.sessions,
          activeId: target.id,
        },
        target.id,
      ),
    )
    store.reset(target.document)
    hydrateStoreTransactions(store, target.transactions ?? [])
    setStarted(true)
    setView('canvas')
  }

  /** 首页列表菜单「复制」:复制画布、元素与对话记录,然后切到副本 */
  const duplicateCanvasFromList = (canvasId: string) => {
    const source = sessions.find((session) => session.id === canvasId)
    if (source === undefined) return
    const copy = duplicateCanvasSession(source, sessions)
    // 只带走已落盘的对话记录;待发送的指令不带过去,副本一打开就替用户把指令发出去
    copyCanvasAgentSession(source.id, copy.id)
    setSessionState((prev) => ({ sessions: [...prev.sessions, copy], activeId: copy.id }))
    activateCanvas(copy)
    setAppToast({ kind: 'ok', text: `已复制为「${copy.title}」` })
  }

  return (
    <div
      ref={appRef}
      className={`app-shell ${started ? 'is-workspace' : 'is-landing'}${started && sidebarCollapsed ? ' has-collapsed-sidebar' : ''}${started && view === 'canvas' && zenMode ? ' is-zen-mode' : ''}${effectiveTheme === 'dark' ? ' is-dark-workspace is-dark-theme' : ''}`}
      data-theme={effectiveTheme}
      data-preset={activePreset.id}
      data-theme-pref={workbenchPrefs.theme}
    >
      {!started ? (
        <>
          <Sidebar
            onFocusAgent={() => {
              window.setTimeout(() => {
                document
                  .querySelector<HTMLInputElement | HTMLTextAreaElement>('[data-agent-input]')
                  ?.focus()
              }, 0)
            }}
            onNewCanvas={() => {
              // 当前已是闲置空草稿时直接聚焦输入，不再反复累积「未命名画布 2 / 3 / 4」
              if (activeSession !== undefined && isDisposableEmptySession(activeSession)) {
                window.setTimeout(() => {
                  document
                    .querySelector<HTMLInputElement | HTMLTextAreaElement>('[data-agent-input]')
                    ?.focus()
                }, 0)
                return
              }
              const session = createCanvasSession(nextUntitledCanvasTitle(sessions))
              saveCanvasPromptQueue(activeIdRef.current, canvasPrompts)
              clearCanvasPromptQueue(session.id)
              setCanvasPrompts([])
              mentionHolder.set([])
              activeIdRef.current = session.id
              setSessionState((prev) =>
                pruneEmptyCanvasSessions(
                  {
                    sessions: [...prev.sessions, session],
                    activeId: session.id,
                  },
                  session.id,
                ),
              )
              store.reset(session.document)
            }}
            onClearAllCanvas={() => setConfirmClearAllOpen(true)}
            onShowCanvas={() => {
              setStarted(true)
              setView('canvas')
              setNavSurface('canvas')
            }}
            onShowHistory={() => {
              // 首页点「执行历史」直接进入右侧「操作日志」标签页
              setStarted(true)
              setView('canvas')
              setRightCollapsed(false)
              openRightTab('audit')
            }}
            activeView={null}
            workspaceStarted={false}
            canvases={landingVisibleSessions.map((session) => ({
              id: session.id,
              title: session.title,
              active: session.id === activeId,
              elementCount: Object.keys(session.document.elements).length,
              updatedAt: session.updatedAt,
            }))}
            onSwitchCanvas={(id) => {
              const target = sessions.find((s) => s.id === id)
              if (!target) return
              activateCanvas(target)
            }}
            onRenameCanvas={renameCanvasFromList}
            onDuplicateCanvas={duplicateCanvasFromList}
            onDeleteCanvas={setDeleteCanvasId}
            onOpenSettings={() => setSettingsOpen(true)}
            settingsOpen={settingsOpen}
            userName={workbenchPrefs.userName}
          />
          <LandingHero
            onSubmit={startWorkspace}
            onStartBlank={() => startWorkspace()}
            onImportCanvasFile={(file) => void handleImportCanvasFile(file)}
            onOpenSettings={openProviderSettings}
            modeLabel={describeModeShort(runtimeLabel, runtimeModel)}
            modeOptions={modeOptions}
            activeMode={agentMode}
            onModeChange={handleModeChange}
            activeModelName={runtimeModel}
            defaultModelName={activeRuntime.model}
            providerLabel={activeRuntime.runtimeLabel}
            configuredModels={configuredModels}
            modelGroups={modelGroups}
            onSelectProviderModel={handleSelectProviderModel}
            customModel={workbenchPrefs.customModel}
            onCustomModelChange={(customModel) => updateWorkbenchPrefs({ customModel })}
            thinkingEffort={workbenchPrefs.thinkingEffort}
            onThinkingEffortChange={(thinkingEffort) => updateWorkbenchPrefs({ thinkingEffort })}
            previewMode={workbenchPrefs.dryRunPreview}
            onPreviewModeChange={(dryRunPreview) => updateWorkbenchPrefs({ dryRunPreview })}
          />
        </>
      ) : (
        <ActiveHarnessProvider
          key={`${activeSession?.id ?? 'default'}-${conversationKey}-${agentMode}`}
          deps={basePanelDeps}
          canvasId={activeSession?.id}
          previewMode={workbenchPrefs.dryRunPreview}
          imageMode={imageMode}
        >
          <WorkspaceShell
            store={store}
            restoreWarning={restoreWarning}
            sessionsWarning={sessionsWarning}
            modeWarning={modePreference.warning}
            runtimeLabel={runtimeLabel}
            runtimeModel={runtimeModel}
            defaultModelName={activeRuntime.model}
            providerLabel={activeRuntime.runtimeLabel}
            configuredModels={configuredModels}
            modelGroups={modelGroups}
            onSelectProviderModel={handleSelectProviderModel}
            modeOptions={modeOptions}
            agentMode={agentMode}
            onModeChange={handleModeChange}
            basePanelDeps={basePanelDeps}
            sessions={sessions}
            activeId={activeId}
            activeIdRef={activeIdRef}
            setSessionState={setSessionState}
            view={view}
            setView={setView}
            setStarted={setStarted}
            initialPrompt={initialPrompt}
            setInitialPrompt={setInitialPrompt}
            initialImages={initialImages}
            setInitialImages={setInitialImages}
            canvasPrompts={canvasPrompts}
            setCanvasPrompts={setCanvasPrompts}
            imageMode={imageMode}
            setConversationKey={setConversationKey}
            settingsOpen={settingsOpen}
            setSettingsOpen={setSettingsOpen}
            attributionEnabled={attributionEnabled}
            setAttributionEnabled={setAttributionEnabled}
            workbenchPrefs={workbenchPrefs}
            effectiveTheme={effectiveTheme}
            activePreset={activePreset}
            onSelectPreset={handleSelectPreset}
            updateWorkbenchPrefs={updateWorkbenchPrefs}
            collabClientRef={collabClientRef}
            collabStatus={collabStatus}
            selfPeer={selfPeer}
            effectiveRoomId={effectiveRoomId}
            onCollabModeChange={handleCollabModeChange}
            sidebarCollapsed={sidebarCollapsed}
            onToggleSidebarCollapse={() => setSidebarCollapsed((prev) => !prev)}
            rightCollapsed={rightCollapsed}
            setRightCollapsed={setRightCollapsed}
            narrowViewport={narrowViewport}
            rightTab={rightTab}
            openRightTab={openRightTab}
            navSurface={navSurface}
            setNavSurface={setNavSurface}
            onLeaveWorkspace={resetWorkbenchPanels}
            zenMode={zenMode}
            onToggleZenMode={handleToggleZenMode}
            onOpenClearAllConfirm={() => setConfirmClearAllOpen(true)}
            onMentionedIdsChange={handleMentionedIdsChange}
            onImportCanvasFile={(file) => void handleImportCanvasFile(file)}
            onNotify={setAppToast}
            saveStatus={saveStatus}
            onRetrySave={retrySave}
            onSavePromptQueue={savePromptQueue}
            onOpenProviderSettings={openProviderSettings}
          />
        </ActiveHarnessProvider>
      )}

      <SettingsDrawer
        open={settingsOpen}
        onClose={closeSettings}
        locate={settingsLocate ?? undefined}
        modeOptions={modeOptions}
        activeMode={agentMode}
        onModeChange={handleModeChange}
        modeLabel={describeMode(runtimeLabel, runtimeModel)}
        runtimeLabel={runtimeLabel}
        runtimeModel={runtimeModel}
        providerSettings={serverProviderSettings}
        providerSettingsLoading={providerSettingsLoading}
        onProviderSettingsSaved={handleProviderSettingsSaved}
        attributionEnabled={attributionEnabled}
        onAttributionToggle={(enabled) => {
          setAttributionEnabled(enabled)
          saveAttributionEnabled(enabled)
        }}
        collabEnabled={collabStatus.mode === 'collab'}
        onCollabToggle={(enabled) => handleCollabModeChange(enabled ? 'collab' : 'standalone')}
        collabStatusText={
          collabStatus.mode === 'standalone'
            ? '当前为本地编辑；开启后可通过房间链接邀请他人一起编辑画布'
            : collabStatus.state === 'connected'
              ? `房间已连接 · 当前 ${collabStatus.peers.length} 人在线`
              : collabStatus.state === 'connecting'
                ? '正在连接协作服务…'
                : (collabStatus.lastError ?? '连接异常，当前本地编辑不受影响')
        }
        theme={workbenchPrefs.theme}
        onThemeChange={(theme) => updateWorkbenchPrefs({ theme })}
        activePresetId={activePreset.id}
        onSelectPreset={handleSelectPreset}
        thinkingEffort={workbenchPrefs.thinkingEffort}
        onThinkingEffortChange={(thinkingEffort) => updateWorkbenchPrefs({ thinkingEffort })}
        customModel={workbenchPrefs.customModel}
        onCustomModelChange={(customModel) => updateWorkbenchPrefs({ customModel })}
        extraModelsByProvider={workbenchPrefs.extraModelsByProvider}
        onExtraModelsChange={handleExtraModelsChange}
        dryRunPreview={workbenchPrefs.dryRunPreview}
        onDryRunPreviewToggle={(dryRunPreview) => updateWorkbenchPrefs({ dryRunPreview })}
        userName={workbenchPrefs.userName}
        onUserNameChange={(userName) => updateWorkbenchPrefs({ userName })}
        onClearAllCanvas={() => setConfirmClearAllOpen(true)}
        canvasCount={landingVisibleSessions.length}
      />

      {appToast !== null && (
        <div
          className={`workbench-toast app-global-toast${appToast.kind === 'error' ? ' is-error' : ''}`}
          role={appToast.kind === 'error' ? 'alert' : 'status'}
          data-testid="app-global-toast"
        >
          {appToast.text}
        </div>
      )}

      {confirmClearAllOpen && (
        <ConfirmDialog
          titleId="confirm-clear-all-title"
          title="清空所有画布？"
          testId="confirm-dialog-clear-all"
          confirmLabel="清空所有画布"
          confirmTestId="confirm-dialog-clear-all-confirm"
          cancelTestId="confirm-dialog-clear-all-cancel"
          onConfirm={doClearAllCanvas}
          onCancel={() => setConfirmClearAllOpen(false)}
        >
          <p>所有画布、对话记录和 Agent 历史都会从本机删除，这个操作不能撤销。</p>
        </ConfirmDialog>
      )}

      {/* 首页列表菜单「删除」的确认弹窗(issue #154):与顶栏「关闭画布」同一个公共确认弹窗 */}
      {deleteCanvasTarget !== undefined && (
        <ConfirmDialog
          titleId="confirm-delete-canvas-title"
          title="删除画布？"
          testId="confirm-dialog-delete-canvas"
          confirmLabel="删除画布"
          confirmTestId="confirm-dialog-delete-canvas-confirm"
          cancelTestId="confirm-dialog-delete-canvas-cancel"
          onConfirm={() => doDeleteCanvas(deleteCanvasTarget.id)}
          onCancel={() => setDeleteCanvasId(null)}
          // 菜单项随菜单一起卸载,关闭后把焦点还给这张画布自己的「更多」按钮
          returnFocusTo={() => findCanvasMenuButton(deleteCanvasTarget.id)}
        >
          <p>「{deleteCanvasTarget.title}」的画布和对话记录会删除，这个操作不能撤销。</p>
          <p data-testid="confirm-dialog-delete-canvas-destination">
            {describeDeleteCanvasDestination(recentSessions, deleteCanvasTarget.id, activeId)}
          </p>
        </ConfirmDialog>
      )}
    </div>
  )
}

interface WorkspaceShellProps {
  readonly store: CanvasStore
  readonly restoreWarning: string | undefined
  readonly sessionsWarning: string | undefined
  readonly modeWarning: string | undefined
  readonly runtimeLabel: string
  readonly runtimeModel: string | undefined
  readonly defaultModelName?: string
  readonly providerLabel?: string
  readonly configuredModels?: readonly string[]
  readonly modelGroups?: readonly ModelOptionGroup[]
  readonly onSelectProviderModel?: (profileId: string, modelId: string) => void
  readonly modeOptions: readonly { readonly value: string; readonly label: string }[]
  readonly agentMode: AgentMode
  readonly onModeChange: (next: string) => void
  readonly basePanelDeps: AgentPanelDeps
  readonly sessions: CanvasSessionState['sessions']
  readonly activeId: string
  readonly activeIdRef: { current: string }
  readonly setSessionState: React.Dispatch<React.SetStateAction<CanvasSessionState>>
  readonly view: 'feed' | 'canvas'
  readonly setView: React.Dispatch<React.SetStateAction<'feed' | 'canvas'>>
  readonly setStarted: React.Dispatch<React.SetStateAction<boolean>>
  readonly initialPrompt: string | undefined
  readonly setInitialPrompt: React.Dispatch<React.SetStateAction<string | undefined>>
  readonly initialImages: readonly AgentImage[]
  readonly setInitialImages: React.Dispatch<React.SetStateAction<readonly AgentImage[]>>
  readonly canvasPrompts: readonly CanvasPrompt[]
  readonly setCanvasPrompts: React.Dispatch<React.SetStateAction<readonly CanvasPrompt[]>>
  readonly imageMode: 'native' | 'local'
  readonly setConversationKey: React.Dispatch<React.SetStateAction<number>>
  readonly settingsOpen: boolean
  readonly setSettingsOpen: React.Dispatch<React.SetStateAction<boolean>>
  readonly attributionEnabled: boolean
  readonly setAttributionEnabled: React.Dispatch<React.SetStateAction<boolean>>
  readonly workbenchPrefs: WorkbenchPreferences
  readonly effectiveTheme: ResolvedTheme
  readonly activePreset: ThemePreset
  readonly onSelectPreset: (id: ThemePresetId) => void
  readonly updateWorkbenchPrefs: (patch: Partial<WorkbenchPreferences>) => void
  readonly collabClientRef: { current: CanvasCollabClient | null }
  readonly collabStatus: CollabStatus
  readonly selfPeer: CollabStatus['self']
  readonly effectiveRoomId: string
  readonly onCollabModeChange: (mode: CollabMode) => void
  readonly sidebarCollapsed: boolean
  readonly onToggleSidebarCollapse: () => void
  readonly rightCollapsed: boolean
  /** 记下用户对右侧面板的选择(展开 / 收起); 此后调整窗口大小不再改写它 */
  readonly setRightCollapsed: (collapsed: boolean) => void
  /** 当前是否为窄窗口(视口宽度小于 1280, issue #153): 顶栏带文字的动作收进「更多画布操作」 */
  readonly narrowViewport: boolean
  /** 右侧面板当前标签与「切到标签」动作(切到的面板即当前操作面,主导航高亮同步) */
  readonly rightTab: RightTab
  readonly openRightTab: (tab: RightTab) => void
  /** 用户最近一次操作所在的面(画布 / 右侧面板),画布与右侧面板同屏时决定主导航高亮 */
  readonly navSurface: NavSurface
  readonly setNavSurface: (surface: NavSurface) => void
  /** 离开工作区回到首页时调用,复位提升到 App 的右侧面板状态 */
  readonly onLeaveWorkspace: () => void
  readonly zenMode: boolean
  readonly onToggleZenMode: (force?: boolean) => void
  readonly onOpenClearAllConfirm: () => void
  readonly onMentionedIdsChange: (ids: readonly string[]) => void
  readonly onImportCanvasFile: (file: File) => void
  /** 向 App 层的全局两态轻提示上报操作结果(导出成功 / 失败) */
  readonly onNotify: (toast: AppToast) => void
  /** 真实的保存状态(issue #159): 顶栏照它显示, Ctrl+S 的提示也跟着它走 */
  readonly saveStatus: SaveStatus
  /** 把最新的画布、会话列表与待发送队列重新写一遍, 返回重试之后的保存状态 */
  readonly onRetrySave: () => SaveStatus
  /** 切换或新建画布前把当前画布的待发送队列落盘, 结果并入保存状态 */
  readonly onSavePromptQueue: (canvasId: string, prompts: readonly CanvasPrompt[]) => void
  /** 错误气泡「打开设置」:打开设置抽屉并定位到供应商配置(issue #165) */
  readonly onOpenProviderSettings?: () => void
}

function WorkspaceShell({
  store,
  restoreWarning,
  sessionsWarning,
  modeWarning,
  runtimeLabel,
  runtimeModel,
  defaultModelName,
  providerLabel,
  configuredModels,
  modelGroups,
  onSelectProviderModel,
  modeOptions,
  agentMode,
  onModeChange,
  basePanelDeps,
  sessions,
  activeId,
  activeIdRef,
  setSessionState,
  view,
  setView,
  setStarted,
  initialPrompt,
  setInitialPrompt,
  initialImages,
  setInitialImages,
  canvasPrompts,
  setCanvasPrompts,
  imageMode,
  setConversationKey,
  settingsOpen,
  setSettingsOpen,
  attributionEnabled,
  setAttributionEnabled,
  workbenchPrefs,
  effectiveTheme,
  activePreset,
  onSelectPreset,
  updateWorkbenchPrefs,
  collabClientRef,
  collabStatus,
  selfPeer,
  effectiveRoomId,
  onCollabModeChange,
  sidebarCollapsed,
  onToggleSidebarCollapse,
  rightCollapsed,
  setRightCollapsed,
  narrowViewport,
  rightTab,
  openRightTab,
  navSurface,
  setNavSurface,
  onLeaveWorkspace,
  zenMode,
  onToggleZenMode,
  onOpenClearAllConfirm,
  onMentionedIdsChange,
  onImportCanvasFile,
  onNotify,
  saveStatus,
  onRetrySave,
  onSavePromptQueue,
  onOpenProviderSettings,
}: WorkspaceShellProps) {
  const harness = useContext(HarnessContext)!
  const activeSession = sessions.find((s) => s.id === activeId) ?? sessions[0]
  const snapshot = useCanvasSnapshot(store)
  const activeActorId =
    collabStatus.mode === 'collab' ? collabStatus.self.actorId : LOCAL_USER_ACTOR_ID
  const { undo, redo, canUndo, canRedo, previewEpisodeRevert, revertEpisode, revertedEpisodes } =
    useCanvasUndo(store, activeSession?.id, activeActorId)

  // 尚未定稿的元素：用户刚手工新建、还没来得及输入文字，暂不参与体检判定（只存在于内存中）
  const draftLedger = useMemo(() => new DraftElementLedger(), [])
  const [draftElementIds, setDraftElementIds] = useState<readonly string[]>([])

  // 事务应用后同步台账；切换或重置画布时清空，之后所有元素都按原规则判定
  useEffect(() => {
    let lastKey: string | null = null
    return store.subscribe((snap, event) => {
      if (event.type === 'reset') {
        draftLedger.clear()
      } else if (event.type === 'transaction_applied' && event.transaction !== undefined) {
        draftLedger.applyTransaction(event.transaction, snap.document)
      } else {
        return
      }
      const nextIds = draftLedger.getDraftIds(snap.document)
      const key = nextIds.join('\u0000')
      if (key !== lastKey) {
        lastKey = key
        setDraftElementIds(nextIds)
      }
    })
  }, [draftLedger, store])

  const [rightWidth, setRightWidth] = useState(356)
  const [canvasMoreOpen, setCanvasMoreOpen] = useState(false)
  const [themePickerOpen, setThemePickerOpen] = useState(false)
  const [auditElementFilter, setAuditElementFilter] = useState<string | null>(null)
  const [commandOpen, setCommandOpen] = useState(false)
  const [healthOpen, setHealthOpen] = useState(false)
  const [contextMenu, setContextMenu] = useState<{
    readonly x: number
    readonly y: number
    readonly canvasPoint: Point
    readonly targetElementId: string | null
  } | null>(null)
  const [activeCreateTool, setActiveCreateTool] = useState<CanvasToolMode>('select')
  const [editingTitle, setEditingTitle] = useState(false)
  const [titleDraft, setTitleDraft] = useState('')
  const [confirmNewCanvasOpen, setConfirmNewCanvasOpen] = useState(false)
  const [confirmCloseCanvasOpen, setConfirmCloseCanvasOpen] = useState(false)
  // 左侧列表菜单里待删除的画布(issue #154):非 null 时显示删除确认弹窗
  const [deleteCanvasId, setDeleteCanvasId] = useState<string | null>(null)
  const [pendingRevert, setPendingRevert] = useState<
    | (EpisodeRevertPreview & { readonly episode: string; readonly canvasId: string | undefined })
    | null
  >(null)
  const [workbenchToast, setWorkbenchToast] = useState<string | null>(null)
  const [attributionFilter, setAttributionFilter] = useState<AttributionKind | null>(null)
  const [manualScale, setManualScale] = useState<number | null>(null)
  const [panOffset, setPanOffset] = useState<Point>({ x: 0, y: 0 })
  // 仅在点击缩放 / 适应 / 重置按钮时短暂开启过渡动画，滚轮缩放与拖拽平移保持 0ms 零延迟跟手
  const [smoothViewport, setSmoothViewport] = useState(false)
  const smoothTimerRef = useRef<number | null>(null)
  const triggerSmoothViewport = useCallback(() => {
    setSmoothViewport(true)
    if (smoothTimerRef.current !== null) window.clearTimeout(smoothTimerRef.current)
    smoothTimerRef.current = window.setTimeout(() => {
      smoothTimerRef.current = null
      setSmoothViewport(false)
    }, 180)
  }, [])
  useEffect(
    () => () => {
      if (smoothTimerRef.current !== null) window.clearTimeout(smoothTimerRef.current)
    },
    [],
  )
  // 「适应」的内容适配目标: 非 null 表示视图正处于「连同画板外内容一起适配」的状态,
  // 舞台尺寸变化时随之重算; 用户主动缩放 / 平移后置回 null
  const [fitContentBox, setFitContentBox] = useState<BoundingBox | null>(null)
  const [spacePressed, setSpacePressed] = useState(false)
  const [isPanning, setIsPanning] = useState(false)
  const [exportMenuOpen, setExportMenuOpen] = useState(false)
  // 导出菜单底部「开发者」分组：默认收起，故障复现包等开发用入口收在这里
  const [exportDeveloperOpen, setExportDeveloperOpen] = useState(false)
  // 导出是否保留归因角标（issue #161）：独立的本地偏好，默认关闭，不与缩放条「归因」显示联动
  const [exportIncludeBadge, setExportIncludeBadge] = useState(loadExportIncludeBadge)
  const [collabMenuOpen, setCollabMenuOpen] = useState(false)
  const [copiedShareLink, setCopiedShareLink] = useState(false)
  const [shortcutsHelpOpen, setShortcutsHelpOpen] = useState(false)
  // 指向帮助入口的一次性提示:本地偏好里没有「已看过」记录时才出现(issue #157)
  const [shortcutsHintVisible, setShortcutsHintVisible] = useState(() => !loadShortcutsHintSeen())
  // 「最近画布」列表按更新时间由新到旧展示;工作台隐藏其他闲置空草稿，仅展示当前画布与真实保存画布
  const recentSessions = sortCanvasSessionsByRecency(sessions)
  const workspaceVisibleSessions = recentSessions.filter(
    (session) => session.id === activeId || !isDisposableEmptySession(session),
  )
  const deleteCanvasTarget =
    deleteCanvasId === null ? undefined : sessions.find((session) => session.id === deleteCanvasId)

  const [editorPoint, setEditorPoint] = useState<Point | null>(null)
  const [editorTargetId, setEditorTargetId] = useState<string | null>(null)
  const [editorInitialText, setEditorInitialText] = useState('')
  const [editorSize, setEditorSize] = useState<{ width: number; height: number } | undefined>()
  const [editorAlign, setEditorAlign] = useState<'left' | 'center' | 'right'>('left')
  const [editorFontSize, setEditorFontSize] = useState(14)
  const [editorAllowEmpty, setEditorAllowEmpty] = useState(false)

  const stageRef = useRef<HTMLDivElement>(null)
  const frameRef = useRef<HTMLDivElement>(null)
  const panRafRef = useRef<number | null>(null)
  const pendingPanRef = useRef<Point | null>(null)
  // 确认弹窗关闭后的焦点归还目标:菜单项随菜单卸载,焦点回到菜单入口而非已消失的菜单项
  const canvasMoreBtnRef = useRef<HTMLButtonElement>(null)
  const commandPaletteBtnRef = useRef<HTMLButtonElement>(null)
  // 快捷键帮助面板关闭后的焦点归还目标:经命令面板或按 `?` 打开时,原焦点元素已不在文档中
  const shortcutsHelpBtnRef = useRef<HTMLButtonElement>(null)
  const canvasSvgRef = useRef<SVGSVGElement | null>(null)
  const panStartRef = useRef<{ clientX: number; clientY: number; origin: Point } | null>(null)
  const clipboardRef = useRef<{
    readonly nodes: readonly CanvasElement[]
    readonly connectors: readonly ConnectorElement[]
  } | null>(null)

  const autoFitScale = useCanvasScale(stageRef, CANVAS_WIDTH, CANVAS_HEIGHT, view === 'canvas')
  const effectiveScale = manualScale ?? autoFitScale

  const elements = Object.values(snapshot.document.elements)
  const visibleElements = elements.filter((el) => el.type !== 'scene')
  const elementCount = elements.length

  // 全部元素的包围盒(画板坐标): 「适应」与滚轮平移范围的依据
  const contentBox = useMemo(
    () => collectContentBox(Object.values(snapshot.document.elements)),
    [snapshot.document],
  )
  // 允许到达的内容区域: 画板与全部元素的并集(画板坐标)
  const viewportRegion = useMemo<BoundingBox>(() => {
    const box = contentBox
    const x = Math.min(0, box?.x ?? 0)
    const y = Math.min(0, box?.y ?? 0)
    return {
      x,
      y,
      width: Math.max(CANVAS_WIDTH, (box?.x ?? 0) + (box?.width ?? 0)) - x,
      height: Math.max(CANVAS_HEIGHT, (box?.y ?? 0) + (box?.height ?? 0)) - y,
    }
  }, [contentBox])
  // 内容适配态下舞台尺寸变化(窗口缩放、右侧舱折叠)时重新适配, 与原先按画板自适应一致
  const applyContentFit = useCallback((fit: ContentFitResult) => {
    setManualScale(fit.scale)
    setPanOffset(fit.pan)
  }, [])
  useContentFit(stageRef, fitContentBox, view === 'canvas', applyContentFit)

  /** 用户主动缩放 / 平移视图后退出内容适配态(缩放与平移已是当前值, 视图不会跳动) */
  const leaveContentFit = useCallback(() => {
    setFitContentBox(null)
  }, [])

  // —— 视图跟随: Agent 一轮执行结束且产生新增元素时, 若有新增元素不在视野内, 平滑移动视图使其进入视野 ——
  const [stagePointerActive, setStagePointerActive] = useState(false)
  const [pendingRevealIds, setPendingRevealIds] = useState<readonly string[] | null>(null)
  const stagePointerActiveRef = useRef(false)
  const agentTurnElementIdsRef = useRef<ReadonlySet<string> | null>(null)
  const revealElementsRef = useRef<(ids: readonly string[]) => boolean>(() => false)
  const followNewElementsRef = useRef<(ids: readonly string[]) => void>(() => {})

  /**
   * 让指定元素完整进入视野; 已完整可见或无法测量布局时不做任何事并返回 false。
   * 画板的 transform 过渡让移动呈平滑滚动; 只调整缩放与平移, 不触碰选中、高亮与「尚未定稿」台账。
   */
  const revealElements = (ids: readonly string[]): boolean => {
    const stage = stageRef.current
    const layout = measureStageLayout(stage)
    if (stage === null || layout === null) return false
    const docElements = store.getDocument().elements
    // 连线跟随两端节点、不单独计入; 场景容器不渲染
    const target = unionBoxes(
      ids
        .map((id) => docElements[id])
        .filter(
          (el): el is CanvasElement =>
            el !== undefined && el.type !== 'connector' && el.type !== 'scene',
        )
        .map((el) => ({
          x: el.position.x,
          y: el.position.y,
          width: el.size.width,
          height: el.size.height,
        })),
    )
    if (target === null) return false
    const next = resolveViewportReveal({
      source: { ...layout, pan: panOffset, scale: effectiveScale },
      target,
      occluders: collectStageOccluders(stage),
      minScale: MIN_VIEWPORT_SCALE,
    })
    if (next === null) return false
    leaveContentFit()
    if (next.scale !== effectiveScale) setManualScale(next.scale)
    setPanOffset(next.pan)
    return true
  }

  const followNewElements = (ids: readonly string[]) => {
    setPendingRevealIds(null)
    // 用户正按住指针(拖拽元素 / 平移画布 / 框选)或正在输入: 延迟到操作结束再跟随, 不打断当前操作
    if (stagePointerActiveRef.current || isEditableDraftActive()) {
      setPendingRevealIds(ids)
      return
    }
    revealElements(ids)
  }

  // 提交后把最新闭包交给各 effect 使用
  useEffect(() => {
    revealElementsRef.current = revealElements
    followNewElementsRef.current = followNewElements
  })

  /** 舞台上按下指针(拖拽元素、平移画布、框选、拖控制点)期间记为「正在操作」 */
  const markStagePointerActive = (active: boolean) => {
    if (stagePointerActiveRef.current === active) return
    stagePointerActiveRef.current = active
    setStagePointerActive(active)
  }
  useEffect(() => {
    const release = () => {
      stagePointerActiveRef.current = false
      setStagePointerActive(false)
    }
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', release)
    window.addEventListener('blur', release)
    return () => {
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', release)
      window.removeEventListener('blur', release)
    }
  }, [])

  // 回合开始时记下当时的元素, 回合结束时据此找出本轮新增的元素
  const agentBusy = harness.busy
  useEffect(() => {
    if (agentBusy) {
      if (agentTurnElementIdsRef.current === null) {
        agentTurnElementIdsRef.current = new Set(Object.keys(store.getDocument().elements))
      }
      return
    }
    const startIds = agentTurnElementIdsRef.current
    agentTurnElementIdsRef.current = null
    if (startIds === null) return
    followNewElementsRef.current(
      Object.keys(store.getDocument().elements).filter((id) => !startIds.has(id)),
    )
  }, [agentBusy, store])

  // 延迟的跟随: 指针松开、输入结束(草稿提交 / 清空 / 焦点离开)后立即执行
  useEffect(() => {
    if (pendingRevealIds === null || stagePointerActive) return
    const apply = () => {
      if (stagePointerActiveRef.current || isEditableDraftActive()) return
      setPendingRevealIds(null)
      revealElementsRef.current(pendingRevealIds)
    }
    if (!isEditableDraftActive()) {
      apply()
      return
    }
    // React 受控输入被程序清空时不派发 input 事件(如按 Enter 提交), 所以同时轮询草稿状态
    document.addEventListener('input', apply, true)
    document.addEventListener('change', apply, true)
    document.addEventListener('focusout', apply, true)
    const timer = window.setInterval(apply, 250)
    return () => {
      document.removeEventListener('input', apply, true)
      document.removeEventListener('change', apply, true)
      document.removeEventListener('focusout', apply, true)
      window.clearInterval(timer)
    }
  }, [pendingRevealIds, stagePointerActive])

  // 元素的用户可读名称（元素 ID → 名称）：类型 + 名称，同名或无标题时以画布方位与序号区分。
  // 图层列表、@ 提及选择器、命令面板与操作日志统一用它指代元素，界面不再出现元素 ID。
  const elementLabels = useMemo(() => {
    const ids = Object.keys(snapshot.document.elements)
    const names = describeElements(snapshot.document, ids)
    return Object.fromEntries(ids.map((id, index) => [id, names[index]!]))
  }, [snapshot.document])

  const mentionableElements = useMemo<readonly MentionedElementRef[]>(
    () =>
      Object.values(snapshot.document.elements)
        .filter((el) => el.type !== 'connector')
        .map((el) => ({
          id: el.id,
          label: elementLabels[el.id]!,
          type: el.type,
        })),
    [snapshot.document.elements, elementLabels],
  )

  const attributionSummary = useMemo(
    () =>
      deriveElementAttributions(
        snapshot.transactions,
        snapshot.document.elements,
        new Set([LOCAL_USER_ACTOR_ID, selfPeer.actorId]),
      ),
    [snapshot.transactions, snapshot.document.elements, selfPeer.actorId],
  )

  const peerNameMap = useMemo(() => {
    const map: Record<string, string> = {}
    for (const peer of collabStatus.peers) {
      map[peer.actorId] = peer.name
    }
    return map
  }, [collabStatus.peers])

  const auditSummary = useMemo(
    () =>
      deriveAuditTrail({
        transactions: snapshot.transactions,
        currentElements: snapshot.document.elements,
        localActorIds: new Set([LOCAL_USER_ACTOR_ID, selfPeer.actorId]),
        localUserName: workbenchPrefs.userName,
        episodePrompts: harness.episodePrompts,
        episodeModels: harness.episodeModels,
        peerNames: peerNameMap,
      }),
    [
      snapshot.transactions,
      snapshot.document.elements,
      selfPeer.actorId,
      workbenchPrefs.userName,
      harness.episodePrompts,
      harness.episodeModels,
      peerNameMap,
    ],
  )

  // 体检只对「已成形」的内容下结论：尚未定稿的手工新建元素暂不参与判定
  const healthReport = useMemo(
    () => analyzeCanvasHealth(snapshot.document, { draftElementIds }),
    [snapshot.document, draftElementIds],
  )

  const centerViewportOnElements = useCallback(
    (ids: readonly string[]) => {
      if (ids.length === 0) return
      const stage = stageRef.current
      if (stage === null) return
      const docElements = store.getDocument().elements
      const target = unionBoxes(
        ids
          .map((id) => docElements[id])
          .filter((el): el is CanvasElement => el !== undefined && el.type !== 'scene')
          .map((el) => ({
            x: el.position.x,
            y: el.position.y,
            width: el.size.width,
            height: el.size.height,
          })),
      )
      if (target === null) return
      const layout = measureStageLayout(stage)
      if (layout === null) return
      // 居中所需的平移量只取决于目标与缩放(与当前平移无关), 这里按平移为 0 的基准计算
      const pan = centerViewportOnBox({
        source: { ...layout, pan: { x: 0, y: 0 }, scale: effectiveScale },
        target,
        occluders: collectStageOccluders(stage),
      })
      if (pan === null) return
      leaveContentFit()
      setPanOffset(pan)
    },
    [effectiveScale, leaveContentFit, store],
  )

  const focusElements = useCallback(
    (ids: readonly string[]) => {
      store.setSelection(ids)
      store.setHighlight(ids)
      store.setFocus(ids.length > 0 ? (ids[0] ?? null) : null)
      centerViewportOnElements(ids)
    },
    [centerViewportOnElements, store],
  )

  /**
   * 用户在画布或右侧面板内按下指针 / 获得焦点时,把该面记为「最近操作面」,
   * 左侧主导航高亮据此如实反映当前所操作的面(issue #155)。
   */
  const markNavSurface = useCallback(
    (surface: NavSurface) => {
      // 模态弹窗打开期间界面被隔离,落在弹窗背后的操作不改变导航高亮
      if (hasOpenModal()) return
      setNavSurface(surface)
    },
    [setNavSurface],
  )

  /** 回到画布:离开全屏对话视图或经顶栏浮层定位元素后,画布成为当前操作的面 */
  const backToCanvas = useCallback(() => {
    setView('canvas')
    setNavSurface('canvas')
  }, [setNavSurface, setView])

  const panelDepsWithFocus = useMemo<AgentPanelDeps>(
    () => ({
      ...basePanelDeps,
      onHighlight: (ids) => {
        basePanelDeps.onHighlight(ids)
        centerViewportOnElements(ids)
      },
    }),
    [basePanelDeps, centerViewportOnElements],
  )

  // 点击外部或按 Escape 收起顶栏弹层
  useEffect(() => {
    if (!exportMenuOpen && !collabMenuOpen && !healthOpen && !canvasMoreOpen && !themePickerOpen) {
      return
    }
    const closeAll = () => {
      setExportMenuOpen(false)
      setCollabMenuOpen(false)
      setHealthOpen(false)
      setCanvasMoreOpen(false)
      setThemePickerOpen(false)
    }
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (target instanceof Element && target.closest('.topbar-popover-wrap')) return
      closeAll()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeAll()
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [exportMenuOpen, collabMenuOpen, healthOpen, canvasMoreOpen, themePickerOpen])

  /** 收起首次提示并记入本地偏好:之后不再出现 */
  const dismissShortcutsHint = useCallback(() => {
    setShortcutsHintVisible(false)
    saveShortcutsHintSeen()
  }, [])

  /** 打开快捷键帮助面板:先收起顶栏浮层;用户已经找到帮助入口,首次提示随之收起 */
  const openShortcutsHelp = useCallback(() => {
    setExportMenuOpen(false)
    setCollabMenuOpen(false)
    setHealthOpen(false)
    setThemePickerOpen(false)
    setCanvasMoreOpen(false)
    dismissShortcutsHint()
    setShortcutsHelpOpen(true)
  }, [dismissShortcutsHint])

  // 首次提示只在画布视图里出现;出现后到时自动消失,并同样记为已看过
  useEffect(() => {
    if (!shortcutsHintVisible || view !== 'canvas') return
    const timer = window.setTimeout(dismissShortcutsHint, SHORTCUTS_HINT_DURATION_MS)
    return () => window.clearTimeout(timer)
  }, [dismissShortcutsHint, shortcutsHintVisible, view])

  // Space 按住平移视口支持
  useEffect(() => {
    if (view !== 'canvas') return
    const isEditable = (target: EventTarget | null) =>
      target instanceof Element &&
      Boolean(target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]'))

    const onKeyDown = (event: KeyboardEvent) => {
      // 页面存在打开的模态弹窗时不处理画布快捷键(只看页面状态,不依赖焦点位置)
      if (hasOpenModal()) return
      if (event.code === 'Space' && !isEditable(event.target)) {
        setSpacePressed(true)
      }
    }
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space') {
        setSpacePressed(false)
        setIsPanning(false)
        panStartRef.current = null
      }
    }
    const onBlur = () => {
      setSpacePressed(false)
      setIsPanning(false)
      panStartRef.current = null
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', onBlur)
    }
  }, [view])

  const commitCreate = useCallback(
    (items: readonly CanvasElement[]) => {
      store.applyTransaction(buildUserCreateTransaction(items, undefined, activeActorId))
    },
    [activeActorId, store],
  )

  /**
   * 手工新建节点（工具条、画布落点、剪贴板粘贴与克隆）：先登记「尚未定稿」再提交创建事务，
   * 让刚落笔的元素立即获得体检宽限；事务提交失败时撤销登记。
   */
  const commitDraftCreate = useCallback(
    (items: readonly CanvasElement[]) => {
      const draftIds = items
        .filter((item) => item.type !== 'connector' && item.type !== 'scene')
        .map((item) => item.id)
      draftLedger.register(draftIds)
      try {
        commitCreate(items)
      } catch (error) {
        draftLedger.unregister(draftIds)
        throw error
      }
    },
    [commitCreate, draftLedger],
  )

  const commitBatchUpdates = useCallback(
    (updates: readonly ElementPatchUpdate[]) => {
      if (updates.length === 0) return
      store.applyTransaction(buildUserUpdateTransaction(updates, undefined, activeActorId))
    },
    [activeActorId, store],
  )

  const commitUpdate = useCallback(
    (elementId: string, patch: Record<string, unknown>) => {
      commitBatchUpdates([{ elementId, patch }])
    },
    [commitBatchUpdates],
  )

  const commitBatchMoves = useCallback(
    (moves: readonly ElementMoveItem[]) => {
      if (moves.length === 0) return
      commitBatchUpdates(
        moves.map((item) => ({ elementId: item.id, patch: { position: item.position } })),
      )
    },
    [commitBatchUpdates],
  )

  const handleDeleteSelected = useCallback(
    (ids: readonly string[]) => {
      if (ids.length === 0) return
      // 新建后立即撤销再按 Delete 时, 选中项可能已不在画板上: 只删除仍存在的元素, 并清掉失效选中
      const docElements = store.getDocument().elements
      const liveIds = ids.filter((id) => docElements[id] !== undefined)
      if (liveIds.length > 0) {
        store.applyTransaction(buildUserDeleteTransaction(liveIds, undefined, activeActorId))
      }
      store.setSelection([])
      store.clearTransientStates()
    },
    [activeActorId, store],
  )

  const cloneElementsBatch = useCallback(
    (sourceIds: readonly string[]) => {
      const docElements = store.getDocument().elements
      const nodeSet = new Set(
        sourceIds.filter((id) => {
          const el = docElements[id]
          return el !== undefined && el.type !== 'connector' && el.type !== 'scene'
        }),
      )
      if (nodeSet.size === 0) return
      const idMap = new Map<string, string>()
      const clones: CanvasElement[] = []
      const newNodeIds: string[] = []

      for (const oldId of nodeSet) {
        const el = docElements[oldId]
        if (!el) continue
        const newId = `el-${createId('id')}`
        idMap.set(oldId, newId)
        newNodeIds.push(newId)
        clones.push({
          ...el,
          id: newId,
          position: {
            x: Math.min(CANVAS_WIDTH - el.size.width, el.position.x + 24),
            y: Math.min(CANVAS_HEIGHT - el.size.height, el.position.y + 24),
          },
        } as CanvasElement)
      }

      for (const el of Object.values(docElements)) {
        if (el.type === 'connector' && nodeSet.has(el.fromId) && nodeSet.has(el.toId)) {
          const nextFrom = idMap.get(el.fromId)
          const nextTo = idMap.get(el.toId)
          if (nextFrom && nextTo) {
            clones.push({
              ...el,
              id: `el-${createId('id')}`,
              fromId: nextFrom,
              toId: nextTo,
            })
          }
        }
      }

      commitDraftCreate(clones)
      store.setSelection(newNodeIds)
      store.setHighlight(newNodeIds)
      store.setFocus(newNodeIds[0] ?? null)
    },
    [commitDraftCreate, store],
  )

  // 全局快捷键: Cmd+K 命令面板 + Ctrl/Cmd+Shift+F 专注模式 + 复制/粘贴/克隆
  useEffect(() => {
    const isEditable = (target: EventTarget | null) =>
      target instanceof Element &&
      Boolean(target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]'))

    /** 按真实的保存状态播报: 保存正常时是工作台轻提示, 存不进去时走全局失败提示 */
    const announceSaveStatus = (status: SaveStatus) => {
      const toast = saveShortcutToast(status)
      if (toast.channel === 'workbench') setWorkbenchToast(toast.text)
      else onNotify(toast.notice)
    }

    const onKeyDown = (event: KeyboardEvent) => {
      const mod = event.ctrlKey || event.metaKey
      const key = event.key.toLowerCase()
      // 保存(issue #157):画布每次改动后都会自动保存,这里只拦下浏览器默认的「保存网页」对话框。
      // 放在模态弹窗与输入焦点判定之前:无论焦点在哪、是否有弹窗打开,都不该弹出浏览器对话框。
      // 提示跟随真实保存状态(issue #159): 保存失败时先重试一次, 重试的结果经全局轻提示如实播报;
      // 其余情况按当前状态提示, 不再一律说「已自动保存」。
      if (mod && key === 's') {
        event.preventDefault()
        if (saveStatus.kind === 'failed') {
          onRetrySave()
          return
        }
        announceSaveStatus(saveStatus)
        return
      }
      // 页面存在打开的模态弹窗时不处理画布 / 全局快捷键(只看页面状态,不依赖焦点位置)。
      // 唯一例外:命令面板自身就是模态弹窗,再次按 Ctrl/Cmd+K 仍用于关闭它。
      if (hasOpenModal() && !(commandOpen && mod && key === 'k')) return
      if (mod && key === 'k') {
        event.preventDefault()
        setCommandOpen((prev) => !prev)
        return
      }
      // 查看快捷键(issue #157):焦点在输入框内时不处理,此时输入 ? 是正常打字
      if (event.key === '?' && !isEditable(event.target)) {
        event.preventDefault()
        openShortcutsHelp()
        return
      }
      if (view !== 'canvas' || isEditable(event.target)) return
      if (mod && event.shiftKey && key === 'f') {
        event.preventDefault()
        onToggleZenMode()
        return
      }
      if (mod && key === 'c') {
        const docElements = store.getDocument().elements
        const selected = store.getSnapshot().selectedIds
        const nodes = selected
          .map((id) => docElements[id])
          .filter(
            (el): el is CanvasElement =>
              el !== undefined && el.type !== 'connector' && el.type !== 'scene',
          )
        if (nodes.length === 0) return
        const nodeIdSet = new Set(nodes.map((n) => n.id))
        const connectors = Object.values(docElements).filter(
          (el): el is ConnectorElement =>
            el.type === 'connector' && nodeIdSet.has(el.fromId) && nodeIdSet.has(el.toId),
        )
        clipboardRef.current = { nodes, connectors }
      } else if (mod && key === 'v') {
        const clip = clipboardRef.current
        if (!clip || clip.nodes.length === 0) return
        event.preventDefault()
        const idMap = new Map<string, string>()
        const created: CanvasElement[] = []
        const newIds: string[] = []
        for (const el of clip.nodes) {
          const newId = `el-${createId('id')}`
          idMap.set(el.id, newId)
          newIds.push(newId)
          created.push({
            ...el,
            id: newId,
            position: {
              x: Math.min(CANVAS_WIDTH - el.size.width, el.position.x + 24),
              y: Math.min(CANVAS_HEIGHT - el.size.height, el.position.y + 24),
            },
          } as CanvasElement)
        }
        for (const conn of clip.connectors) {
          const nextFrom = idMap.get(conn.fromId)
          const nextTo = idMap.get(conn.toId)
          if (nextFrom && nextTo) {
            created.push({
              ...conn,
              id: `el-${createId('id')}`,
              fromId: nextFrom,
              toId: nextTo,
            })
          }
        }
        commitDraftCreate(created)
        store.setSelection(newIds)
        store.setHighlight(newIds)
        store.setFocus(newIds[0] ?? null)
      } else if (mod && key === 'd') {
        const selected = store.getSnapshot().selectedIds
        if (selected.length === 0) return
        event.preventDefault()
        cloneElementsBatch(selected)
      } else if (!mod && key === 'v') {
        setActiveCreateTool('select')
      } else if (!mod && key === 'h') {
        setActiveCreateTool((prev) => (prev === 'pan' ? 'select' : 'pan'))
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    cloneElementsBatch,
    commandOpen,
    commitDraftCreate,
    onNotify,
    onRetrySave,
    onToggleZenMode,
    openShortcutsHelp,
    saveStatus,
    store,
    view,
  ])

  /** 新建成功后置为选中态, 与在画布上点击选中元素的呈现一致(选中框 / 控制点 / 检查器立即出现) */
  const selectCreatedElement = (elementId: string) => {
    store.setSelection([elementId])
    store.setHighlight([elementId])
    store.setFocus(elementId)
  }

  /**
   * 工具条新建: 以视口可视区域中心为基准取点(有选中元素时贴其下方或右侧),
   * 与既有元素级联错开并夹取在画板内; 新元素因此不在视野内时平移视图使其居中可见。
   */
  const spawnElementFromViewport = (build: (position: Point) => CanvasElement, size: Size) => {
    setView('canvas')
    const docElements = Object.values(store.getDocument().elements)
    const spawn = resolveElementSpawn({
      viewport: measureSpawnViewport(stageRef.current, panOffset, effectiveScale),
      canvasSize: CANVAS_SIZE,
      size,
      obstacles: collectSpawnObstacles(docElements),
      anchor: resolveSpawnAnchor(store.getSnapshot().selectedIds, docElements),
    })
    const element = build(spawn.position)
    commitDraftCreate([element])
    selectCreatedElement(element.id)
    if (spawn.panDelta.x !== 0 || spawn.panDelta.y !== 0) {
      leaveContentFit()
      setPanOffset((prev) => ({
        x: Math.round(prev.x + spawn.panDelta.x),
        y: Math.round(prev.y + spawn.panDelta.y),
      }))
    }
  }

  /** 点击 / 双击处创建: 落点夹取在画板内, 不移动视图(点击处天然在视野内) */
  const spawnElementAtPoint = (
    build: (position: Point) => CanvasElement,
    size: Size,
    point: Point,
  ) => {
    const element = build(clampSpawnOrigin(point, size, CANVAS_SIZE))
    commitDraftCreate([element])
    selectCreatedElement(element.id)
  }

  const handleCreateText = () => {
    spawnElementFromViewport((position) => buildTextElement(position, '文本'), DEFAULT_TEXT_SIZE)
    setActiveCreateTool('select')
  }

  const handleCreateShape = (kind: ShapeKind) => {
    spawnElementFromViewport((position) => buildShapeElement(position, kind), DEFAULT_SHAPE_SIZE)
    setActiveCreateTool('select')
  }

  const handleCreateAtPoint = (point: Point) => {
    if (activeCreateTool === 'text') {
      spawnElementAtPoint(
        (position) => buildTextElement(position, '文本'),
        DEFAULT_TEXT_SIZE,
        point,
      )
      setActiveCreateTool('select')
    } else if (activeCreateTool !== 'select' && activeCreateTool !== 'pan') {
      spawnElementAtPoint(
        (position) => buildShapeElement(position, activeCreateTool),
        DEFAULT_SHAPE_SIZE,
        point,
      )
      setActiveCreateTool('select')
    }
  }

  const handleUseTemplate = (template: TemplateId) => {
    commitCreate(createTemplateElements(template, activePreset.canvas))
  }

  const resetEditorState = () => {
    setEditorPoint(null)
    setEditorTargetId(null)
    setEditorInitialText('')
    setEditorSize(undefined)
    setEditorAlign('left')
    setEditorFontSize(14)
    setEditorAllowEmpty(false)
  }

  const handleEditorCommit = (text: string) => {
    const point = editorPoint
    const targetId = editorTargetId
    resetEditorState()
    if (targetId !== null) {
      commitUpdate(targetId, { text })
      return
    }
    if (point) {
      spawnElementAtPoint((position) => buildTextElement(position, text), DEFAULT_TEXT_SIZE, point)
    }
  }

  const adjustZoom = (delta: number) => {
    const next = Math.min(
      MAX_VIEWPORT_SCALE,
      Math.max(MIN_VIEWPORT_SCALE, Math.round((effectiveScale + delta) * 20) / 20),
    )
    triggerSmoothViewport()
    leaveContentFit()
    setManualScale(next)
  }

  const handleResetHundred = () => {
    triggerSmoothViewport()
    leaveContentFit()
    setManualScale(1)
    setPanOffset({ x: 0, y: 0 })
  }

  const handleResetHundredRef = useRef(handleResetHundred)
  useEffect(() => {
    handleResetHundredRef.current = handleResetHundred
  })

  /**
   * 一键恢复可读缩放(issue #153): 用户主动缩放或按「适应」把视图缩到可读下限以下后,
   * 清掉手动缩放与平移、退出内容适配态, 回到不低于 50% 的自动适配缩放。
   */
  const handleRestoreReadableZoom = () => {
    triggerSmoothViewport()
    leaveContentFit()
    setManualScale(null)
    setPanOffset({ x: 0, y: 0 })
  }

  /**
   * 从「更多画布操作」打开被收起的顶栏浮层(窄窗口, issue #153): 菜单收起、其余浮层关闭,
   * 再打开目标浮层; 浮层挂在「更多」按钮下方。
   */
  const openDetachedPopover = (open: () => void) => {
    setCanvasMoreOpen(false)
    setHealthOpen(false)
    setExportMenuOpen(false)
    setCollabMenuOpen(false)
    setThemePickerOpen(false)
    open()
  }

  /**
   * 「适应」= 看到全部内容: 没有元素或元素都在画板内时与原先一致(按画板适配、平移归零, 不放大视图);
   * 有元素超出画板时按「画板 ∪ 内容」缩放并居中, 同时进入内容适配态, 舞台尺寸变化时重新适配。
   */
  const handleFitViewport = () => {
    const stage = stageRef.current
    const fit = stage === null ? null : measureContentFit(stage, contentBox)
    const fitsContent = fit !== null && fit.exceedsArtboard
    triggerSmoothViewport()
    setFitContentBox(fitsContent ? contentBox : null)
    setManualScale(fitsContent ? fit.scale : null)
    setPanOffset(fitsContent ? fit.pan : { x: 0, y: 0 })
  }

  // 提交后把最新的「适应」闭包交给下面的快捷键使用(它随内容变化,不宜作为 effect 的依赖)
  const fitViewportRef = useRef(handleFitViewport)
  useEffect(() => {
    fitViewportRef.current = handleFitViewport
  })

  // 画布视口缩放快捷键：Ctrl/Cmd+0 重置 100%，Shift+1 适应全部内容
  useEffect(() => {
    if (view !== 'canvas') return
    const isEditable = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false
      const tag = target.tagName
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable
    }
    const onViewportKeyDown = (event: KeyboardEvent) => {
      if (hasOpenModal() || isEditable(event.target)) return
      const mod = event.ctrlKey || event.metaKey
      if (mod && event.key === '0') {
        event.preventDefault()
        handleResetHundredRef.current()
      } else if (!mod && event.shiftKey && event.key === '!') {
        event.preventDefault()
        fitViewportRef.current()
      }
    }
    window.addEventListener('keydown', onViewportKeyDown)
    return () => window.removeEventListener('keydown', onViewportKeyDown)
  }, [view])

  // 持有最新视口状态供非被动 wheel 监听实时读取，避免每次缩放平移重新绑定监听
  const viewportStateRef = useRef({
    effectiveScale,
    panOffset,
    viewportRegion,
    leaveContentFit,
  })
  useEffect(() => {
    viewportStateRef.current = {
      effectiveScale,
      panOffset,
      viewportRegion,
      leaveContentFit,
    }
  })

  // 非被动原生 wheel 监听：Ctrl/Cmd+滚轮（含触控板捏合）阻止浏览器缩放并以光标为锚点平滑缩放；
  // 普通滚轮、双指滑动与 Shift+滚轮通过帧内合并 rAF 批处理，消除连续重渲染卡顿与边界弹跳
  useEffect(() => {
    const stage = stageRef.current
    if (stage === null || view !== 'canvas') return
    let wheelRafId: number | null = null
    let pendingPan: Point | null = null
    let pendingScale: number | null = null
    let cachedLimits: ReturnType<typeof measureWheelPanLimits> | null = null

    const flushWheel = () => {
      wheelRafId = null
      const nextPan = pendingPan
      const nextScale = pendingScale
      pendingPan = null
      pendingScale = null
      cachedLimits = null
      if (nextPan !== null) setPanOffset(nextPan)
      if (nextScale !== null) setManualScale(nextScale)
    }

    const scheduleFlush = () => {
      if (wheelRafId === null) {
        wheelRafId = window.requestAnimationFrame(flushWheel)
      }
    }

    const onNativeWheel = (event: WheelEvent) => {
      if (isStageHudTarget(event.target)) return
      setContextMenu(null)
      const {
        effectiveScale: renderedScale,
        panOffset: renderedPan,
        viewportRegion: regionNow,
        leaveContentFit: exitFit,
      } = viewportStateRef.current
      const scaleNow = pendingScale ?? renderedScale
      const panNow = pendingPan ?? renderedPan
      const rawDx = normalizeWheelDelta(event.deltaX, event.deltaMode)
      const rawDy = normalizeWheelDelta(event.deltaY, event.deltaMode)

      if (event.ctrlKey || event.metaKey) {
        event.preventDefault()
        setSmoothViewport(false)
        // 按滚轮位移指数倍乘缩放，触控板微捏合与鼠标滚轮均平滑顺手
        const clampedDelta = Math.max(-120, Math.min(120, rawDy))
        const factor = Math.exp(-clampedDelta * 0.0025)
        const nextScale = Math.min(
          MAX_VIEWPORT_SCALE,
          Math.max(MIN_VIEWPORT_SCALE, Number((scaleNow * factor).toFixed(3))),
        )
        if (nextScale === scaleNow) return
        const frame = frameRef.current
        if (frame !== null) {
          const rect = frame.getBoundingClientRect()
          const anchorX = rect.left + rect.width / 2 + (panNow.x - renderedPan.x)
          const anchorY = rect.top + (panNow.y - renderedPan.y)
          const ratio = nextScale / scaleNow - 1
          pendingPan = {
            x: panNow.x - (event.clientX - anchorX) * ratio,
            y: panNow.y - (event.clientY - anchorY) * ratio,
          }
        }
        pendingScale = nextScale
        cachedLimits = null
        exitFit()
        scheduleFlush()
        return
      }

      const dx = event.shiftKey && rawDx === 0 ? rawDy : rawDx
      const dy = event.shiftKey && rawDx === 0 ? 0 : rawDy
      if (dx !== 0 || dy !== 0) {
        event.preventDefault()
        setSmoothViewport(false)
        if (cachedLimits === null) {
          cachedLimits = measureWheelPanLimits(stage, scaleNow, regionNow)
        }
        pendingPan = {
          x: clampDeltaTowardsRange(panNow.x, -dx, cachedLimits.x.min, cachedLimits.x.max),
          y: clampDeltaTowardsRange(panNow.y, -dy, cachedLimits.y.min, cachedLimits.y.max),
        }
        exitFit()
        scheduleFlush()
      }
    }

    stage.addEventListener('wheel', onNativeWheel, { passive: false })
    return () => {
      stage.removeEventListener('wheel', onNativeWheel)
      if (wheelRafId !== null) {
        window.cancelAnimationFrame(wheelRafId)
      }
    }
  }, [view])

  useEffect(() => {
    if (contextMenu === null) return
    const closeMenu = () => setContextMenu(null)
    const onPointerDown = (event: PointerEvent) => {
      if (event.target instanceof Element && event.target.closest('.canvas-context-menu')) return
      closeMenu()
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeMenu()
    }
    window.addEventListener('pointerdown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [contextMenu])

  const openElementEditor = (id: string) => {
    const docElements = store.getDocument().elements
    const element = docElements[id]
    if (element === undefined || element.type === 'image' || element.type === 'scene') {
      return
    }
    if (element.type === 'connector') {
      const fromEl = docElements[element.fromId]
      const toEl = docElements[element.toId]
      if (!fromEl || !toEl) return
      const pts = computeConnectorPathPoints(
        fromEl,
        toEl,
        element.fromAnchor ?? 'auto',
        element.toAnchor ?? 'auto',
      )
      const mid = polylineMidpoint(pts)
      setEditorPoint({
        x: Math.min(Math.max(8, mid.x - 80), CANVAS_WIDTH - 168),
        y: Math.min(Math.max(8, mid.y - 20), CANVAS_HEIGHT - 46),
      })
      setEditorTargetId(id)
      setEditorInitialText(element.text ?? '')
      setEditorSize({ width: 160, height: 38 })
      setEditorAlign('center')
      setEditorFontSize(12)
      setEditorAllowEmpty(true)
      return
    }
    const isShape = element.type === 'shape'
    setEditorPoint({
      x: element.position.x + (isShape ? 4 : 0),
      y: element.position.y + (isShape ? 4 : 0),
    })
    setEditorTargetId(id)
    setEditorInitialText(element.text)
    setEditorSize({
      width: Math.max(40, element.size.width - (isShape ? 8 : 0)),
      height: Math.max(30, element.size.height - (isShape ? 8 : 0)),
    })
    setEditorAlign(element.type === 'shape' ? 'center' : (element.style.textAlign ?? 'left'))
    setEditorFontSize(element.style.fontSize ?? 14)
    setEditorAllowEmpty(isShape)
  }

  const handleStageContextMenu = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (isStageHudTarget(event.target) || editorPoint !== null) return
    event.preventDefault()
    const stage = stageRef.current
    const stageRect = stage?.getBoundingClientRect()
    if (stageRect === undefined) return
    const targetGroup =
      event.target instanceof Element ? event.target.closest('[data-element-id]') : null
    const targetElementId = targetGroup?.getAttribute('data-element-id') ?? null
    if (targetElementId !== null && !snapshot.selectedIds.includes(targetElementId)) {
      store.setSelection([targetElementId])
      store.setHighlight([])
      store.setFocus(null)
    }
    const frameRect = frameRef.current?.getBoundingClientRect()
    const canvasPoint: Point =
      frameRect !== undefined && effectiveScale > 0
        ? {
            x: Math.round((event.clientX - frameRect.left) / effectiveScale),
            y: Math.round((event.clientY - frameRect.top) / effectiveScale),
          }
        : { x: Math.round(CANVAS_WIDTH / 2), y: Math.round(CANVAS_HEIGHT / 2) }
    const menuWidth = 188
    const menuHeight = targetElementId !== null ? 228 : 176
    const x = Math.max(
      12,
      Math.min(stageRect.width - menuWidth - 12, event.clientX - stageRect.left),
    )
    const y = Math.max(
      12,
      Math.min(stageRect.height - menuHeight - 12, event.clientY - stageRect.top),
    )
    setContextMenu({ x, y, canvasPoint, targetElementId })
  }

  const handleStagePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (isStageHudTarget(event.target)) return
    setContextMenu(null)
    const isMiddleButton = event.button === 1
    const panGesture = spacePressed || isMiddleButton || activeCreateTool === 'pan'
    if (!panGesture) return
    event.preventDefault()
    event.currentTarget.setPointerCapture?.(event.pointerId)
    setSmoothViewport(false)
    leaveContentFit()
    setIsPanning(true)
    panStartRef.current = {
      clientX: event.clientX,
      clientY: event.clientY,
      origin: panOffset,
    }
  }

  const handleStagePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!isPanning || panStartRef.current === null) return
    const dx = event.clientX - panStartRef.current.clientX
    const dy = event.clientY - panStartRef.current.clientY
    const nextPan = {
      x: panStartRef.current.origin.x + dx,
      y: panStartRef.current.origin.y + dy,
    }
    pendingPanRef.current = nextPan
    viewportStateRef.current = {
      ...viewportStateRef.current,
      panOffset: nextPan,
    }
    if (panRafRef.current === null) {
      panRafRef.current = window.requestAnimationFrame(() => {
        panRafRef.current = null
        if (pendingPanRef.current !== null) {
          setPanOffset(pendingPanRef.current)
        }
      })
    }
  }

  const handleStagePointerUp = () => {
    if (!isPanning) return
    if (panRafRef.current !== null) {
      window.cancelAnimationFrame(panRafRef.current)
      panRafRef.current = null
    }
    if (pendingPanRef.current !== null) {
      viewportStateRef.current = {
        ...viewportStateRef.current,
        panOffset: pendingPanRef.current,
      }
      setPanOffset(pendingPanRef.current)
      pendingPanRef.current = null
    }
    setIsPanning(false)
    panStartRef.current = null
  }

  /** 把导出结果转成全局轻提示：成功报文件名，失败报原因（失败时可在原因后附一句替代方案） */
  const notifyExportOutcome = (label: string, outcome: ExportOutcome, advice?: string) => {
    if (outcome.ok) {
      onNotify({ kind: 'ok', text: `已导出 ${outcome.filename}` })
      return
    }
    onNotify({
      kind: 'error',
      text: `导出 ${label} 失败：${outcome.reason}${advice === undefined ? '' : `，${advice}`}`,
    })
  }

  // 画布 SVG 只在画布视图挂载：不在画布视图时经命令面板触发的导出拿不到画布内容，
  // 明确回报失败而不是静默无反馈
  const exportCanvasMissingToast = (label: string): AppToast => ({
    kind: 'error',
    text: `导出 ${label} 失败：画布尚未显示，请先切回画布视图`,
  })

  const exportBadgeOptions: SerializeCanvasSvgOptions = {
    includeAttributionBadges: exportIncludeBadge,
    ...(exportIncludeBadge
      ? {
          attributions: attributionSummary.byElementId,
          elements: snapshot.document.elements,
        }
      : {}),
  }

  const handleExportSvg = () => {
    setExportMenuOpen(false)
    const svgElement = canvasSvgRef.current
    if (svgElement === null) {
      onNotify(exportCanvasMissingToast('SVG'))
      return
    }
    notifyExportOutcome(
      'SVG',
      exportCanvasAsSvg(svgElement, activeSession?.title, exportBadgeOptions),
    )
  }

  const handleExportPng = async () => {
    setExportMenuOpen(false)
    const svgElement = canvasSvgRef.current
    if (svgElement === null) {
      onNotify(exportCanvasMissingToast('PNG'))
      return
    }
    const outcome = await exportCanvasAsPng(svgElement, activeSession?.title, exportBadgeOptions)
    notifyExportOutcome('PNG', outcome, '可改用「导出 SVG 矢量图」')
  }

  const handleExportJson = () => {
    setExportMenuOpen(false)
    // 文档里的标题盖成当前显示的画布名称:导出的 JSON 内容与列表、顶栏显示一致(issue #154)
    notifyExportOutcome(
      'JSON',
      exportCanvasAsJson(
        withDocumentTitle(store.getDocument(), activeSession?.title ?? '未命名画布'),
        activeSession?.title,
      ),
    )
  }

  /** 保存失败时的自救入口(issue #159): 把当前画布下载成可重新导入的文件, 不经过本地存储 */
  const handleExportBackup = () => {
    notifyExportOutcome(
      '备份',
      exportCanvasAsJson(store.getDocument(), activeSession?.title),
      '请先把画布另存为文件，再刷新或关闭页面',
    )
  }

  const handleExportRepro = () => {
    setExportMenuOpen(false)
    const currentSnap = store.getSnapshot()
    let sessionEvents: readonly unknown[] | undefined
    try {
      const rawSession = window.localStorage.getItem(`ac::agent::session::v1::${activeId}`)
      if (rawSession !== null) {
        const parsed: unknown = JSON.parse(rawSession)
        if (Array.isArray(parsed)) {
          sessionEvents = parsed
        } else if (
          typeof parsed === 'object' &&
          parsed !== null &&
          Array.isArray((parsed as { events?: unknown }).events)
        ) {
          sessionEvents = (parsed as { events: readonly unknown[] }).events
        }
      }
    } catch {
      // 忽略损坏的本地会话缓存,仅导出画布快照与归因事务
    }
    notifyExportOutcome(
      '故障复现包',
      exportCanvasReproBundle(
        {
          title: activeSession?.title,
          // 与 JSON 导出同一规则:文档里的标题与当前显示的画布名称一致
          document: withDocumentTitle(currentSnap.document, activeSession?.title ?? '未命名画布'),
          transactions: currentSnap.transactions,
          selectedIds: currentSnap.selectedIds,
          ...(sessionEvents !== undefined ? { sessionEvents } : {}),
        },
        activeSession?.title,
      ),
    )
  }

  useEffect(() => {
    if (workbenchToast === null) return
    const timer = window.setTimeout(() => setWorkbenchToast(null), 4500)
    return () => window.clearTimeout(timer)
  }, [workbenchToast])

  const activePendingRevert =
    pendingRevert !== null && pendingRevert.canvasId === activeSession?.id ? pendingRevert : null

  const handleRequestRevertEpisode = useCallback(
    (episode: string) => {
      const preview = previewEpisodeRevert(episode)
      if (!preview.canRevert) {
        setWorkbenchToast(preview.message ?? '该轮次操作已撤回或不存在有效变更')
        return
      }
      setPendingRevert({ ...preview, episode, canvasId: activeSession?.id })
    },
    [activeSession?.id, previewEpisodeRevert],
  )

  const handleConfirmRevertEpisode = useCallback(() => {
    if (activePendingRevert === null) return
    const target = activePendingRevert
    setPendingRevert(null)
    const result = revertEpisode(target.episode)
    if (!result.ok) {
      setWorkbenchToast(result.message ?? '撤回失败')
      return
    }
    setWorkbenchToast(result.message ?? `已撤回本轮改写（影响 ${target.affectedCount} 个元素）`)
  }, [activePendingRevert, revertEpisode])

  const handleCopyShareLink = () => {
    const url = new URL(window.location.href)
    url.searchParams.set('room', effectiveRoomId)
    void Promise.resolve(navigator.clipboard?.writeText?.(url.toString())).catch(() => {
      // 无剪贴板写入权限环境（如非 HTTPS 或无头浏览器）静默降级
    })
    setCopiedShareLink(true)
    window.setTimeout(() => setCopiedShareLink(false), 1800)
  }

  /**
   * 关闭 / 删除画布。顶栏「关闭画布」关的是当前画布;列表菜单「删除」可以删任意一张(issue #154):
   * 删的不是当前画布时只把它移出列表,其它画布与当前视图都不变。
   */
  const doCloseCanvas = (canvasId?: string) => {
    const closing =
      canvasId === undefined ? activeSession : sessions.find((session) => session.id === canvasId)
    if (closing === undefined) return
    setConfirmCloseCanvasOpen(false)
    removeCanvasRecords(closing.id)
    if (closing.id !== activeId) {
      setSessionState((prev) => ({
        ...prev,
        sessions: prev.sessions.filter((session) => session.id !== closing.id),
      }))
      return
    }
    const remaining = sessions.filter((session) => session.id !== closing.id)
    // 关闭之后切到剩余画布里的第一个(列表里紧挨着的下一张),与菜单项、确认弹窗里点名的去向一致
    const next = recentSessions.find((session) => session.id !== closing.id)
    setCanvasPrompts([])
    onMentionedIdsChange([])
    resetEditorState()
    setAuditElementFilter(null)
    setConversationKey((key) => key + 1)
    if (next === undefined) {
      const session = createCanvasSession('未命名画布')
      activeIdRef.current = session.id
      setSessionState({ sessions: [session], activeId: session.id })
      store.reset(session.document)
      setInitialPrompt(undefined)
      setStarted(false)
      setView('feed')
      onLeaveWorkspace()
      return
    }
    activeIdRef.current = next.id
    setSessionState({ sessions: remaining, activeId: next.id })
    setCanvasPrompts(loadCanvasPromptQueue(next.id))
    store.reset(next.document)
    hydrateStoreTransactions(store, next.transactions ?? [])
    setStarted(true)
    setView('canvas')
  }

  /** 列表菜单「删除」:确认弹窗里点击「删除画布」之后执行 */
  const doDeleteCanvas = (canvasId: string) => {
    setDeleteCanvasId(null)
    doCloseCanvas(canvasId)
  }

  /** 列表菜单「复制」:复制画布、元素与对话记录,然后切到副本(issue #154) */
  const duplicateCanvas = (canvasId: string) => {
    const source = sessions.find((session) => session.id === canvasId)
    if (source === undefined) return
    const currentSnap = store.getSnapshot()
    // 复制的是当前画布时以 store 里的最新内容为准
    const origin =
      source.id === activeId
        ? {
            ...source,
            document: currentSnap.document,
            transactions: currentSnap.transactions.slice(-MAX_SESSION_TRANSACTIONS),
          }
        : source
    const copy = duplicateCanvasSession(origin, sessions)
    // 只带走已落盘的对话记录;待发送的指令不带过去,副本一打开就替用户把指令发出去
    copyCanvasAgentSession(origin.id, copy.id)
    setConversationKey((key) => key + 1)
    saveCanvasPromptQueue(activeId, canvasPrompts)
    setCanvasPrompts([])
    onMentionedIdsChange([])
    resetEditorState()
    setAuditElementFilter(null)
    activeIdRef.current = copy.id
    setSessionState((prev) => ({ sessions: [...prev.sessions, copy], activeId: copy.id }))
    store.reset(copy.document)
    hydrateStoreTransactions(store, copy.transactions ?? [])
    setStarted(true)
    setView('canvas')
    onNotify({ kind: 'ok', text: `已复制为「${copy.title}」` })
  }

  const doNewCanvas = () => {
    const currentSnap = store.getSnapshot()
    const currentIsDisposableEmpty =
      activeSession !== undefined &&
      Object.keys(currentSnap.document.elements).length === 0 &&
      currentSnap.transactions.length === 0 &&
      isDefaultUntitledTitle(activeSession.title)

    // 当前画布本身就是闲置空草稿时直接回到首页复用它，避免反复生成「未命名画布 2 / 3」
    if (currentIsDisposableEmpty) {
      setInitialPrompt(undefined)
      setCanvasPrompts([])
      onMentionedIdsChange([])
      resetEditorState()
      setAuditElementFilter(null)
      setConfirmNewCanvasOpen(false)
      setView('feed')
      setStarted(false)
      onLeaveWorkspace()
      return
    }

    const session = createCanvasSession(nextUntitledCanvasTitle(sessions))
    onSavePromptQueue(activeId, canvasPrompts)
    clearCanvasPromptQueue(session.id)
    activeIdRef.current = session.id
    setSessionState((prev) =>
      pruneEmptyCanvasSessions(
        {
          sessions: [
            ...prev.sessions.map((item) =>
              item.id === prev.activeId
                ? {
                    ...item,
                    document: withDocumentTitle(currentSnap.document, item.title),
                    transactions: currentSnap.transactions.slice(-MAX_SESSION_TRANSACTIONS),
                  }
                : item,
            ),
            session,
          ],
          activeId: session.id,
        },
        session.id,
      ),
    )
    store.reset(session.document)
    setConversationKey((key) => key + 1)
    setInitialPrompt(undefined)
    setCanvasPrompts([])
    onMentionedIdsChange([])
    resetEditorState()
    setAuditElementFilter(null)
    setConfirmNewCanvasOpen(false)
    setView('feed')
    setStarted(false)
    onLeaveWorkspace()
  }

  const handleNewCanvas = () => {
    if (elementCount > 0) {
      setConfirmNewCanvasOpen(true)
      return
    }
    doNewCanvas()
  }

  const switchCanvas = (id: string) => {
    if (id === activeId) return
    const target = sessions.find((session) => session.id === id)
    if (!target) return
    const currentSnap = store.getSnapshot()
    const leavingSession = activeSession
    const dropLeaving =
      leavingSession !== undefined &&
      Object.keys(currentSnap.document.elements).length === 0 &&
      currentSnap.transactions.length === 0 &&
      isDefaultUntitledTitle(leavingSession.title)
    setConversationKey((key) => key + 1)
    if (dropLeaving) {
      removeCanvasRecords(activeId)
    } else {
      onSavePromptQueue(activeId, canvasPrompts)
    }
    setCanvasPrompts(loadCanvasPromptQueue(id))
    onMentionedIdsChange([])
    resetEditorState()
    setAuditElementFilter(null)
    activeIdRef.current = id
    setSessionState((prev) =>
      pruneEmptyCanvasSessions(
        {
          sessions: dropLeaving
            ? prev.sessions.filter((item) => item.id !== prev.activeId)
            : prev.sessions.map((item) =>
                item.id === prev.activeId
                  ? {
                      ...item,
                      document: withDocumentTitle(currentSnap.document, item.title),
                      transactions: currentSnap.transactions.slice(-MAX_SESSION_TRANSACTIONS),
                      updatedAt: Date.now(),
                    }
                  : item,
              ),
          activeId: id,
        },
        id,
      ),
    )
    store.reset(target.document)
    hydrateStoreTransactions(store, target.transactions ?? [])
    setStarted(true)
    setView('canvas')
  }

  /** 重命名一张画布(顶栏标题或列表菜单):名称与另一张画布重复时提示原因并保留原名称 */
  const renameCanvas = (canvasId: string, title: string): boolean => {
    const result = renameCanvasSession(sessions, canvasId, title)
    if (!result.ok) {
      onNotify({ kind: 'error', text: result.message })
      return false
    }
    if (result.sessions !== sessions) {
      setSessionState((prev) => {
        const next = renameCanvasSession(prev.sessions, canvasId, title)
        return next.ok ? { ...prev, sessions: next.sessions } : prev
      })
    }
    return true
  }

  /**
   * 提交顶栏标题的重命名。名称为空或没有变化时直接结束、什么都不改;
   * 名称与另一张画布重复时给出提示:`keepEditingOnRejection` 为真(按回车提交)时保留编辑状态,
   * 用户可以直接改名;失焦提交则结束编辑并保留原名称。
   */
  const commitRenameTitle = (keepEditingOnRejection: boolean) => {
    if (activeSession !== undefined) {
      const nextTitle = titleDraft.trim()
      const changed = nextTitle !== '' && nextTitle !== activeSession.title
      if (!changed || renameCanvas(activeSession.id, nextTitle) || !keepEditingOnRejection) {
        setEditingTitle(false)
      }
      return
    }
    setEditingTitle(false)
  }

  const [editingSceneId, setEditingSceneId] = useState<string | null>(null)
  const editingSceneElement =
    editingSceneId === null ? undefined : snapshot.document.elements[editingSceneId]
  const editingScene =
    editingSceneElement?.type === 'scene' ? (editingSceneElement as SceneElement) : undefined

  /** 场景内容编辑:spec + 重排在同一条工具事务里完成。 */
  const handleSaveScene = async (sceneId: string, spec: SceneSpec) => {
    const result = await basePanelDeps.executeTool(
      {
        callId: `scene-edit-${Date.now()}`,
        toolName: 'reflow_scene',
        input: { sceneId, spec },
      },
      `scene-edit-${Date.now()}`,
    )
    if (!result.ok) throw new Error(result.message)
  }

  /** 场景重排:直接复用 Agent 工具桥接,保证仍走 registry + 一条事务。 */
  const handleReflowScene = (sceneId: string) => {
    void basePanelDeps.executeTool(
      {
        callId: `reflow-${Date.now()}`,
        toolName: 'reflow_scene',
        input: { sceneId },
      },
      `reflow-${Date.now()}`,
    )
  }

  const handleSendInRightAgent = (prompt: string) => {
    if (zenMode) onToggleZenMode(false)
    setView('canvas')
    setRightCollapsed(false)
    openRightTab('agent')
    void harness.send(prompt)
  }

  const beginRightResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    const startX = event.clientX
    const startWidth = rightWidth
    const onMove = (moveEvent: PointerEvent) => {
      const next = Math.min(
        MAX_RIGHT_WIDTH,
        Math.max(MIN_RIGHT_WIDTH, startWidth + (startX - moveEvent.clientX)),
      )
      setRightWidth(next)
    }
    const onUp = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const selectedElements = visibleElements.filter((el) => snapshot.selectedIds.includes(el.id))

  const handleInlineAskAi = (prompt: string) => {
    const labels = selectedElements
      .map((el) => elementLabels[el.id] ?? el.id)
      .slice(0, 4)
      .join('、')
    const enrichedPrompt =
      selectedElements.length > 0
        ? `针对当前选中的 ${selectedElements.length} 个元素（${labels}）：${prompt}`
        : prompt
    if (zenMode) {
      void harness.send(enrichedPrompt)
      setWorkbenchToast('已向 AI 发送就地微调指令，可随时退出专注查看过程')
      return
    }
    setView('canvas')
    setRightCollapsed(false)
    openRightTab('agent')
    void harness.send(enrichedPrompt)
  }

  const collabButtonLabel =
    collabStatus.mode === 'standalone'
      ? '协作'
      : collabStatus.state === 'connected'
        ? `协作 · ${collabStatus.peers.length}`
        : collabStatus.state === 'connecting'
          ? '连接中'
          : '协作异常'

  const collabSummaryText =
    collabStatus.mode === 'standalone'
      ? '当前为本地编辑；开启后可通过房间链接邀请他人一起编辑画布'
      : collabStatus.state === 'connected'
        ? `房间已连接 · 当前 ${collabStatus.peers.length} 人在线`
        : collabStatus.state === 'connecting'
          ? '正在连接协作服务…'
          : (collabStatus.lastError ?? '连接异常，当前本地编辑不受影响')

  // 「更多画布操作」里协作条目右侧的即时状态(issue #153): 与顶栏按钮同一套状态用语
  const collabMenuHint =
    collabStatus.mode === 'standalone'
      ? '未开启'
      : collabStatus.state === 'connected'
        ? `已连接 · ${collabStatus.peers.length} 人`
        : collabStatus.state === 'connecting'
          ? '连接中'
          : '协作异常'

  // 窄窗口下体检 / 导出 / 协同浮层挂在「更多」按钮下方(issue #153): 浮层打开期间「更多」按钮保持高亮
  const detachedPopoverOpen = narrowViewport && (healthOpen || exportMenuOpen || collabMenuOpen)

  /** 经命令面板打开协同浮层: 窄窗口下顶栏没有协同按钮, 这是它的一条固定入口 */
  const openCollabMenu = () => {
    if (zenMode) onToggleZenMode(false)
    setHealthOpen(false)
    setExportMenuOpen(false)
    setThemePickerOpen(false)
    setCanvasMoreOpen(false)
    setCollabMenuOpen(true)
  }

  const commandPaletteCommands = useMemo(
    () => [
      {
        id: 'cmd-tab-inspector',
        label: '切换右侧面板：属性',
        hint: '样式与图层',
        run: () => {
          if (zenMode) onToggleZenMode(false)
          setView('canvas')
          setRightCollapsed(false)
          openRightTab('inspector')
        },
      },
      {
        id: 'cmd-tab-agent',
        label: '切换右侧面板：AI 助手',
        hint: 'AI',
        run: () => {
          if (zenMode) onToggleZenMode(false)
          setView('canvas')
          setRightCollapsed(false)
          openRightTab('agent')
        },
      },
      {
        id: 'cmd-tab-audit',
        label: '切换右侧面板：画布轨迹',
        hint: `${auditSummary.counts.total} 条`,
        run: () => {
          if (zenMode) onToggleZenMode(false)
          setView('canvas')
          setRightCollapsed(false)
          openRightTab('audit')
        },
      },
      {
        id: 'cmd-theme-toggle',
        label: effectiveTheme === 'dark' ? '切换至浅色主题' : '切换至深色主题',
        hint: '主题外观',
        run: () => updateWorkbenchPrefs({ theme: effectiveTheme === 'dark' ? 'light' : 'dark' }),
      },
      {
        id: 'cmd-health',
        label: '检查画布排版与连线',
        hint: `${healthReport.issues.length} 项建议`,
        run: () => {
          if (zenMode) onToggleZenMode(false)
          backToCanvas()
          setHealthOpen(true)
        },
      },
      {
        id: 'cmd-collab',
        label: '多人协作与房间分享',
        hint: '协作',
        // 窄窗口下顶栏没有协作按钮(issue #153), 命令面板是任何宽度都可达的入口
        run: openCollabMenu,
      },
      {
        id: 'cmd-export-png',
        label: '导出高清 PNG 位图 (2x)',
        hint: '导出',
        // PNG 生成是异步的，命令面板只负责触发，结果由全局轻提示回报
        run: () => {
          void handleExportPng()
        },
      },
      {
        id: 'cmd-export-svg',
        label: '导出 SVG 矢量图',
        hint: '导出',
        run: handleExportSvg,
      },
      {
        id: 'cmd-export-repro',
        label: '导出故障复现包 (.repro.json)',
        // 故障复现包是给开发回归用的能力，在命令面板里以「开发者」标识与常规命令区分
        hint: '开发者',
        run: handleExportRepro,
      },
      {
        id: 'cmd-zen-mode',
        label: zenMode ? '退出专注无界模式' : '进入专注无界模式',
        // 按键记号由命令面板按平台格式化后显示在行尾,与帮助面板同一口径(issue #156)
        shortcut: ['mod', 'shift', 'f'],
        run: () => {
          setView('canvas')
          onToggleZenMode()
        },
      },
      {
        id: 'cmd-shortcuts-help',
        label: '查看快捷键',
        shortcut: ['?'],
        run: openShortcutsHelp,
      },
      {
        // 新增命令排在既有命令之后:命令面板不带查询时只显示前 14 项,
        // 插在中间会改变既有命令的位置、把常用命令挤出默认列表(issue #154 的「新建画布」)
        id: 'cmd-new-canvas',
        label: '新建画布',
        hint: '会话',
        run: handleNewCanvas,
      },
      {
        id: 'cmd-open-settings',
        label: '打开设置',
        hint: '偏好与模型',
        shortcut: ['mod', ','],
        run: () => setSettingsOpen(true),
      },
      ...THEME_PRESETS.map((preset) => ({
        id: `cmd-preset-${preset.id}`,
        label: `切换主题：${preset.name}`,
        hint: preset.polarity === 'dark' ? '深色主题' : '浅色主题',
        run: () => onSelectPreset(preset.id),
      })),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      auditSummary.counts.total,
      healthReport.issues.length,
      effectiveTheme,
      activeSession?.title,
      elementCount,
      zenMode,
      onToggleZenMode,
      onSelectPreset,
      openShortcutsHelp,
    ],
  )

  // 体检 / 导出 / 协同三个浮层(issue #153): 宽窗口下挂在各自按钮的包裹层里; 窄窗口下按钮收进「更多画布操作」,
  // 同一份浮层改挂到「更多」按钮的包裹层里, 出现在「更多」按钮正下方、右缘对齐
  const healthPopover = healthOpen && (
    <div className="topbar-popover health-popover" data-testid="health-popover">
      <div className="health-popover-head">
        <strong>画布检查 · {healthReport.score} 分</strong>
        <span>{healthReport.issues.length} 项建议</span>
      </div>
      {healthReport.issues.length === 0 ? (
        <div className="health-empty">排版整洁，未发现重叠、孤立或空白节点。</div>
      ) : (
        <div className="health-issue-list">
          {healthReport.issues.map((issue) => (
            <div
              key={issue.id}
              className={`health-issue-item sev-${issue.severity}`}
              data-issue-kind={issue.kind}
            >
              <strong>{issue.title}</strong>
              <p>{issue.description}</p>
              <div className="health-issue-actions">
                <button
                  type="button"
                  className="health-locate-btn"
                  data-testid="health-issue-locate-btn"
                  title="在画布上选中并定位到相关元素"
                  onClick={() => {
                    backToCanvas()
                    focusElements(issue.elementIds)
                  }}
                >
                  定位
                </button>
                <button
                  type="button"
                  className="primary"
                  data-testid="health-issue-fix-btn"
                  onClick={() => {
                    setHealthOpen(false)
                    store.setSelection(issue.elementIds)
                    handleSendInRightAgent(issue.suggestedPrompt)
                  }}
                >
                  AI 自动修复
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )

  const exportPopover = exportMenuOpen && (
    <div className="topbar-popover export-popover" data-testid="export-popover">
      <button
        type="button"
        className="popover-action-item"
        data-testid="export-svg-btn"
        onClick={handleExportSvg}
      >
        <strong>导出 SVG 矢量图</strong>
        <span>纯净画布矢量文件，支持浏览器与设计工具打开</span>
      </button>
      <button
        type="button"
        className="popover-action-item"
        data-testid="export-png-btn"
        onClick={handleExportPng}
      >
        <strong>导出高清 PNG 位图 (2x)</strong>
        <span>高分辨率位图截图，适合文档插入与汇报演示</span>
      </button>
      <button
        type="button"
        className="popover-action-item"
        data-testid="export-json-btn"
        onClick={handleExportJson}
      >
        <strong>导出 JSON 数据</strong>
        <span>保存画布全部内容，可用于备份或再次导入</span>
      </button>
      {/* 「包含归因角标」开关：导出内容默认不带角标；位于常规导出项之后、「开发者」分组之前，
                    不使用 popover-action-item，因此不计入常规导出项 */}
      <div className="export-option-block" data-testid="export-attribution-option">
        <label className="export-option">
          <span className="export-option-text">
            <strong>显示来源标记</strong>
            <span>导出图片时保留「我 / AI」来源角标</span>
          </span>
          <input
            type="checkbox"
            role="switch"
            className="settings-switch"
            data-testid="export-attribution-switch"
            checked={exportIncludeBadge}
            aria-checked={exportIncludeBadge}
            onChange={(event) => {
              const next = event.target.checked
              setExportIncludeBadge(next)
              saveExportIncludeBadge(next)
            }}
          />
        </label>
        {/* 画布隐藏标记时，勾选保留角标会在导出结果中自动补绘角标 */}
        {exportIncludeBadge && !attributionEnabled && (
          <p className="export-option-hint" data-testid="export-attribution-hint">
            当前画布隐藏了标记，导出图片时仍会自动附带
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
          onClick={() => setExportDeveloperOpen((prev) => !prev)}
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
              onClick={handleExportRepro}
            >
              <strong>导出诊断包</strong>
              <span>包含完整画布数据与操作轨迹，便于排查问题</span>
            </button>
          </div>
        )}
      </div>
    </div>
  )

  const collabPopover = collabMenuOpen && (
    <div className="topbar-popover collab-popover" data-testid="collab-popover">
      <div className="collab-popover-head">
        <div>
          <strong>多人协作</strong>
          <span>{collabSummaryText}</span>
        </div>
        <button
          type="button"
          className={`collab-mode-switch${collabStatus.mode === 'collab' ? ' is-on' : ''}`}
          data-testid="collab-toggle-btn"
          onClick={() =>
            onCollabModeChange(collabStatus.mode === 'collab' ? 'standalone' : 'collab')
          }
        >
          {collabStatus.mode === 'collab' ? '已开启' : '未开启'}
        </button>
      </div>

      {collabStatus.state === 'degraded' && (
        <div className="collab-degraded-banner" data-testid="collab-degraded-banner">
          <span>{collabStatus.lastError ?? '连接异常，当前本地编辑不受影响'}</span>
          <button type="button" onClick={() => collabClientRef.current?.reconnect()}>
            重连
          </button>
        </div>
      )}

      <div className="collab-room-box">
        <span className="collab-room-label">房间 ID：{effectiveRoomId.slice(0, 18)}</span>
        <button
          type="button"
          className="collab-copy-btn"
          data-testid="collab-copy-link-btn"
          onClick={handleCopyShareLink}
        >
          {copiedShareLink ? '已复制链接' : '复制协同链接'}
        </button>
      </div>

      {collabStatus.mode === 'collab' && (
        <div className="collab-peer-list" data-testid="collab-peer-list">
          {collabStatus.peers.map((peer) => (
            <div key={peer.actorId} className="collab-peer-row">
              <span
                className="collab-peer-dot"
                style={{ background: peer.color }}
                aria-hidden="true"
              />
              <span className="collab-peer-name">
                {peer.name}
                {peer.actorId === selfPeer.actorId ? '（我）' : ''}
              </span>
              <span className="collab-peer-id">{peer.actorId}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )

  return (
    <>
      <Sidebar
        onFocusAgent={() => {
          if (view === 'canvas') {
            setRightCollapsed(false)
            openRightTab('agent')
            window.setTimeout(() => {
              document
                .querySelector<HTMLInputElement | HTMLTextAreaElement>(
                  '.right-workbench [data-agent-input]',
                )
                ?.focus()
            }, 0)
            return
          }
          setView('feed')
          window.setTimeout(() => {
            document
              .querySelector<HTMLInputElement | HTMLTextAreaElement>('[data-agent-input]')
              ?.focus()
          }, 0)
        }}
        onNewCanvas={handleNewCanvas}
        onClearAllCanvas={onOpenClearAllConfirm}
        onShowCanvas={backToCanvas}
        onShowHistory={() => {
          // 「执行历史」的唯一落点是右侧「操作日志」标签页:回到画布同屏视图、展开面板并切到该标签,
          // 操作日志列表随即可见,无需再滚动或切换标签
          if (zenMode) onToggleZenMode(false)
          backToCanvas()
          setRightCollapsed(false)
          openRightTab('audit')
        }}
        onOpenCommandPalette={() => setCommandOpen(true)}
        activeView={view}
        rightTab={rightTab}
        rightCollapsed={rightCollapsed}
        navSurface={navSurface}
        workspaceStarted={true}
        canvases={workspaceVisibleSessions.map((session) => ({
          id: session.id,
          title: session.title,
          active: session.id === activeId,
          elementCount: Object.keys(session.document.elements).length,
          updatedAt: session.updatedAt,
        }))}
        onSwitchCanvas={switchCanvas}
        onRenameCanvas={renameCanvas}
        onDuplicateCanvas={duplicateCanvas}
        onDeleteCanvas={setDeleteCanvasId}
        onOpenSettings={() => setSettingsOpen(true)}
        settingsOpen={settingsOpen}
        userName={workbenchPrefs.userName}
        collabSummary={collabStatus.mode === 'collab' ? collabButtonLabel : '本地编辑'}
        collapsed={sidebarCollapsed}
        onToggleCollapse={onToggleSidebarCollapse}
      />

      {confirmNewCanvasOpen && (
        <ConfirmDialog
          titleId="confirm-new-canvas-title"
          title="新建画布？"
          testId="confirm-dialog-new-canvas"
          confirmLabel="新建画布"
          confirmTestId="confirm-dialog-new-canvas-confirm"
          cancelTestId="confirm-dialog-new-canvas-cancel"
          onConfirm={doNewCanvas}
          onCancel={() => setConfirmNewCanvasOpen(false)}
          // 经命令面板打开时面板随即关闭,取消后把焦点还给命令面板的入口按钮
          returnFocusTo={() => commandPaletteBtnRef.current}
        >
          {/* 新建画布不会删除任何内容(issue #152):说明只写真正会发生的事 */}
          <p data-testid="confirm-dialog-new-canvas-summary">{NEW_CANVAS_CONFIRM_SUMMARY}</p>
          <p data-testid="confirm-dialog-new-canvas-destination">
            {NEW_CANVAS_CONFIRM_DESTINATION}
          </p>
        </ConfirmDialog>
      )}

      {confirmCloseCanvasOpen && (
        <ConfirmDialog
          titleId="confirm-close-canvas-title"
          title="关闭当前画布？"
          testId="confirm-dialog-close-canvas"
          confirmLabel="关闭画布"
          confirmTestId="confirm-dialog-close-canvas-confirm"
          cancelTestId="confirm-dialog-close-canvas-cancel"
          onConfirm={() => doCloseCanvas()}
          onCancel={() => setConfirmCloseCanvasOpen(false)}
          // 菜单项随菜单一起卸载,取消后把焦点还给菜单入口「更多画布操作」按钮
          returnFocusTo={() => canvasMoreBtnRef.current}
        >
          <p>
            「{activeSession?.title ?? '未命名画布'}」的画布和对话记录会删除，这个操作不能撤销。
          </p>
          {/* 关闭后的去向与 doCloseCanvas 的实际行为一致(issue #152):有其它画布时点名将切到哪一张 */}
          <p data-testid="confirm-dialog-close-canvas-destination">
            {describeCloseCanvasDestination(recentSessions, activeSession?.id ?? '')}
          </p>
        </ConfirmDialog>
      )}

      {/* 左侧列表菜单「删除」的确认弹窗(issue #154):与「关闭画布」同一个公共确认弹窗 */}
      {deleteCanvasTarget !== undefined && (
        <ConfirmDialog
          titleId="confirm-delete-canvas-title"
          title="删除画布？"
          testId="confirm-dialog-delete-canvas"
          confirmLabel="删除画布"
          confirmTestId="confirm-dialog-delete-canvas-confirm"
          cancelTestId="confirm-dialog-delete-canvas-cancel"
          onConfirm={() => doDeleteCanvas(deleteCanvasTarget.id)}
          onCancel={() => setDeleteCanvasId(null)}
          // 菜单项随菜单一起卸载,关闭后把焦点还给这张画布自己的「更多」按钮
          returnFocusTo={() =>
            document.querySelector<HTMLElement>(
              `.recent-item[data-canvas-id="${deleteCanvasTarget.id}"] [data-testid="recent-canvas-menu-button"]`,
            )
          }
        >
          <p>「{deleteCanvasTarget.title}」的画布和对话记录会删除，这个操作不能撤销。</p>
          {/* 去向与 doCloseCanvas 的实际行为一致:删的不是当前画布时停留不动,删的是当前画布时点名将切到哪一张 */}
          <p data-testid="confirm-dialog-delete-canvas-destination">
            {describeDeleteCanvasDestination(recentSessions, deleteCanvasTarget.id, activeId)}
          </p>
        </ConfirmDialog>
      )}

      {activePendingRevert !== null && (
        <ConfirmDialog
          titleId="confirm-revert-episode-title"
          title="确认撤回本轮操作？"
          testId="confirm-revert-episode-dialog"
          confirmLabel="确认撤回"
          confirmTestId="confirm-revert-episode-btn"
          cancelTestId="confirm-revert-episode-cancel"
          onConfirm={handleConfirmRevertEpisode}
          onCancel={() => setPendingRevert(null)}
        >
          <p>
            本次撤回将影响 {activePendingRevert.affectedCount} 个元素（恢复已删除{' '}
            {activePendingRevert.createCount} 个、还原修改 {activePendingRevert.updateCount}{' '}
            个、移除新建 {activePendingRevert.deleteCount} 个）
            {activePendingRevert.deleteCount > 0 ? '，其中包含元素移除操作' : ''}。
          </p>
          {activePendingRevert.message !== undefined && (
            <p className="confirm-revert-note">{activePendingRevert.message}</p>
          )}
        </ConfirmDialog>
      )}

      {shortcutsHelpOpen && (
        <ShortcutsHelp
          titleId="shortcuts-help-title"
          onClose={() => setShortcutsHelpOpen(false)}
          // 经命令面板或按 ? 打开时原焦点元素已卸载:关闭后把焦点还给顶栏的帮助入口按钮
          returnFocusTo={() => shortcutsHelpBtnRef.current}
        />
      )}

      {workbenchToast !== null && (
        <div className="workbench-toast" role="status" data-testid="workbench-toast">
          <span>{workbenchToast}</span>
          <button
            type="button"
            className="workbench-toast-close"
            aria-label="关闭提示"
            onClick={() => setWorkbenchToast(null)}
          >
            ×
          </button>
        </div>
      )}

      <CommandPalette
        open={commandOpen}
        onClose={() => setCommandOpen(false)}
        elements={elements}
        elementLabels={elementLabels}
        commands={commandPaletteCommands}
        onFocusElement={(id) => {
          backToCanvas()
          focusElements([id])
        }}
      />

      <section className="workspace">
        <header className="topbar">
          <div className="doc-meta">
            <div className="doc-title-row">
              {editingTitle ? (
                <input
                  type="text"
                  className="doc-title-input"
                  aria-label="重命名画布"
                  autoFocus
                  value={titleDraft}
                  onChange={(event) => setTitleDraft(event.target.value)}
                  onBlur={() => commitRenameTitle(false)}
                  onKeyDown={(event) => {
                    // 输入法组词过程中的回车是在选词,不是提交
                    if (event.nativeEvent.isComposing) return
                    if (event.key === 'Enter') commitRenameTitle(true)
                    if (event.key === 'Escape') setEditingTitle(false)
                  }}
                />
              ) : (
                <div className="doc-title-edit">
                  <h1
                    data-testid="canvas-title"
                    aria-describedby="canvas-title-edit-hint"
                    onClick={() => {
                      setTitleDraft(activeSession?.title ?? '未命名画布')
                      setEditingTitle(true)
                    }}
                  >
                    {activeSession?.title ?? '未命名画布'}
                    {/* 标题旁常驻的编辑图标:一眼看得出这里可以改名(issue #154) */}
                    <EditIcon size={13} className="doc-title-edit-icon" />
                  </h1>
                  <span
                    className="doc-title-edit-hint"
                    role="tooltip"
                    id="canvas-title-edit-hint"
                    data-testid="canvas-title-edit-hint"
                  >
                    点击重命名画布
                  </span>
                </div>
              )}
              {/* 真实的保存状态(issue #159): 存不进去时说明原因, 并给出「重试」「导出备份」两个入口 */}
              <span
                className={`autosave${saveStatus.kind === 'saved' ? '' : ` is-${saveStatus.kind}`}`}
                data-testid="save-status"
                data-save-state={saveStatus.kind}
              >
                <span className="autosave-dot" />
                <span
                  className="autosave-state"
                  aria-live="polite"
                  title={saveStatusTitle(saveStatus)}
                >
                  {saveStatusText(saveStatus)}
                </span>
                {elementCount > 0 && (
                  <>
                    <span className="autosave-sep" aria-hidden="true">
                      ·
                    </span>
                    <span className="autosave-count">{elementCount} 个元素</span>
                  </>
                )}
                {canRetrySave(saveStatus) && (
                  <button
                    type="button"
                    className="autosave-action"
                    data-testid="save-retry-btn"
                    onClick={() => onRetrySave()}
                  >
                    重试
                  </button>
                )}
                {canExportBackup(saveStatus) && (
                  <button
                    type="button"
                    className="autosave-action"
                    data-testid="save-export-backup-btn"
                    onClick={handleExportBackup}
                  >
                    导出备份
                  </button>
                )}
              </span>
            </div>
          </div>

          <div className="topbar-actions">
            {modeWarning !== undefined && (
              <span role="alert" data-testid="mode-warning" className="restore-warning">
                {modeWarning}
              </span>
            )}
            {restoreWarning && (
              <span role="alert" data-testid="restore-warning" className="restore-warning">
                本地数据已损坏, 已恢复为空画布
              </span>
            )}
            {sessionsWarning && (
              <span
                role="alert"
                data-testid="sessions-warning"
                className="restore-warning"
                title={sessionsWarning}
              >
                {sessionsWarning}
              </span>
            )}
            {view === 'feed' && (
              <button type="button" className="topbar-text-btn view-toggle" onClick={backToCanvas}>
                <GridIcon size={16} />
                打开画布
              </button>
            )}

            <div className="icon-group">
              <button
                type="button"
                className="icon-btn"
                disabled={!canUndo}
                title={withShortcutHint('撤销', ['mod', 'z'])}
                aria-label="撤销"
                onClick={undo}
              >
                <UndoIcon size={17} />
              </button>
              <button
                type="button"
                className="icon-btn"
                disabled={!canRedo}
                title={withShortcutHint('重做', ['mod', 'shift', 'z'])}
                aria-label="重做"
                onClick={redo}
              >
                <RedoIcon size={17} />
              </button>
            </div>

            {/* 画布结构健康体检。窄窗口下按钮收进「更多画布操作」, 浮层改挂到「更多」按钮下方(issue #153) */}
            {narrowViewport ? null : (
              <div className="topbar-popover-wrap">
                <button
                  type="button"
                  className={`topbar-text-btn${healthOpen ? ' active' : ''}`}
                  data-testid="health-check-btn"
                  title="检查画布排版与连线"
                  onClick={() => {
                    setExportMenuOpen(false)
                    setCollabMenuOpen(false)
                    setThemePickerOpen(false)
                    setCanvasMoreOpen(false)
                    setHealthOpen((prev) => !prev)
                  }}
                >
                  <CheckCircleIcon size={15} />
                  检查
                  {healthReport.issues.length > 0 && (
                    <span className="health-badge">{healthReport.issues.length}</span>
                  )}
                </button>
                {healthPopover}
              </div>
            )}

            {/* 导出菜单 (SVG / PNG / JSON)。窄窗口下同体检: 按钮收进「更多画布操作」, 浮层挂在「更多」按钮下方 */}
            {narrowViewport ? null : (
              <div className="topbar-popover-wrap">
                <button
                  type="button"
                  className={`topbar-text-btn${exportMenuOpen ? ' active' : ''}`}
                  data-testid="export-menu-btn"
                  onClick={() => {
                    if (view !== 'canvas') backToCanvas()
                    setCollabMenuOpen(false)
                    setHealthOpen(false)
                    setThemePickerOpen(false)
                    setCanvasMoreOpen(false)
                    // 每次打开导出菜单都回到默认视图：「开发者」分组保持收起
                    setExportDeveloperOpen(false)
                    setExportMenuOpen((prev) => !prev)
                  }}
                >
                  <DownloadIcon size={16} />
                  导出
                </button>
                {exportPopover}
              </div>
            )}

            {/* 协同与房间分享菜单。窄窗口下按钮同样收进「更多画布操作」, 命令面板也有一条固定入口(issue #153) */}
            {narrowViewport ? null : (
              <div className="topbar-popover-wrap">
                <button
                  type="button"
                  className={`topbar-text-btn collab-btn state-${collabStatus.state}${collabMenuOpen ? ' active' : ''}`}
                  data-testid="collab-menu-btn"
                  onClick={() => {
                    setExportMenuOpen(false)
                    setHealthOpen(false)
                    setThemePickerOpen(false)
                    setCanvasMoreOpen(false)
                    setCollabMenuOpen((prev) => !prev)
                  }}
                >
                  <span className={`collab-dot state-${collabStatus.state}`} aria-hidden="true" />
                  <ShareIcon size={15} />
                  {collabButtonLabel}
                </button>
                {collabPopover}
              </div>
            )}

            <button
              type="button"
              className="icon-btn topbar-theme-btn"
              data-testid="theme-toggle-btn"
              title={effectiveTheme === 'dark' ? '切换浅色主题' : '切换深色主题'}
              aria-label="切换外观主题"
              onClick={() =>
                updateWorkbenchPrefs({
                  theme: effectiveTheme === 'dark' ? 'light' : 'dark',
                })
              }
            >
              {effectiveTheme === 'dark' ? <SunIcon size={16} /> : <MoonIcon size={16} />}
            </button>

            <div className="topbar-popover-wrap">
              <button
                type="button"
                className={`icon-btn${themePickerOpen ? ' active' : ''}`}
                data-testid="theme-preset-btn"
                title={`切换工作台主题 · 当前：${activePreset.name}`}
                aria-label="切换主题预设"
                aria-haspopup="dialog"
                aria-expanded={themePickerOpen}
                onClick={() => {
                  setHealthOpen(false)
                  setExportMenuOpen(false)
                  setCollabMenuOpen(false)
                  setCanvasMoreOpen(false)
                  setThemePickerOpen((prev) => !prev)
                }}
              >
                <PaletteIcon size={16} />
              </button>
              {themePickerOpen && (
                <ThemePickerPopover
                  themeMode={workbenchPrefs.theme}
                  onThemeModeChange={(theme) => updateWorkbenchPrefs({ theme })}
                  activePresetId={activePreset.id}
                  onSelectPreset={(id) => {
                    onSelectPreset(id)
                    setThemePickerOpen(false)
                  }}
                />
              )}
            </div>

            {/* 专注无界模式。窄窗口下按钮收进「更多画布操作」(issue #153) */}
            {view === 'canvas' && !narrowViewport && (
              <button
                type="button"
                className={`topbar-text-btn${zenMode ? ' active' : ''}`}
                data-testid="zen-mode-toggle-btn"
                title={withShortcutHint('专注无界模式', ['mod', 'shift', 'f'])}
                aria-label="切换专注无界模式"
                aria-pressed={zenMode}
                onClick={() => onToggleZenMode()}
              >
                <MaximizeIcon size={15} />
                <span className="topbar-zen-label">专注</span>
              </button>
            )}

            <button
              ref={commandPaletteBtnRef}
              type="button"
              className="icon-btn"
              data-testid="command-palette-btn"
              title={withShortcutHint('全局命令面板', ['mod', 'k'])}
              aria-label="全局命令面板"
              onClick={() => setCommandOpen(true)}
            >
              <SearchIcon size={16} />
            </button>

            {view === 'canvas' && (
              <button
                type="button"
                className={`icon-btn${!rightCollapsed ? ' active' : ''}`}
                data-testid="toggle-right-workbench-btn"
                title={rightCollapsed ? '展开右侧协作面板' : '收起右侧协作面板'}
                aria-label={rightCollapsed ? '展开右侧协作面板' : '收起右侧协作面板'}
                aria-pressed={!rightCollapsed}
                onClick={() => {
                  // 展开右侧面板即进入该面板所在的面,主导航高亮随之切到该标签对应的导航项
                  if (rightCollapsed) setNavSurface('panel')
                  setRightCollapsed(!rightCollapsed)
                }}
              >
                <PanelRightIcon size={16} />
              </button>
            )}

            <div className="topbar-popover-wrap">
              <button
                ref={canvasMoreBtnRef}
                type="button"
                className={`icon-btn${canvasMoreOpen || detachedPopoverOpen ? ' active' : ''}`}
                data-testid="canvas-more-btn"
                title="更多画布操作"
                aria-label="更多画布操作"
                aria-haspopup="menu"
                aria-expanded={canvasMoreOpen}
                onClick={() => {
                  setHealthOpen(false)
                  setExportMenuOpen(false)
                  setCollabMenuOpen(false)
                  setThemePickerOpen(false)
                  setCanvasMoreOpen((prev) => !prev)
                }}
              >
                <MoreHorizontalIcon size={16} />
              </button>
              {canvasMoreOpen && (
                <div
                  className={`topbar-popover canvas-more-popover${narrowViewport ? ' has-collapsed-actions' : ''}`}
                  role="menu"
                  aria-label="更多画布操作"
                  data-testid="canvas-more-popover"
                >
                  {/* 窄窗口下顶栏放不下的四个动作(issue #153): 与顶栏按钮打开同一个浮层, 专注直接进入专注模式 */}
                  {narrowViewport && (
                    <>
                      <button
                        type="button"
                        role="menuitem"
                        className="canvas-more-action-item"
                        data-testid="canvas-more-health-item"
                        onClick={() => openDetachedPopover(() => setHealthOpen(true))}
                      >
                        <strong>检查</strong>
                        <span className="canvas-more-action-hint">
                          {healthReport.issues.length > 0
                            ? `${healthReport.issues.length} 项建议`
                            : '排版与连线'}
                        </span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="canvas-more-action-item"
                        data-testid="canvas-more-export-item"
                        onClick={() =>
                          openDetachedPopover(() => {
                            if (view !== 'canvas') backToCanvas()
                            // 与顶栏导出按钮一致：每次打开都回到默认视图，「开发者」分组保持收起
                            setExportDeveloperOpen(false)
                            setExportMenuOpen(true)
                          })
                        }
                      >
                        <strong>导出</strong>
                        <span className="canvas-more-action-hint">SVG / PNG / JSON</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="canvas-more-action-item"
                        data-testid="canvas-more-collab-item"
                        onClick={() => openDetachedPopover(() => setCollabMenuOpen(true))}
                      >
                        <strong>协作</strong>
                        <span className="canvas-more-action-hint">{collabMenuHint}</span>
                      </button>
                      {view === 'canvas' && (
                        <button
                          type="button"
                          role="menuitem"
                          className="canvas-more-action-item"
                          data-testid="canvas-more-zen-item"
                          onClick={() => {
                            setCanvasMoreOpen(false)
                            setView('canvas')
                            onToggleZenMode()
                          }}
                        >
                          <strong>专注</strong>
                          <span className="canvas-more-action-hint">
                            {formatShortcut(['mod', 'shift', 'f'])}
                          </span>
                        </button>
                      )}
                      <div className="canvas-more-divider" role="separator" />
                    </>
                  )}
                  {view === 'canvas' && (
                    <button
                      type="button"
                      role="menuitem"
                      className="popover-action-item"
                      data-testid="open-feed-view-menu-item"
                      onClick={() => {
                        setCanvasMoreOpen(false)
                        setView('feed')
                      }}
                    >
                      <strong>{AI_COLLAB_LABEL}</strong>
                      <span>切至全屏对话视图，完整查看对话内容与工具执行过程</span>
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    className="popover-action-item is-danger"
                    data-testid="close-canvas-menu-item"
                    onClick={() => {
                      setCanvasMoreOpen(false)
                      setConfirmCloseCanvasOpen(true)
                    }}
                  >
                    <strong>关闭画布</strong>
                    <span data-testid="close-canvas-menu-item-description">
                      {describeCloseCanvasMenuAction(recentSessions, activeSession?.id ?? '')}
                    </span>
                  </button>
                </div>
              )}
              {/* 窄窗口下被收起的顶栏动作的浮层(issue #153): 挂在「更多」按钮下方 */}
              {narrowViewport && healthPopover}
              {narrowViewport && exportPopover}
              {narrowViewport && collabPopover}
            </div>

            {/* 快捷键帮助入口(issue #157) */}
            <button
              ref={shortcutsHelpBtnRef}
              type="button"
              className="icon-btn"
              data-testid="shortcuts-help-btn"
              title={withShortcutHint('查看键盘快捷键', ['?'])}
              aria-label="查看键盘快捷键"
              aria-haspopup="dialog"
              onClick={openShortcutsHelp}
            >
              <HelpIcon size={16} />
            </button>

            {collabStatus.mode === 'collab' && collabStatus.peers.length > 0 && (
              <div
                className="peer-avatar-stack"
                title={`在线协作者 (${collabStatus.peers.length})`}
              >
                {collabStatus.peers.slice(0, 3).map((peer) => (
                  <div
                    key={peer.actorId}
                    className="avatar peer-avatar"
                    style={{ background: peer.color, borderColor: 'rgba(255,255,255,0.25)' }}
                    // 悬停只显示协作者的名字: actorId 是内部会话标识, 不该出现在界面上(issue #150 的收尾)
                    title={peer.name}
                  >
                    {peer.name.slice(-1)}
                  </div>
                ))}
              </div>
            )}
          </div>
        </header>

        {/* 宽屏专注对话流视图 (feed) */}
        <div
          className={`feed-shell${view === 'feed' ? '' : ' view-hidden'}`}
          hidden={view !== 'feed'}
        >
          <div className="feed-main">
            <header className="feed-heading">
              <div>
                {/* 页面标题与左侧导航、右侧标签、顶栏入口菜单共用同一名称(issue #155) */}
                <h2>{AI_COLLAB_LABEL}</h2>
                <p>
                  全屏对话视图 · {activeSession?.title ?? '未命名画布'} · {runtimeLabel}
                </p>
              </div>
              <span>{elements.length} 个元素</span>
              <button
                type="button"
                className="feed-back-btn"
                data-testid="feed-back-to-canvas"
                title="回到画布工作区"
                onClick={backToCanvas}
              >
                <GridIcon size={15} />
                回到画布
              </button>
            </header>
            <AgentPanel
              composerShortcutHint={describeComposerShortcuts()}
              canvasId={activeSession?.id}
              imageMode={imageMode}
              deps={panelDepsWithFocus}
              controller={harness}
              initialPrompt={initialPrompt}
              initialImages={initialImages}
              variant="feed"
              onPromptConsumed={() => {
                setInitialPrompt(undefined)
                setInitialImages([])
              }}
              externalPrompt={canvasPrompts[0] ?? null}
              onExternalPromptConsumed={() => setCanvasPrompts(consumeFirstCanvasPrompt)}
              modeLabel={describeMode(runtimeLabel, runtimeModel)}
              modeOptions={modeOptions}
              activeMode={agentMode}
              onModeChange={onModeChange}
              showModeSelect={view === 'feed'}
              thinkingEffort={workbenchPrefs.thinkingEffort}
              onThinkingEffortChange={(thinkingEffort) => updateWorkbenchPrefs({ thinkingEffort })}
              activeModelName={runtimeModel}
              defaultModelName={defaultModelName}
              providerLabel={providerLabel}
              configuredModels={configuredModels}
              modelGroups={modelGroups}
              onSelectProviderModel={onSelectProviderModel}
              customModel={workbenchPrefs.customModel}
              onCustomModelChange={(customModel) => updateWorkbenchPrefs({ customModel })}
              previewMode={workbenchPrefs.dryRunPreview}
              onPreviewModeChange={(dryRunPreview) => updateWorkbenchPrefs({ dryRunPreview })}
              selectedCount={snapshot.selectedIds.length}
              canvasElements={mentionableElements}
              onMentionedIdsChange={onMentionedIdsChange}
              onImportCanvasFile={onImportCanvasFile}
              onOpenProviderSettings={onOpenProviderSettings}
              elementLabels={elementLabels}
              revertedEpisodes={revertedEpisodes}
              onRevertEpisode={handleRequestRevertEpisode}
              canvasSlot={
                view === 'feed' ? (
                  <div className="result-card">
                    <header className="result-header">
                      <div>
                        <span className="result-kicker">Canvas result</span>
                        <strong>{elementCount} 个元素</strong>
                      </div>
                      <button type="button" className="result-open" onClick={backToCanvas}>
                        打开画布
                        <span aria-hidden="true">→</span>
                      </button>
                    </header>
                    <div className="result-canvas">
                      <div className="result-canvas-view">
                        <CanvasView
                          store={store}
                          width={CANVAS_WIDTH}
                          height={CANVAS_HEIGHT}
                          canvasTheme={activePreset.canvas}
                        />
                      </div>
                    </div>
                    <footer className="result-footer">
                      <span>
                        <span className="result-dot" />
                        {runtimeLabel}
                      </span>
                      <span>
                        {elements.filter((element) => element.type === 'connector').length} 条连线
                      </span>
                    </footer>
                  </div>
                ) : undefined
              }
            />
          </div>
        </div>

        {view === 'canvas' && (
          <div className="workspace-body">
            <div
              className={`canvas-stage${spacePressed || activeCreateTool === 'pan' ? ' is-pan-ready' : ''}${isPanning ? ' is-panning' : ''}`}
              ref={stageRef}
              // 在画布舞台内(画布节点、行内编辑器、浮动工具条、小地图)按下指针或获得焦点 = 在画布上操作;
              // 捕获阶段同时记录「按住指针」(Agent 生成期间的视图跟随延迟到松开)
              onFocusCapture={() => markNavSurface('canvas')}
              onContextMenu={handleStageContextMenu}
              onPointerDown={handleStagePointerDown}
              onPointerDownCapture={() => {
                markNavSurface('canvas')
                markStagePointerActive(true)
              }}
              onPointerMove={handleStagePointerMove}
              onPointerUp={handleStagePointerUp}
              onPointerCancel={handleStagePointerUp}
            >
              <div className="canvas-reveal">
                <div
                  ref={frameRef}
                  className={`canvas-frame${smoothViewport ? ' is-smooth-zoom' : ''}`}
                  style={{
                    width: CANVAS_WIDTH,
                    height: CANVAS_HEIGHT,
                    transform: `translate3d(${panOffset.x}px, ${panOffset.y}px, 0) scale(${effectiveScale})`,
                  }}
                >
                  <CanvasView
                    store={store}
                    width={CANVAS_WIDTH}
                    height={CANVAS_HEIGHT}
                    canvasTheme={activePreset.canvas}
                    svgRefCallback={(node) => {
                      canvasSvgRef.current = node
                    }}
                    interactionDisabled={spacePressed || isPanning || activeCreateTool === 'pan'}
                    activeCreateTool={activeCreateTool}
                    onCreateAtPoint={handleCreateAtPoint}
                    plannedPreview={harness.pendingApproval?.plan ?? null}
                    showAttribution={attributionEnabled}
                    attributions={attributionSummary.byElementId}
                    attributionFilter={attributionFilter}
                    onCanvasDoubleClick={(point) => {
                      setEditorTargetId(null)
                      setEditorInitialText('')
                      setEditorSize(undefined)
                      setEditorAlign('left')
                      setEditorFontSize(14)
                      setEditorAllowEmpty(false)
                      // 贴近画板边缘时夹取到画板内, 行内编辑器与最终文本框位置一致
                      setEditorPoint(clampSpawnOrigin(point, DEFAULT_TEXT_SIZE, CANVAS_SIZE))
                    }}
                    onSelectionChange={(ids) => {
                      store.setSelection(ids)
                      store.setHighlight([])
                      store.setFocus(null)
                    }}
                    onElementSelect={(id) => {
                      store.setSelection(id === null ? [] : [id])
                      store.setHighlight([])
                      store.setFocus(null)
                    }}
                    onElementMove={(id, position) => commitUpdate(id, { position })}
                    onElementsMove={commitBatchMoves}
                    onElementResize={(id, geometry) =>
                      commitUpdate(id, {
                        position: geometry.position,
                        size: geometry.size,
                      })
                    }
                    onConnect={({ fromId, toId, fromAnchor, toAnchor }) => {
                      const docElements = store.getDocument().elements
                      const from = docElements[fromId]
                      const to = docElements[toId]
                      if (from === undefined || to === undefined) return
                      if (fromId === toId) return
                      if (
                        from.type === 'connector' ||
                        from.type === 'scene' ||
                        to.type === 'connector' ||
                        to.type === 'scene'
                      ) {
                        return
                      }
                      const duplicate = Object.values(docElements).some(
                        (element) =>
                          element.type === 'connector' &&
                          element.fromId === fromId &&
                          element.toId === toId,
                      )
                      if (duplicate) return
                      commitCreate([buildConnectorElement(from, to, fromAnchor, toAnchor)])
                    }}
                    onElementDoubleClick={openElementEditor}
                    onDeleteSelected={handleDeleteSelected}
                  >
                    {editorPoint && (
                      <InlineTextEditor
                        key={`${editorTargetId ?? 'new'}-${editorPoint.x}-${editorPoint.y}`}
                        point={editorPoint}
                        initialValue={editorInitialText}
                        align={editorAlign}
                        fontSize={editorFontSize}
                        allowEmpty={editorAllowEmpty}
                        canvasTheme={activePreset.canvas}
                        {...(editorSize === undefined
                          ? {}
                          : { width: editorSize.width, height: editorSize.height })}
                        onCommit={handleEditorCommit}
                        onCancel={resetEditorState}
                      />
                    )}
                  </CanvasView>
                  {elementCount === 0 && (
                    <div className="canvas-empty">
                      <span className="canvas-empty-kicker">空白画布</span>
                      <strong>从一个想法开始</strong>
                      <p>选一个模板快速开始，或直接在右侧向 AI 描述你想画的内容。</p>
                      <div className="template-grid">
                        {TEMPLATES.map((template) => (
                          <button
                            key={template.id}
                            type="button"
                            className="template-card"
                            data-testid={`template-${template.id}`}
                            onClick={() => handleUseTemplate(template.id)}
                          >
                            <span className="template-preview">
                              <TemplatePreview template={template.id} />
                            </span>
                            <strong>{template.title}</strong>
                            <span>{template.description}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* 左上角可交互视口缩放与归因工具条。
                  第一行是缩放 / 适应 / 归因; 缩放低于可读下限时, 第二行出现「恢复可读缩放」(issue #153):
                  独占一行、不加宽缩放条——窄舞台下加宽会压到右上角的归因图例 */}
              <div className="zoom-pill viewport-bar" data-testid="viewport-bar">
                <div className="viewport-bar-row">
                  <button
                    type="button"
                    className="viewport-btn"
                    data-testid="zoom-out-btn"
                    aria-label="缩小画布"
                    title={withShortcutHint('缩小', ['mod', 'wheel'])}
                    onClick={() => adjustZoom(-0.1)}
                  >
                    −
                  </button>
                  <button
                    type="button"
                    className="viewport-btn viewport-scale-readout"
                    data-testid="zoom-reset-btn"
                    aria-label="重置为 100%"
                    title="点击重置为 100% 原始比例"
                    onClick={handleResetHundred}
                  >
                    {Math.round(effectiveScale * 100)}%
                  </button>
                  <button
                    type="button"
                    className="viewport-btn"
                    data-testid="zoom-in-btn"
                    aria-label="放大画布"
                    title={withShortcutHint('放大', ['mod', 'wheel'])}
                    onClick={() => adjustZoom(0.1)}
                  >
                    +
                  </button>
                  <span className="viewport-divider" aria-hidden="true" />
                  <button
                    type="button"
                    className={`viewport-btn viewport-text-btn${fitContentBox !== null || (manualScale === null && panOffset.x === 0 && panOffset.y === 0) ? ' active' : ''}`}
                    data-testid="zoom-fit-btn"
                    title="缩放至完整显示画布与全部元素并居中"
                    onClick={handleFitViewport}
                  >
                    适应
                  </button>
                  {elementCount > 0 && (
                    <>
                      <span className="viewport-divider" aria-hidden="true" />
                      <button
                        type="button"
                        className={`viewport-btn viewport-text-btn${attributionEnabled ? ' active' : ''}`}
                        data-testid="attribution-toggle-btn"
                        aria-pressed={attributionEnabled}
                        title="显示或隐藏元素来源标记（我 / AI / 协作者）"
                        onClick={() => {
                          const next = !attributionEnabled
                          setAttributionEnabled(next)
                          saveAttributionEnabled(next)
                          if (!next) setAttributionFilter(null)
                        }}
                      >
                        来源
                      </button>
                    </>
                  )}
                </div>
                {isBelowReadableScale(effectiveScale) && (
                  <button
                    type="button"
                    className="viewport-btn viewport-restore-btn"
                    data-testid="zoom-restore-readable-btn"
                    title={`画布当前缩放低于 ${READABLE_SCALE_PERCENT}%，文字可能看不清；点击恢复到可读的缩放比例`}
                    onClick={handleRestoreReadableZoom}
                  >
                    恢复可读缩放
                  </button>
                )}
              </div>

              {/* 专注无界模式轻量悬浮 HUD */}
              {zenMode && view === 'canvas' && (
                <div className="zen-hud" data-testid="zen-hud">
                  <span className="zen-hud-title">{activeSession?.title ?? '未命名画布'}</span>
                  <span className="zen-hud-count">{elementCount} 元素</span>
                  <button
                    type="button"
                    className="zen-hud-btn"
                    data-testid="zen-open-agent-btn"
                    onClick={() => {
                      onToggleZenMode(false)
                      setRightCollapsed(false)
                      openRightTab('agent')
                    }}
                  >
                    展开 AI
                  </button>
                  <button
                    type="button"
                    className="zen-hud-btn is-primary"
                    data-testid="exit-zen-mode-btn"
                    onClick={() => onToggleZenMode(false)}
                  >
                    <MinimizeIcon size={13} />
                    退出专注
                  </button>
                </div>
              )}

              {/* 选中元素浮动操作条 */}
              {!editorPoint && (
                <SelectionToolbar
                  selectedElements={selectedElements}
                  onUpdateElements={commitBatchUpdates}
                  onDuplicateSelected={() => cloneElementsBatch(snapshot.selectedIds)}
                  onDeleteSelected={() => handleDeleteSelected(snapshot.selectedIds)}
                  onViewHistory={(id) => {
                    if (zenMode) onToggleZenMode(false)
                    setAuditElementFilter(id)
                    setRightCollapsed(false)
                    openRightTab('audit')
                  }}
                  onAskAi={handleSendInRightAgent}
                  onInlineAskAi={handleInlineAskAi}
                  // 离线演示下就地微调只有固定效果：入口与面板里如实说明
                  inlineAiHint={agentMode === 'mock' ? MOCK_INLINE_AI_HINT : undefined}
                />
              )}

              {/* 右下角画布缩略小地图 */}
              {visibleElements.length > 0 && (
                <Minimap
                  elements={elements}
                  canvasWidth={CANVAS_WIDTH}
                  canvasHeight={CANVAS_HEIGHT}
                  panOffset={panOffset}
                  scale={effectiveScale}
                  onPanToCanvasPoint={(pt) => {
                    leaveContentFit()
                    setPanOffset({
                      x: Math.round((CANVAS_WIDTH / 2 - pt.x) * effectiveScale),
                      y: Math.round((CANVAS_HEIGHT / 2 - pt.y) * effectiveScale),
                    })
                  }}
                />
              )}

              {/* 右上角归因图例与点击聚光筛选条 */}
              {attributionEnabled && visibleElements.length > 0 && (
                <div className="attribution-legend" data-testid="attribution-legend">
                  {(['user', 'agent', 'remote'] as const).map((kind) => {
                    const count = attributionSummary.counts[kind]
                    if (kind === 'remote' && count === 0 && collabStatus.mode === 'standalone') {
                      return null
                    }
                    const palette = ATTRIBUTION_PALETTE[kind]
                    const isFiltered = attributionFilter === kind
                    return (
                      <button
                        key={kind}
                        type="button"
                        className={`attribution-chip${isFiltered ? ' active' : ''}`}
                        data-testid={`attribution-filter-${kind}`}
                        aria-pressed={isFiltered}
                        title={`点击聚焦筛选「${palette.fullLabel}」创建或修改的元素`}
                        onClick={() =>
                          setAttributionFilter((prev) => (prev === kind ? null : kind))
                        }
                      >
                        <span
                          className="attribution-chip-dot"
                          style={{ background: palette.accent }}
                          aria-hidden="true"
                        />
                        <span>{palette.shortLabel}</span>
                        <strong>{count}</strong>
                      </button>
                    )
                  })}
                </div>
              )}

              {/* 首次进入工作台的一次性提示(issue #157):指向顶栏「?」快捷键帮助入口 */}
              {shortcutsHintVisible && view === 'canvas' && (
                <div
                  className="shortcuts-hint-toast"
                  role="status"
                  data-testid="shortcuts-hint-toast"
                  onPointerDown={(event) => event.stopPropagation()}
                >
                  <span>
                    按 <kbd className="shortcut-key">{formatShortcut(['?'])}</kbd>
                    或点击右上角「?」查看全部快捷键
                  </span>
                  <button
                    type="button"
                    className="shortcuts-hint-open"
                    data-testid="shortcuts-hint-open"
                    onClick={openShortcutsHelp}
                  >
                    查看快捷键
                  </button>
                  <button
                    type="button"
                    className="shortcuts-hint-close"
                    aria-label="关闭快捷键提示"
                    data-testid="shortcuts-hint-close"
                    onClick={dismissShortcutsHint}
                  >
                    ×
                  </button>
                </div>
              )}

              <div className="stage-bottom-stack">
                <FloatingToolbar
                  activeTool={activeCreateTool}
                  onToolChange={setActiveCreateTool}
                  onCreateText={handleCreateText}
                  onCreateShape={handleCreateShape}
                />
              </div>

              {contextMenu !== null && (
                <div
                  className="canvas-context-menu"
                  role="menu"
                  aria-label="画布快捷菜单"
                  data-testid="canvas-context-menu"
                  style={{ left: contextMenu.x, top: contextMenu.y }}
                >
                  {contextMenu.targetElementId !== null ? (
                    <>
                      {(() => {
                        const targetEl = store.getDocument().elements[contextMenu.targetElementId]
                        const canEditText =
                          targetEl !== undefined &&
                          (targetEl.type === 'text' ||
                            targetEl.type === 'shape' ||
                            targetEl.type === 'connector')
                        return canEditText ? (
                          <button
                            type="button"
                            role="menuitem"
                            className="canvas-context-item"
                            onClick={() => {
                              const id = contextMenu.targetElementId
                              setContextMenu(null)
                              if (id !== null) openElementEditor(id)
                            }}
                          >
                            编辑文字
                          </button>
                        ) : null
                      })()}
                      <button
                        type="button"
                        role="menuitem"
                        className="canvas-context-item"
                        onClick={() => {
                          const ids =
                            snapshot.selectedIds.length > 0
                              ? snapshot.selectedIds
                              : [contextMenu.targetElementId!]
                          setContextMenu(null)
                          cloneElementsBatch(ids)
                        }}
                      >
                        <span>复制一份</span>
                        <kbd>{formatShortcut(['mod', 'd'])}</kbd>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="canvas-context-item"
                        onClick={() => {
                          setContextMenu(null)
                          handleSendInRightAgent('请优化当前选中元素的排版、配色与文字表达。')
                        }}
                      >
                        交由 AI 优化
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="canvas-context-item"
                        onClick={() => {
                          const id = contextMenu.targetElementId
                          setContextMenu(null)
                          if (zenMode) onToggleZenMode(false)
                          setAuditElementFilter(id)
                          setRightCollapsed(false)
                          openRightTab('audit')
                        }}
                      >
                        查看轨迹
                      </button>
                      <div className="canvas-context-divider" role="separator" />
                      <button
                        type="button"
                        role="menuitem"
                        className="canvas-context-item is-danger"
                        onClick={() => {
                          const ids =
                            snapshot.selectedIds.length > 0
                              ? snapshot.selectedIds
                              : [contextMenu.targetElementId!]
                          setContextMenu(null)
                          handleDeleteSelected(ids)
                        }}
                      >
                        <span>删除</span>
                        <kbd>Del</kbd>
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        role="menuitem"
                        className="canvas-context-item"
                        onClick={() => {
                          const pt = contextMenu.canvasPoint
                          setContextMenu(null)
                          setEditorTargetId(null)
                          setEditorInitialText('')
                          setEditorSize(undefined)
                          setEditorAlign('left')
                          setEditorFontSize(14)
                          setEditorAllowEmpty(false)
                          setEditorPoint(clampSpawnOrigin(pt, DEFAULT_TEXT_SIZE, CANVAS_SIZE))
                        }}
                      >
                        在此处添加文本
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="canvas-context-item"
                        onClick={() => {
                          const pt = contextMenu.canvasPoint
                          setContextMenu(null)
                          spawnElementAtPoint(
                            (position) => buildShapeElement(position, 'rectangle'),
                            DEFAULT_SHAPE_SIZE,
                            pt,
                          )
                        }}
                      >
                        在此处添加矩形
                      </button>
                      <div className="canvas-context-divider" role="separator" />
                      <button
                        type="button"
                        role="menuitem"
                        className="canvas-context-item"
                        onClick={() => {
                          setContextMenu(null)
                          handleFitViewport()
                        }}
                      >
                        <span>适应画布</span>
                        <kbd>Shift+1</kbd>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        className="canvas-context-item"
                        onClick={() => {
                          setContextMenu(null)
                          handleResetHundred()
                        }}
                      >
                        <span>重置为 100%</span>
                        <kbd>{formatShortcut(['mod', '0'])}</kbd>
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* 右侧可调宽、可一键收起的三标签智能协作舱 */}
            {!rightCollapsed && (
              <div
                className="right-workbench"
                style={{ width: rightWidth, flexBasis: rightWidth }}
                data-testid="right-workbench"
                // 在右侧面板内(标签栏与标签内容)按下指针或获得焦点 = 在该面板内操作
                onPointerDownCapture={() => markNavSurface('panel')}
                onFocusCapture={() => markNavSurface('panel')}
              >
                <div
                  className="right-resize-handle"
                  role="separator"
                  aria-orientation="vertical"
                  aria-label="调整右侧面板宽度"
                  onPointerDown={beginRightResize}
                />
                <div className="right-workbench-inner">
                  <div className="right-tabs" role="tablist" aria-label="右侧工作台标签">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={rightTab === 'agent'}
                      data-testid="right-tab-agent"
                      className={`right-tab-btn${rightTab === 'agent' ? ' active' : ''}`}
                      onClick={() => openRightTab('agent')}
                    >
                      <SparklesIcon size={13} />
                      <span>{AI_COLLAB_LABEL}</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={rightTab === 'inspector'}
                      data-testid="right-tab-inspector"
                      className={`right-tab-btn${rightTab === 'inspector' ? ' active' : ''}`}
                      onClick={() => openRightTab('inspector')}
                    >
                      <SlidersIcon size={13} />
                      <span>属性</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={rightTab === 'audit'}
                      data-testid="right-tab-audit"
                      className={`right-tab-btn${rightTab === 'audit' ? ' active' : ''}`}
                      onClick={() => openRightTab('audit')}
                    >
                      <ActivityIcon size={13} />
                      <span>轨迹</span>
                      {auditSummary.counts.total > 0 && (
                        <span className="right-tab-count">{auditSummary.counts.total}</span>
                      )}
                    </button>
                    <button
                      type="button"
                      className="right-collapse-inline-btn"
                      aria-label="收起右侧面板"
                      title="收起右侧面板以最大化画布"
                      onClick={() => setRightCollapsed(true)}
                    >
                      <CloseIcon size={13} />
                    </button>
                  </div>

                  <div className="right-tab-body">
                    {rightTab === 'inspector' && (
                      <Inspector
                        modeLabel={runtimeLabel}
                        elements={elements}
                        elementLabels={elementLabels}
                        highlightedIds={snapshot.highlightedIds}
                        selectedIds={snapshot.selectedIds}
                        attributions={
                          attributionEnabled ? attributionSummary.byElementId : undefined
                        }
                        onReflowScene={handleReflowScene}
                        onEditScene={setEditingSceneId}
                        onSelect={(id) => focusElements([id])}
                        onUpdateElements={commitBatchUpdates}
                        onDeleteElements={handleDeleteSelected}
                        onDuplicateElements={cloneElementsBatch}
                        onViewElementAudit={(id) => {
                          setAuditElementFilter(id)
                          openRightTab('audit')
                        }}
                        canvasWidth={CANVAS_WIDTH}
                        canvasHeight={CANVAS_HEIGHT}
                      />
                    )}

                    {rightTab === 'agent' && (
                      <AgentPanel
                        composerShortcutHint={describeComposerShortcuts()}
                        canvasId={activeSession?.id}
                        imageMode={imageMode}
                        deps={panelDepsWithFocus}
                        controller={harness}
                        variant="sidebar"
                        showModeSelect={false}
                        modeLabel={describeMode(runtimeLabel, runtimeModel)}
                        modeOptions={modeOptions}
                        activeMode={agentMode}
                        onModeChange={onModeChange}
                        thinkingEffort={workbenchPrefs.thinkingEffort}
                        onThinkingEffortChange={(thinkingEffort) =>
                          updateWorkbenchPrefs({ thinkingEffort })
                        }
                        activeModelName={runtimeModel}
                        defaultModelName={defaultModelName}
                        providerLabel={providerLabel}
                        configuredModels={configuredModels}
                        modelGroups={modelGroups}
                        onSelectProviderModel={onSelectProviderModel}
                        customModel={workbenchPrefs.customModel}
                        onCustomModelChange={(customModel) => updateWorkbenchPrefs({ customModel })}
                        previewMode={workbenchPrefs.dryRunPreview}
                        onPreviewModeChange={(dryRunPreview) =>
                          updateWorkbenchPrefs({ dryRunPreview })
                        }
                        selectedCount={snapshot.selectedIds.length}
                        canvasElements={mentionableElements}
                        onMentionedIdsChange={onMentionedIdsChange}
                        onHoverHighlight={basePanelDeps.onHighlight}
                        onImportCanvasFile={onImportCanvasFile}
                        onOpenProviderSettings={onOpenProviderSettings}
                        elementLabels={elementLabels}
                        revertedEpisodes={revertedEpisodes}
                        onRevertEpisode={handleRequestRevertEpisode}
                      />
                    )}

                    {rightTab === 'audit' && (
                      <AuditTimeline
                        summary={auditSummary}
                        filterElementId={auditElementFilter}
                        filterElementTitle={
                          auditElementFilter !== null
                            ? elementLabels[auditElementFilter]
                            : undefined
                        }
                        onClearElementFilter={() => setAuditElementFilter(null)}
                        onFocusElements={(ids) => focusElements(ids)}
                        onRevertEpisode={handleRequestRevertEpisode}
                      />
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </section>
      {editingScene !== undefined && (
        <SceneEditor
          scene={editingScene}
          onClose={() => setEditingSceneId(null)}
          onSave={(spec) => handleSaveScene(editingScene.id, spec)}
        />
      )}
    </>
  )
}
