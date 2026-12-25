import { ComposerDraftContext, useComposerDraft } from '../agent/panel/useComposerDraft'
import { countDeletions } from '../agent/panel/deleteApproval'
import { buildProviderModelScopeKey, sanitizeModelList } from './modelConfigPreference'
import type { ModelOptionGroup } from '../agent/panel/ComposerControls'
/**
 * src/app —— 组装层:页面布局、Store、单一 Agent 会话源、人机操作日志、双主题与协同装配。
 */

import {
  memo,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
  type MouseEvent as ReactMouseEvent,
} from 'react'
import { createCanvasStore, deriveAuditTrail, hydrateStoreTransactions } from '../canvas'
import { canvasSurfaceFromBox } from '../canvas/canvasBounds'
import { routeEdge } from '../canvas/layout/spatial'
import type { AuditLogEntry } from '../canvas/auditTrail'
import { describeElements } from '../canvas/elementDisplayName'
import {
  attachPersistenceSaver,
  createAppCanvasStorage,
  restoreCanvasFromStorage,
  saveDocumentWithResult,
} from '../canvas/persistence'
import { repairEmptyScenes } from '../canvas/layout/scene'
import {
  CanvasView,
  type ChangeReceiptGlowState,
  type ElementMoveItem,
} from '../canvas/renderer/CanvasView'
import { lodLabelBox, lodLabelScale, resolveLod } from '../canvas/renderer/lod'
import { sceneChildrenBox } from '../canvas/renderer/sceneFrame'
import { useLayoutElements } from '../canvas/renderer/useLayoutElements'
import { connectorFontReady, connectorLabelFont } from '../canvas/layout/connectorGeometry'
import { connectorLabelBox, resolveConnectorPath } from '../canvas/renderer/connectorPath'
import { useCanvasSnapshot } from '../canvas/renderer/useCanvasSnapshot'
import { InlineTextEditor } from '../canvas/interactions/InlineTextEditor'
import {
  buildConnectorEndpointPatch,
  buildReverseConnectorPatch,
} from '../canvas/interactions/connectorEditing'
import {
  canReceiveFocus,
  getTabbableElements,
  hasOpenModal,
  isTopModalLayer,
  registerModalLayer,
  syncModalLayerInert,
} from '../canvas/interactions/modalGuard'
import {
  type AttributionKind,
  deriveElementAttributions,
  resolveActiveTransactions,
} from '../canvas/attribution'
import {
  affectedIdsForAuditEntry,
  elementIdsForActor,
  type TransientHighlight,
} from '../canvas/attributionHighlight'
import {
  CanvasCollabClient,
  type CollabMode,
  type CollabStatus,
  loadCollabModePreference,
  loadOrCreateSessionPeer,
  saveCollabModePreference,
} from '../canvas/collab'
import {
  copyCanvasPngToClipboard,
  exportCanvasAsJson,
  exportCanvasAsPng,
  exportCanvasAsSvg,
  exportCanvasReproBundle,
  parseCanvasReproBundle,
  serializeCanvasSvg,
  type ExportOutcome,
  type PngExportOptions,
} from '../canvas/export'
import {
  loadExportIncludeBadge,
  loadExportLayout,
  saveExportIncludeBadge,
  saveExportLayout,
  resolveExportOptions,
  type ExportLayoutPreference,
} from './exportPreference'
import { checkStructureInvariants } from '../canvas/invariants'
import {
  AgentPanel,
  CanvasCommandBar,
  useAgentHarness,
  type ActiveContextRefsSnapshot,
  type AgentPanelDeps,
  type CanvasCommandBarHandle,
  type UseAgentHarnessResult,
} from '../agent/panel'
import { deriveContextHaloIds } from '../agent/context/build'
import {
  createAnthropicProvider,
  createOpenAICompatibleProvider,
  type CanvasWriteMode,
  type ThinkingEffort,
} from '../agent/runtime'
import { analyzeCanvasHealth } from '../tools/insights/diagnostics'
import { clearableEmptyShapeIds, resolveOverlaps } from '../tools/insights/quick-fix'
import { DraftElementLedger } from './draftElementLedger'
import { HealthCapsule } from './ui/HealthCapsule'
import { useIdle } from './ui/useIdle'
import { MOCK_INLINE_AI_HINT, describeMode } from './modeLabel'
import {
  SAVE_RECOVERED_NOTICE,
  SaveStatusTracker,
  needsLeaveConfirmation,
  saveBrokenNotice,
  saveShortcutToast,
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
import {
  AGENT_MODE_KEY,
  loadAgentMode,
  resolveAgentMode,
  saveAgentMode,
  type AgentMode,
} from './modePreference'
import {
  buildRuntimeFromServerSettings,
  activateProviderProfile,
  fetchProviderSettings,
  type ProviderSettingsView,
} from './providerSettings'
import {
  deleteRemoteEmptyDraft,
  deleteRemoteSession,
  fetchRemoteSessionsState,
  isSubstantiveCanvasSession,
  reconcileSessionsOnStartup,
  shouldAutoHydrateRemoteSessions,
  syncRemoteSessionsState,
} from './remotePersistence'
import { copyRemoteAgentEvents } from '../agent/session/remote'
import { createAppAssembly as createPanelAssembly } from './assembly'
import {
  createEmbeddingSession,
  createHttpEmbeddingProvider,
  createHybridElementSearcher,
  type CanvasElementSearcher,
} from '../agent/search'
import { useCanvasUndo } from './useCanvasUndo'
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
import type { BoundingBox } from '../shared/geometry'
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
import {
  resolveSafeArea,
  resolveViewportFitArea,
  centerViewportOnBox,
  collectContentBox,
  FIT_OVERLAY_GROUPS,
  FIT_OVERLAYS,
  fitArtboardScale,
  fitViewportToContent,
  isContentVisible,
  resolveWheelPanLimits,
  unionBoxes,
  WHEEL_PAN_FLOOR,
  type ContentFitResult,
  type StageLayout,
  type PanLimits,
  type ViewportFitOverlay,
} from './viewportFit'
import { READABLE_SCALE_FLOOR } from './viewportLayout'
import { loadDrawerOpen, saveDrawerOpen } from './drawerPreference'
import { useNarrowViewport } from './useNarrowViewport'
import {
  CAPSULE_OVERLAP_INPUT,
  CAPSULE_REPAIR_INPUT,
  type MentionedElementRef,
} from '../agent/skills/catalog'
import { Sidebar } from './ui/Sidebar'
import { WorkbenchShell } from './ui/WorkbenchShell'
import { WorkbenchDrawer } from './ui/WorkbenchDrawer'
import {
  ChangeReceipt,
  type ChangeReceiptData,
  type ChangeReceiptReviewItem,
  type DeletedElementBox,
  type StageViewportBox,
} from './ui/ChangeReceipt'
import { MermaidStudioModal, type MermaidImportTarget } from './ui/MermaidStudioModal'
import { buildCanvasElementsFromMermaid, parseMermaidFlowchart } from '../canvas/mermaid'
import { type NavSurface, type RightTab } from './ui/navSemantics'
import { formatShortcut } from './shortcutLabel'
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
import { Button } from '@components/ui/button'
import {
  Dialog,
  DialogBackdrop,
  DialogContent,
  DialogFooter,
  DialogTitle,
} from '@components/ui/dialog'
import { TooltipProvider } from '@components/ui/tooltip'
import { SettingsDrawer } from './ui/SettingsDrawer'
import { ExportPopover } from './ui/ExportPopover'
import { TemplateGalleryModal } from './ui/TemplateGalleryModal'
import { CollabPopover } from './ui/CollabPopover'
import { WorkspaceTopbar } from './ui/WorkspaceTopbar'
import {
  AttributionLegend,
  CanvasContextMenu,
  DeleteGuardCard,
  ShortcutsHintToast,
  ViewportZoomBar,
  ZenModeHud,
} from './ui/CanvasStageOverlays'
import { FullscreenFeedView } from './ui/FullscreenFeedView'
import {
  TEMPLATES,
  createFlawedOrderFlowSample,
  createTemplateElements,
  type TemplateId,
} from './templates'
import {
  MAX_SESSION_TRANSACTIONS,
  copyCanvasAgentSession,
  createCanvasSession,
  duplicateCanvasSession,
  deriveCanvasTitleFromPrompt,
  isDefaultUntitledTitle,
  isDisposableEmptySession,
  loadCanvasSessions,
  nextUntitledCanvasTitle,
  pruneEmptyCanvasSessions,
  renameCanvasSession,
  saveCanvasSessions,
  sortCanvasSessionsByRecency,
  withDocumentTitle,
  type CanvasSessionState,
} from './canvasSessions'
import {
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
  loadWorkbenchPreferences,
  saveWorkbenchPreferences,
  type WorkbenchPreferences,
} from './modelConfigPreference'
import type { ElementPatchUpdate } from './ui/layoutHelpers'

const CANVAS_WIDTH = 1200
const CANVAS_HEIGHT = 800
const CANVAS_SIZE: Size = { width: CANVAS_WIDTH, height: CANVAS_HEIGHT }
const ATTRIBUTION_PREF_KEY = 'ac::canvas::attribution::v1'
/** 演示画布加载后等待舞台完成布局的最多帧数(约半秒),超过即放弃这次「适应」 */
const VIEWPORT_FIT_MAX_ATTEMPTS = 30
/** 首次进入工作台的快捷键提示自动消失的时长(毫秒) */
const SHORTCUTS_HINT_DURATION_MS = 10_000
const MIN_VIEWPORT_SCALE = 0.1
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

/** 生成跟随当前主题强调色的 Canvas AI 空间节点矢量 Favicon Data URI */
function buildThemeFaviconHref(accent: string, accentText: string): string {
  const svg =
    `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'>` +
    `<rect width='32' height='32' rx='8' fill='${accent}'/>` +
    `<rect x='6.5' y='6.5' width='8' height='8' rx='2.2' fill='${accentText}'/>` +
    `<rect x='17' y='17' width='8.5' height='8.5' rx='2.2' fill='none' stroke='${accentText}' stroke-width='2.2'/>` +
    `<path d='M14.5 10.5h3.5a2.8 2.8 0 0 1 2.8 2.8V17' fill='none' stroke='${accentText}' stroke-width='2.2' stroke-linecap='round'/>` +
    `<circle cx='10.5' cy='21.25' r='2.1' fill='${accentText}' fill-opacity='0.58'/>` +
    `</svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

/** 格式化按轮撤回后的影响摘要文案（披露元素总数与移除/修改/恢复明细） */
function formatRevertEpisodeSummary(preview: {
  readonly affectedCount: number
  readonly createCount: number
  readonly updateCount: number
  readonly deleteCount: number
  readonly message?: string
}): string {
  const parts: string[] = []
  if (preview.deleteCount > 0) parts.push(`移除新增 ${preview.deleteCount} 项`)
  if (preview.updateCount > 0) parts.push(`还原修改 ${preview.updateCount} 项`)
  if (preview.createCount > 0) parts.push(`恢复已删 ${preview.createCount} 项`)
  const detail = parts.length > 0 ? `：${parts.join('、')}` : ''
  const base = `已撤回本轮操作（影响 ${preview.affectedCount} 个元素${detail}）`
  return preview.message ? `${base} · ${preview.message}` : base
}

/**
 * 删除画布时一并清掉它的待发送指令与对话记录(issue #154 起首页列表也能删除画布)。
 * 对话记录延后删除:让对话面板卸载时的落盘先完成,避免刚删掉又被写回来。
 */
function removeCanvasRecords(
  canvasId: string,
  remoteMode: 'none' | 'force' | 'if-empty-draft' = 'none',
): void {
  window.setTimeout(() => {
    try {
      window.localStorage.removeItem(`ac::agent::session::v1::${canvasId}`)
    } catch {
      // 忽略本地存储删除异常
    }
    if (remoteMode === 'force') {
      void deleteRemoteSession(canvasId)
    } else if (remoteMode === 'if-empty-draft') {
      void deleteRemoteEmptyDraft(canvasId)
    }
  }, 0)
  clearCanvasPromptQueue(canvasId)
}

/** 统一清理被裁剪的空白草稿：仅当该 ID 确曾出现在远端 SQLite 时才发条件删除请求，避免 404 或误删 */
function cleanupPrunedDraftRecords(
  canvasId: string,
  remoteKnownIds: Set<string>,
  autoSync: boolean,
): void {
  const shouldConditionallyDeleteRemote = autoSync && remoteKnownIds.has(canvasId)
  if (shouldConditionallyDeleteRemote) {
    remoteKnownIds.delete(canvasId)
  }
  removeCanvasRecords(canvasId, shouldConditionallyDeleteRemote ? 'if-empty-draft' : 'none')
}

/** 清理除保留项外的所有无内容空草稿，并返回被裁掉的会话 ID 供同步清除记录 */
function pruneAndCollectRemovedEmptySessions(
  state: CanvasSessionState,
  keepId: string,
): { readonly nextState: CanvasSessionState; readonly removedIds: readonly string[] } {
  const nextState = pruneEmptyCanvasSessions(state, keepId)
  const keptIds = new Set(nextState.sessions.map((session) => session.id))
  const removedIds = state.sessions
    .filter((session) => !keptIds.has(session.id))
    .map((session) => session.id)
  return { nextState, removedIds }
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

interface ActiveHarnessContextValue {
  readonly harness: UseAgentHarnessResult
  readonly basePanelDeps: AgentPanelDeps
}

const HarnessContext = createContext<ActiveHarnessContextValue | null>(null)

function ActiveHarnessProvider({
  createAssembly,
  canvasId,
  imageMode,
  writeMode,
  activeSessionBusyOrPreparingRef,
  children,
}: {
  readonly createAssembly: () => ReturnType<typeof createPanelAssembly>
  readonly canvasId?: string
  readonly imageMode: 'native' | 'local'
  readonly writeMode: CanvasWriteMode
  readonly activeSessionBusyOrPreparingRef: { current: boolean }
  readonly children: ReactNode
}) {
  // createAssembly 使用 deferStoreSubscription=true，构造阶段无副作用，仅在下方 effect 挂载监听。
  const currentAssembly = useMemo(() => createAssembly(), [createAssembly])

  const rawHarness = useAgentHarness(currentAssembly.panelDeps, canvasId, {
    imageMode,
    writeMode,
  })

  useLayoutEffect(() => {
    activeSessionBusyOrPreparingRef.current = rawHarness.busy || Boolean(rawHarness.preparing)
    return () => {
      activeSessionBusyOrPreparingRef.current = false
    }
  }, [activeSessionBusyOrPreparingRef, rawHarness.busy, rawHarness.preparing])

  const retiredDisposersRef = useRef<Array<() => void>>([])
  const busyRef = useRef(rawHarness.busy)
  useLayoutEffect(() => {
    busyRef.current = rawHarness.busy
  }, [rawHarness.busy])

  // 仅对已提交挂载的装配实例挂载 store.subscribe，并在替换或卸载时成对清理，StrictMode 双调零泄漏。
  useEffect(() => {
    const retired = retiredDisposersRef.current
    currentAssembly.attach()
    return () => {
      if (busyRef.current) {
        retired.push(currentAssembly.dispose)
      } else {
        currentAssembly.dispose()
      }
    }
  }, [currentAssembly])

  useEffect(() => {
    if (!rawHarness.busy && retiredDisposersRef.current.length > 0) {
      const disposers = retiredDisposersRef.current.splice(0)
      for (const dispose of disposers) dispose()
    }
  }, [rawHarness.busy])

  useEffect(() => {
    const retired = retiredDisposersRef.current
    return () => {
      const disposers = retired.splice(0)
      for (const dispose of disposers) dispose()
    }
  }, [])

  const contextValue = useMemo<ActiveHarnessContextValue>(
    () => ({
      harness: rawHarness,
      basePanelDeps: currentAssembly.panelDeps,
    }),
    [rawHarness, currentAssembly.panelDeps],
  )

  // 让输入更新只通知编辑器，避免每次按键都重绘整个画布。

  return (
    <HarnessContext.Provider value={contextValue}>
      <ComposerDraftProvider>{children}</ComposerDraftProvider>
    </HarnessContext.Provider>
  )
}

function BusyCanvasSwitchDialog({
  targetLabel,
  committedTxCount,
  canRevert,
  onStay,
  onStopAndKeep,
  onStopAndRevert,
}: {
  readonly targetLabel: string
  readonly committedTxCount: number
  readonly canRevert: boolean
  readonly onStay: () => void
  readonly onStopAndKeep: () => void
  readonly onStopAndRevert: () => void
}) {
  const backdropRef = useRef<HTMLDivElement>(null)
  const dialogRef = useRef<HTMLDivElement>(null)
  const stayButtonRef = useRef<HTMLButtonElement>(null)
  const onStayRef = useRef(onStay)
  useLayoutEffect(() => {
    onStayRef.current = onStay
  }, [onStay])

  useLayoutEffect(() => {
    const backdrop = backdropRef.current
    const dialog = dialogRef.current
    if (backdrop === null || dialog === null) return

    const previouslyFocused = document.activeElement
    const unregister = registerModalLayer(backdrop)
    if (stayButtonRef.current !== null) stayButtonRef.current.focus()
    else dialog.focus()

    const onKeyDown = (event: KeyboardEvent) => {
      if (!isTopModalLayer(backdrop) || event.defaultPrevented) return
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopPropagation()
        onStayRef.current()
        return
      }
      if (event.key === 'Tab') {
        const tabbables = getTabbableElements(dialog)
        event.preventDefault()
        event.stopPropagation()
        if (tabbables.length === 0) {
          dialog.focus()
          return
        }
        const activeIndex = tabbables.findIndex((element) => element === document.activeElement)
        const nextIndex =
          activeIndex < 0
            ? event.shiftKey
              ? tabbables.length - 1
              : 0
            : (activeIndex + (event.shiftKey ? -1 : 1) + tabbables.length) % tabbables.length
        tabbables[nextIndex]?.focus()
      }
    }

    const onFocusIn = (event: FocusEvent) => {
      if (!isTopModalLayer(backdrop)) return
      const target = event.target
      if (target instanceof Node && dialog.contains(target)) return
      if (stayButtonRef.current !== null) stayButtonRef.current.focus()
      else dialog.focus()
    }

    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('focusin', onFocusIn, true)

    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('focusin', onFocusIn, true)
      unregister()
      if (canReceiveFocus(previouslyFocused)) previouslyFocused.focus({ preventScroll: true })
    }
  }, [])

  useLayoutEffect(() => {
    syncModalLayerInert()
  })

  return (
    <Dialog open modal={false} onOpenChange={(open) => !open && onStay()}>
      <DialogBackdrop unstyled ref={backdropRef} className="confirm-backdrop">
        <DialogContent
          unstyled
          ref={dialogRef}
          className="confirm-dialog"
          style={{ width: 'min(480px, 100%)' }}
          aria-labelledby="confirm-busy-canvas-switch-title"
          tabIndex={-1}
          data-testid="confirm-dialog-busy-canvas-switch"
          onOpenAutoFocus={(event) => event.preventDefault()}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onEscapeKeyDown={(event) => event.preventDefault()}
          onPointerDownOutside={(event) => event.preventDefault()}
          onFocusOutside={(event) => event.preventDefault()}
          onInteractOutside={(event) => event.preventDefault()}
        >
          <DialogTitle unstyled id="confirm-busy-canvas-switch-title">
            当前画布仍在生成中
          </DialogTitle>
          <p data-testid="busy-switch-summary">
            {committedTxCount > 0
              ? `准备${targetLabel}。当前轮次已应用 ${committedTxCount} 个事务，继续切换将中断本次生成。`
              : `准备${targetLabel}。当前轮次尚未提交画布改动，继续切换将中断本次生成。`}
          </p>
          <DialogFooter unstyled className="confirm-actions" style={{ flexWrap: 'wrap' }}>
            <Button
              unstyled
              ref={stayButtonRef}
              type="button"
              className="confirm-cancel"
              data-testid="busy-switch-stay"
              onClick={onStay}
            >
              继续留在本画布
            </Button>
            <Button
              unstyled
              type="button"
              className="confirm-cancel"
              data-testid="busy-switch-keep"
              onClick={onStopAndKeep}
            >
              {committedTxCount > 0 ? `停止并保留改动（${committedTxCount}）` : '停止并切换'}
            </Button>
            <Button
              unstyled
              type="button"
              className="confirm-danger"
              data-testid="busy-switch-revert"
              disabled={!canRevert}
              title={canRevert ? '停止当前生成并撤回本轮已提交的改动' : '本轮尚无可撤回的画布改动'}
              onClick={onStopAndRevert}
            >
              停止并撤回本轮
            </Button>
          </DialogFooter>
        </DialogContent>
      </DialogBackdrop>
    </Dialog>
  )
}

function loadAttributionEnabled(): boolean {
  try {
    // 归因透镜(issue #195):默认关闭,仅在用户显式开启并写入 'true' 后启用
    return window.localStorage?.getItem(ATTRIBUTION_PREF_KEY) === 'true'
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

function resolveBrowserMockStreamToolArgs(): { readonly delayMs: number } | undefined {
  if (typeof window === 'undefined') return undefined
  const params = new URLSearchParams(window.location.search)
  const raw = params.get('streamGhostDelayMs')
  if (raw !== null) {
    const parsed = Number(raw)
    if (Number.isFinite(parsed) && parsed >= 0) {
      return { delayMs: Math.min(1000, Math.floor(parsed)) }
    }
  }
  const mode = (import.meta as { env?: { MODE?: string } }).env?.MODE
  // 浏览器默认离线演示自动开启轻延迟流式虚影；jsdom 单元测试保持零延迟以免引入异步计时开销
  return { delayMs: mode === 'test' ? 0 : 45 }
}

function createPanelAssemblyFor(
  store: CanvasStore,
  mode: AgentMode,
  runtime: ReturnType<typeof configuredRuntime>,
  effectiveModel: string | undefined,
  thinkingEffort: ThinkingEffort,
  writeMode: CanvasWriteMode,
  searcher: CanvasElementSearcher,
  collabIdentity?: CollabIdentityProviders,
  getMentionedIds?: () => readonly string[],
): ReturnType<typeof createPanelAssembly> {
  const useReal = resolveAgentMode(mode, runtime.runtimeProvider !== undefined) === 'real'
  const mockStreamToolArgs = useReal ? undefined : resolveBrowserMockStreamToolArgs()
  return createPanelAssembly(store, {
    searcher,
    writeMode,
    deferStoreSubscription: true,
    ...(useReal && runtime.runtimeProvider !== undefined
      ? { runtimeProvider: runtime.runtimeProvider }
      : {}),
    ...(mockStreamToolArgs === undefined ? {} : { streamToolArgs: mockStreamToolArgs }),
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
      options: { thinkingEffort, writeMode },
    },
  })
}

function useCanvasScale(
  stageRef: RefObject<HTMLDivElement | null>,
  width: number,
  height: number,
  enabled: boolean,
): number {
  const [scale, setScale] = useState(1)

  useLayoutEffect(() => {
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

/** 首击会收起胶囊。视图跟随和内容适配共用双击保护，移开指针、进入编辑或画布空闲后释放。 */
function useCanvasClickGuard(stageRef: RefObject<HTMLDivElement | null>) {
  const [point, setPoint] = useState<Point | null>(null)
  const finishClick = useCallback(() => setPoint(null), [])
  // 在 useIdle 隐藏胶囊前记录首击。双击事件由浏览器识别，不猜测系统双击时限。
  useLayoutEffect(() => {
    const begin = (event: PointerEvent) => {
      const svg = event.target instanceof Element && event.target.closest('.canvas-frame svg')
      setPoint(
        event.button === 0 && svg && stageRef.current?.contains(svg)
          ? { x: event.clientX, y: event.clientY }
          : null,
      )
    }
    window.addEventListener('pointerdown', begin, true)
    return () => window.removeEventListener('pointerdown', begin, true)
  }, [stageRef])
  useLayoutEffect(() => {
    if (!point) return
    const move = (event: PointerEvent) => {
      if (Math.hypot(event.clientX - point.x, event.clientY - point.y) > 5) finishClick()
    }
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', move, true)
    window.addEventListener('pointercancel', finishClick, true)
    window.addEventListener('dblclick', finishClick)
    window.addEventListener('keydown', finishClick)
    window.addEventListener('blur', finishClick)
    return () => {
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', move, true)
      window.removeEventListener('pointercancel', finishClick, true)
      window.removeEventListener('dblclick', finishClick)
      window.removeEventListener('keydown', finishClick)
      window.removeEventListener('blur', finishClick)
    }
  }, [point, finishClick])
  return { waitingForClick: point !== null, finishClick }
}

/**
 * 「适应」进入内容适配态(画布非空)后, 随舞台尺寸变化重新计算缩放与平移并经 applyFit 写回视图,
 * 与原先按画板自适应跟随舞台尺寸的行为一致(窗口缩放、右侧舱折叠等)。
 * 手动编辑只更新待测范围，不移动视图。下次窗口或浮层变化时读取最新文档。
 */
function useContentFit(
  stageRef: RefObject<HTMLDivElement | null>,
  target: FitTarget | null,
  enabled: boolean,
  paused: boolean,
  applyFit: (fit: ContentFitResult) => void,
) {
  const fontReady = connectorFontReady()
  const latest = useRef({ target, paused, fontReady })
  const pending = useRef(false)
  const resume = useRef<(() => void) | null>(null)
  const reset = useCallback(() => {
    pending.current = false
  }, [])
  // 受控输入提交或清空可能不派发原生 input，提交后用同一份最新文档重试。
  useLayoutEffect(() => {
    // useLayoutElements 在字体就绪后重建布局，标签范围也可能随之扩大。
    if (enabled && fontReady !== latest.current.fontReady) pending.current = true
    latest.current = { target, paused, fontReady }
    resume.current?.()
  })
  useLayoutEffect(() => {
    const element = stageRef.current
    if (!enabled || !element) return
    const flush = () => {
      if (!pending.current || latest.current.paused || isEditableDraftActive()) return
      pending.current = false
      const fit = measureContentFit(element, latest.current.target)
      if (fit !== null) applyFit(fit)
    }
    resume.current = flush
    const update = () => {
      pending.current = true
      flush()
    }
    // 等焦点切换和 React 提交结束后再检查输入状态。
    let frame: number | undefined
    const afterEvent = () => {
      if (!pending.current || frame !== undefined) return
      frame = window.requestAnimationFrame(() => {
        frame = undefined
        flush()
      })
    }
    document.addEventListener('input', afterEvent, true)
    document.addEventListener('change', afterEvent, true)
    document.addEventListener('focusout', afterEvent, true)
    update()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    const shell = element.closest('.workspace-body') ?? element
    // 位置变化不一定改变尺寸，例如小地图上移、回执停靠位置变化。
    const movement = new MutationObserver(update)
    const observe = () => {
      observer?.disconnect()
      movement.disconnect()
      observer?.observe(element)
      // WorkbenchShell 在缩放档位或抽屉变化后用 CSS 变量移动胶囊，胶囊自身尺寸可能不变。
      movement.observe(shell, {
        attributes: true,
        attributeFilter: ['style', 'data-drawer-covers-stage', 'data-drawer-open'],
      })
      shell.querySelectorAll(FIT_OVERLAYS).forEach((el) => observer?.observe(el))
      const movable = FIT_OVERLAYS + ',.change-receipt,.selection-toolbar-wrap'
      shell.querySelectorAll(movable).forEach((el) => {
        movement.observe(el, { attributes: true, attributeFilter: ['style', 'class'] })
      })
    }
    observe()
    // 体检详情、回执详情和小地图可独立挂载或移除，外层尺寸不一定随之改变。
    const overlayChange = new MutationObserver((changes) => {
      for (const change of changes) {
        for (const node of [...change.addedNodes, ...change.removedNodes]) {
          if (
            node instanceof Element &&
            (node.matches(FIT_OVERLAYS) || node.querySelector(FIT_OVERLAYS))
          ) {
            observe()
            update()
            return
          }
        }
      }
    })
    overlayChange.observe(shell, { childList: true, subtree: true })
    // 抽屉入场时视觉坐标仍在变化，结束后按最终布局复核。
    const settle = (e: Event) => {
      if (
        e.target instanceof Element &&
        e.target.matches(
          FIT_OVERLAYS + ',.workbench-slot-health-capsule,.workbench-slot-command-bar',
        )
      )
        update()
    }
    shell.addEventListener('transitionend', settle)
    shell.addEventListener('animationend', settle)
    window.addEventListener('resize', update)
    return () => {
      resume.current = null
      reset()
      observer?.disconnect()
      movement.disconnect()
      overlayChange.disconnect()
      if (frame !== undefined) window.cancelAnimationFrame(frame)
      document.removeEventListener('input', afterEvent, true)
      document.removeEventListener('change', afterEvent, true)
      document.removeEventListener('focusout', afterEvent, true)
      shell.removeEventListener('transitionend', settle)
      shell.removeEventListener('animationend', settle)
      window.removeEventListener('resize', update)
    }
  }, [stageRef, enabled, applyFit, reset])
  return reset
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
  const originX = Number(frame.dataset.originX ?? '0') || 0
  const originY = Number(frame.dataset.originY ?? '0') || 0
  const rawTransformOrigin = resolveCanvasTransformOrigin(frame, canvasInset) ?? {
    // 样式里画板以顶部中点为变换原点; 读不到计算样式时按同一规则兜底
    x: (frame.offsetWidth || CANVAS_WIDTH) / 2,
    y: 0,
  }
  const transformOrigin = {
    x: rawTransformOrigin.x + originX,
    y: rawTransformOrigin.y + originY,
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
      x: stageRect.left + stage.clientLeft + layout.x + canvasInset.x - originX,
      y: stageRect.top + stage.clientTop + layout.y + canvasInset.y - originY,
    },
    transformOrigin,
  }
}

/** 把画布坐标矩形按已测量的舞台布局投影到工作台舞台内坐标，供渲染期纯计算调用（#193） */
function projectCanvasBoxFromLayout(
  layout: StageLayout | null,
  pan: Point,
  scale: number,
  box: BoundingBox | null,
): {
  readonly rect: StageViewportBox | null
  readonly stageSize: { readonly width: number; readonly height: number } | null
} {
  if (layout === null) return { rect: null, stageSize: null }
  const stageSize = { width: layout.stageRect.width, height: layout.stageRect.height }
  if (box === null) return { rect: null, stageSize }
  const ox = layout.transformOrigin.x
  const oy = layout.transformOrigin.y
  return {
    rect: {
      left: layout.canvasOrigin.x - layout.stageRect.x + pan.x + ox + (box.x - ox) * scale,
      top: layout.canvasOrigin.y - layout.stageRect.y + pan.y + oy + (box.y - oy) * scale,
      width: box.width * scale,
      height: box.height * scale,
    },
    stageSize,
  }
}

/** 在舞台尺寸或浮层定位条件变化时异步刷新舞台布局快照，避免渲染阶段读取 ref */
function ComposerDraftProvider({ children }: { children: ReactNode }) {
  const draft = useComposerDraft()
  return <ComposerDraftContext.Provider value={draft}>{children}</ComposerDraftContext.Provider>
}

// 侧栏保留在会话 key 外，当前工作台只负责提供菜单内容和操作。
const SidebarSlot = createContext<React.Dispatch<React.SetStateAction<ReactNode>> | null>(null)
function PersistentSidebarLayout({ children }: { children: ReactNode }) {
  const [sidebar, setSidebar] = useState<ReactNode>(null)
  return (
    <SidebarSlot.Provider value={setSidebar}>
      {sidebar}
      {children}
    </SidebarSlot.Provider>
  )
}

const MemoCanvasView = memo(CanvasView)
function useCanvasHandler<K extends keyof React.ComponentProps<typeof CanvasView>>(
  handler: NonNullable<React.ComponentProps<typeof CanvasView>[K]> & ((...args: never[]) => void),
) {
  const latest = useRef(handler)
  useLayoutEffect(() => {
    latest.current = handler
  })
  return useCallback((...args: never[]) => latest.current(...args), []) as typeof handler
}

function useStageLayoutSnapshot(
  stageRef: RefObject<HTMLDivElement | null>,
  enabled: boolean,
  layoutDepsKey: string,
): StageLayout | null {
  const [layout, setLayout] = useState<StageLayout | null>(null)

  useLayoutEffect(() => {
    if (!enabled) return
    const element = stageRef.current
    if (element === null) return
    const update = () => {
      setLayout(measureStageLayout(element))
    }
    update()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    observer?.observe(element)
    window.addEventListener('resize', update)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', update)
    }
  }, [stageRef, enabled, layoutDepsKey])

  return enabled ? layout : null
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

/**
 * 压在画布上方的悬浮遮挡物矩形:舞台内的小地图,以及以浮层覆盖在舞台右侧的「对话与审计」抽屉(issue #191)。
 * 视图跟随与居中据此把目标放进未被遮挡的区域。
 */
function collectStageOccluders(stage: HTMLElement): BoundingBox[] {
  const nodes = [
    ...Array.from(stage.querySelectorAll<HTMLElement>('.canvas-minimap')),
    ...Array.from(
      stage.closest('.workspace-body')?.querySelectorAll<HTMLElement>('.workbench-drawer') ?? [],
    ),
  ]
  return nodes.map((node) => {
    const rect = node.getBoundingClientRect()
    return { x: rect.left, y: rect.top, width: rect.width, height: rect.height }
  })
}

const FIT_MARGIN = 14

function measureFitArea(stage: HTMLElement): BoundingBox {
  const rect = stage.getBoundingClientRect()
  const style = window.getComputedStyle(stage)
  const shell = stage.closest('.workspace-body') ?? stage
  const overlays: ViewportFitOverlay[] = []
  for (const { selector, edge } of FIT_OVERLAY_GROUPS) {
    for (const node of shell.querySelectorAll(selector)) {
      const { x, y, width, height } = node.getBoundingClientRect()
      overlays.push({ bounds: { x, y, width, height }, edge })
    }
  }
  return resolveViewportFitArea(
    { x: rect.left, y: rect.top, width: rect.width, height: rect.height },
    Number.parseFloat(style.paddingTop),
    Number.parseFloat(style.paddingBottom),
    overlays,
  )
}

interface FitTarget {
  readonly bounds: BoundingBox
  readonly farBounds: BoundingBox
}

const MIN_FIT_SCALE = 0.01

function buildFitTarget(elements: readonly CanvasElement[]): FitTarget | null {
  // 中近景的连线标签已按渲染尺寸计入范围，远景不绘制标签，无需再放大连线。
  const bounds = collectContentBox(elements)
  if (!bounds) return null
  // 进入远景后，进一步缩小还可能增大补偿倍数。按其上限预留，避免反复缩放。
  const boxes = [bounds]
  for (const element of elements) {
    if (element.type !== 'text' || element.sceneId !== undefined) continue
    const scale = lodLabelScale(element.style.fontSize ?? 14, MIN_FIT_SCALE, 'far')
    boxes.push(
      lodLabelBox(
        { ...element.position, ...element.size },
        element.style.textAlign ?? 'left',
        scale,
      ),
    )
  }
  return { bounds, farBounds: boxes.length === 1 ? bounds : unionBoxes(boxes)! }
}

function measureContentFit(
  stage: HTMLElement,
  target: FitTarget | null,
  fixedScale?: number,
): ContentFitResult | null {
  const layout = measureStageLayout(stage)
  if (layout === null || target === null) return null
  const safeArea = measureFitArea(stage)
  const request = {
    layout,
    safeArea,
    margin: FIT_MARGIN,
    canvasSize: CANVAS_SIZE,
    minScale: fixedScale ?? MIN_FIT_SCALE,
    maxScale: fixedScale ?? 1,
  }
  const fit = fitViewportToContent({ ...request, contentBox: target.bounds })
  if (fit && resolveLod(fit.scale) === 'far' && target.farBounds !== target.bounds)
    return fitViewportToContent({ ...request, contentBox: target.farBounds })
  return fit
}

/**
 * 滚轮平移允许的范围: 保底 ±800 / ±600, 内容超出画板时按内容范围放大。
 * 结果只取决于缩放与布局(与当前平移无关); 无法测量布局时返回保底范围。
 */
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

/** 按钮、链接等控件自行处理激活键，避免全局删除确认和平移手势抢先触发。 */
function hasKeyboardAction(target: EventTarget | null): boolean {
  if (target instanceof HTMLElement && target.tabIndex >= 0) return true
  return (
    target instanceof Element &&
    !!target.closest(
      'button, a[href], summary, [role="button"], [role="tab"], [role="menuitem"], [role="switch"], [role="option"]',
    )
  )
}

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
          if (next.configured) {
            try {
              if (window.localStorage.getItem(AGENT_MODE_KEY) === null)
                setModePreference({ mode: 'real' })
            } catch {
              /* 偏好不可读时保持离线 */
            }
          }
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
    const extra = activeProfile
      ? []
      : (workbenchPrefs.extraModelsByProvider[providerModelScopeKey] ?? [])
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
        .filter(
          (profile) =>
            profile.hasApiKey ||
            serverProviderSettings?.presets.find((p) => p.id === profile.preset)?.requiresApiKey ===
              false,
        )
        .map((profile) => {
          const isActive = profile.id === serverProviderSettings?.activeProfileId
          const models = sanitizeModelList([profile.model, ...profile.models])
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
  }, [activeRuntime.model, activeRuntime.runtimeLabel, configuredModels, serverProviderSettings])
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
      { value: 'mock', label: 'Mock（离线演示）' },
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
    (next: ProviderSettingsView, keepMode = false) => {
      // 递增请求序号使所有在途 GET 响应自动作废，避免旧快照覆盖最新保存结果
      settingsReqSeqRef.current += 1
      setProviderSettingsLoading(false)
      const prev = serverProviderSettings
      setServerProviderSettings(next)
      if (keepMode) return
      const providerOrModelChanged =
        prev === null ||
        prev.activeProfileId !== next.activeProfileId ||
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
    // 画布即主界面(issue #191):启动直接打开最近更新的那张画布,一张都没有时新建一张空白画布;
    // 多张画布更新时间并列最新时优先保留上次记录的 activeId
    if (sessionsLoad.state) {
      const mostRecent = sortCanvasSessionsByRecency(sessionsLoad.state.sessions)[0]
      if (mostRecent === undefined) return sessionsLoad.state
      const current = sessionsLoad.state.sessions.find((s) => s.id === sessionsLoad.state!.activeId)
      const nextActiveId =
        current !== undefined && current.updatedAt >= mostRecent.updatedAt
          ? current.id
          : mostRecent.id
      return { ...sessionsLoad.state, activeId: nextActiveId }
    }
    const session = createCanvasSession('未命名画布', store.getDocument())
    return { sessions: [session], activeId: session.id }
  })
  const sessionsWarning = sessionsLoad.warning
  const { sessions, activeId } = sessionState
  const activeIdRef = useRef(activeId)
  const sessionStateRef = useRef(sessionState)
  const remoteKnownIdsRef = useRef<Set<string>>(new Set())
  const [remoteSyncReady, setRemoteSyncReady] = useState(false)
  const clearingSessions = useRef(false)
  const activeSession = sessions.find((session) => session.id === activeId) ?? sessions[0]

  // 工作台始终停在画布视图;全屏对话视图只能从「更多画布操作」主动进入
  const [view, setView] = useState<'feed' | 'canvas'>('canvas')
  /**
   * 演示画布加载后的「适应」请求(序号,0 表示没有待处理的请求)。
   * 展示页打开期间工作台没有挂载,拿不到舞台布局,所以先在这里记下请求,
   * 等工作台挂载并完成布局后再按内容适配。
   */
  const [viewportFitRequest, setViewportFitRequest] = useState(0)
  const handleRequestViewportFit = useCallback(() => setViewportFitRequest((seq) => seq + 1), [])
  const handleViewportFitHandled = useCallback(() => setViewportFitRequest(0), [])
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
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => typeof window !== 'undefined' && window.innerWidth > 0 && window.innerWidth <= 900,
  )
  const wasNarrowSidebarViewportRef = useRef(
    typeof window !== 'undefined' && window.innerWidth > 0 && window.innerWidth <= 900,
  )
  useEffect(() => {
    // 视口跨入 <= 900px 窄屏时自动收起左侧栏为精简轨道，避免 248px 浮层抽屉遮挡舞台与工具条；
    // 用户仍可通过展开按钮按需滑出完整抽屉。
    const onResize = () => {
      const isNarrow = window.innerWidth > 0 && window.innerWidth <= 900
      if (isNarrow && !wasNarrowSidebarViewportRef.current) {
        setSidebarCollapsed(true)
      }
      wasNarrowSidebarViewportRef.current = isNarrow
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  // 顶栏带文字的动作在窄窗口下收进「更多画布操作」(issue #153)
  const narrowViewport = useNarrowViewport()
  // 「对话与审计」抽屉(issue #191):默认收起,记住用户的展开 / 收起选择,刷新后保持。
  // 抽屉以浮层覆盖在画布右侧,开合不改变画布尺寸,因此不再按窗口宽度决定默认态。
  // 下游沿用 rightCollapsed / setRightCollapsed 的命名,语义即「抽屉是否收起」。
  const [drawerOpen, setDrawerOpen] = useState(loadDrawerOpen)
  const rightCollapsed = !drawerOpen
  const [zenMode, setZenMode] = useState(false)
  const zenRestoreRef = useRef<{
    readonly sidebarCollapsed: boolean
    readonly rightCollapsed: boolean
  } | null>(null)
  /** 用户点抽屉开关 / 抽屉内收起,或某个入口为了给用户看内容而展开抽屉,都记为用户的选择并持久化 */
  const setRightCollapsed = useCallback((collapsed: boolean) => {
    zenRestoreRef.current = null
    setDrawerOpen(!collapsed)
    saveDrawerOpen(!collapsed)
  }, [])
  // 抽屉当前标签与「最近操作面」归属 App(issue #155):左侧主导航要能把用户直接送到执行历史
  // (抽屉「操作日志」标签),且二者与视图、折叠态共同决定左侧主导航高亮
  const [rightTab, setRightTab] = useState<RightTab>('agent')
  const [navSurface, setNavSurface] = useState<NavSurface>('canvas')
  /** 切到抽屉某个标签:被切到的面板就是用户当前操作的面,主导航高亮随之同步 */
  const openRightTab = useCallback((tab: RightTab) => {
    setNavSurface('panel')
    setRightTab(tab)
  }, [])
  // 归因着色与图例筛选状态 (A3 / P1)
  const [attributionEnabled, setAttributionEnabled] = useState(loadAttributionEnabled)
  // 聚光筛选态提升到 App 层,供顶栏与设置抽屉两条透镜开关共用清理
  const [attributionFilter, setAttributionFilter] = useState<AttributionKind | null>(null)

  // 专注模式只是临时收起侧栏与抽屉，不改写本地持久化的抽屉偏好；退出时原样恢复进入前的折叠态
  const handleToggleZenMode = useCallback(
    (force?: boolean, options?: { readonly openRightDrawerOnly?: boolean }) => {
      const next = force ?? !zenMode
      if (next === zenMode) return
      if (next) {
        if (zenRestoreRef.current === null) {
          zenRestoreRef.current = { sidebarCollapsed, rightCollapsed }
        }
        setSidebarCollapsed(true)
        setDrawerOpen(false)
        setZenMode(true)
      } else if (options?.openRightDrawerOnly === true) {
        // 专注模式下点「侧边」只展开右侧 AI 协作栏，保持左侧导航收起且不覆盖持久化抽屉偏好与恢复快照
        setDrawerOpen(true)
        setZenMode(false)
      } else {
        const restored = zenRestoreRef.current
        zenRestoreRef.current = null
        if (restored !== null) {
          setSidebarCollapsed(restored.sidebarCollapsed)
          setDrawerOpen(!restored.rightCollapsed)
        }
        setZenMode(false)
      }
    },
    [rightCollapsed, sidebarCollapsed, zenMode],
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

  const activeSessionBusyOrPreparingRef = useRef(false)
  // 工具注册表会随聊天模型、思考强度等重建，向量路由未变化时沿用故障记录。
  const [embeddingSession] = useState(createEmbeddingSession)
  const embeddingScope = JSON.stringify([
    serverProviderSettings?.activeProfileId,
    serverProviderSettings?.activePreset,
    serverProviderSettings?.baseURL,
    serverProviderSettings?.hasApiKey,
  ])
  const createSessionAssembly = useCallback(
    () =>
      createPanelAssemblyFor(
        store,
        agentMode,
        activeRuntime,
        effectiveModel,
        workbenchPrefs.thinkingEffort,
        workbenchPrefs.writeMode,
        createHybridElementSearcher({
          embeddingProvider: createHttpEmbeddingProvider({
            session: embeddingSession,
            scope: embeddingScope,
          }),
        }),
        collabIdentity,
        mentionHolder.get,
      ),
    [
      store,
      agentMode,
      activeRuntime,
      effectiveModel,
      workbenchPrefs.thinkingEffort,
      workbenchPrefs.writeMode,
      embeddingSession,
      embeddingScope,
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

  useLayoutEffect(() => {
    document.documentElement.style.removeProperty('background-color')
    document.documentElement.dataset.theme = effectiveTheme
    document.documentElement.dataset.preset = activePreset.id
    document.documentElement.style.colorScheme = effectiveTheme
    applyThemePresetCssVars(document.documentElement, activePreset)
    if (appRef.current !== null) {
      applyThemePresetCssVars(appRef.current, activePreset)
    }
    const favicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
    if (favicon !== null) {
      favicon.href = buildThemeFaviconHref(activePreset.shell.accent, activePreset.shell.accentText)
    }
    const themeColorMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
    if (themeColorMeta !== null) {
      themeColorMeta.content = activePreset.shell.bg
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
    sessionStateRef.current = sessionState
  }, [activeId, sessionState])
  useEffect(() => {
    if (!autoSyncProviderSettings) return
    let cancelled = false
    // 服务端在同一 SQLite 事务内复核无元素/无事务/无 Agent 事件后再原子清理空白草稿，避免竞态与误删纯对话会话
    void fetchRemoteSessionsState(fetch, { pruneEmpty: true }).then((remoteState) => {
      if (cancelled) return
      remoteKnownIdsRef.current = new Set(remoteState?.sessions.map((s) => s.id) ?? [])
      setRemoteSyncReady(true)
      const action = reconcileSessionsOnStartup(sessionsLoad, remoteState)
      if (action.kind === 'merge-remote') {
        if (!shouldAutoHydrateRemoteSessions(remoteState)) return
        const prev = sessionStateRef.current
        const existingIds = new Set(prev.sessions.map((s) => s.id))
        const appended = action.sessionsToAppend.filter((s) => !existingIds.has(s.id))
        if (appended.length === 0) return
        const combined = [...prev.sessions, ...appended]
        const currentActive = prev.sessions.find((s) => s.id === prev.activeId)
        const switchToRemote =
          currentActive !== undefined &&
          !activeSessionBusyOrPreparingRef.current &&
          isDisposableEmptySession(currentActive)
        const nextActiveId = switchToRemote
          ? sortCanvasSessionsByRecency(appended)[0]!.id
          : prev.activeId
        const { nextState, removedIds } = pruneAndCollectRemovedEmptySessions(
          { sessions: combined, activeId: nextActiveId },
          nextActiveId,
        )
        for (const removedId of removedIds) {
          cleanupPrunedDraftRecords(removedId, remoteKnownIdsRef.current, autoSyncProviderSettings)
        }
        // 在纯状态更新器外部同步 store、prompt 队列与会话键，避免 StrictMode 重复 reset 与队列覆盖
        sessionStateRef.current = nextState
        setSessionState(nextState)
        if (switchToRemote) {
          const target = nextState.sessions.find((s) => s.id === nextActiveId)
          if (target !== undefined) {
            activeIdRef.current = target.id
            store.reset(target.document)
            hydrateStoreTransactions(store, target.transactions ?? [])
            setCanvasPrompts(loadCanvasPromptQueue(target.id))
            setConversationKey((key) => key + 1)
          }
        }
      }
    })
    return () => {
      cancelled = true
    }
  }, [autoSyncProviderSettings, sessionsLoad, store])

  useEffect(() => {
    saveTracker.run('sessions', sessionState, () => saveCanvasSessions(sessionState))
  }, [saveTracker, sessionState])

  useEffect(() => {
    if (!autoSyncProviderSettings || !remoteSyncReady) return

    const hasSubstantive = sessionState.sessions.some((session) =>
      isSubstantiveCanvasSession(session),
    )
    if (!hasSubstantive && sessionState.sessions.length <= 1) return
    const timer = window.setTimeout(() => {
      if (clearingSessions.current) return
      void syncRemoteSessionsState(sessionState).then((ok) => {
        if (!ok) return
        for (const session of sessionState.sessions) {
          if (!isDisposableEmptySession(session)) {
            remoteKnownIdsRef.current.add(session.id)
          }
        }
      })
    }, 300)
    return () => {
      window.clearTimeout(timer)
    }
  }, [autoSyncProviderSettings, remoteSyncReady, sessionState])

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

  const handleImportCanvasFile = useCallback(
    async (file: File) => {
      try {
        const raw = await file.text()
        const isMermaidFile =
          /\.(mmd|mermaid)$/i.test(file.name) ||
          (!raw.trim().startsWith('{') &&
            /^(?:```(?:mermaid)?\s*)?(?:%%.*\r?\n\s*)*(?:flowchart|graph)\b/i.test(raw.trim()))

        if (isMermaidFile) {
          const parsed = parseMermaidFlowchart(raw)
          if (!parsed.ok) {
            setAppToast({ kind: 'error', text: `导入 Mermaid 失败：${parsed.error}` })
            return
          }
          const built = buildCanvasElementsFromMermaid(parsed, { origin: { x: 160, y: 120 } })
          const nextTitle = file.name.replace(/\.(mmd|mermaid)$/i, '').trim() || 'Mermaid 架构图'
          const prevId = activeIdRef.current
          const prevSnap = store.getSnapshot()
          savePromptQueue(prevId, canvasPrompts)

          const session = createCanvasSession(nextTitle)
          const txn = buildUserCreateTransaction(built.elements)
          store.reset(session.document)
          store.applyTransaction(txn)
          const updatedSnap = store.getSnapshot()
          const hydratedSession = {
            ...session,
            document: withDocumentTitle(updatedSnap.document, nextTitle),
            transactions: updatedSnap.transactions.slice(-MAX_SESSION_TRANSACTIONS),
          }
          mentionHolder.set([])
          setCanvasPrompts([])
          clearCanvasPromptQueue(hydratedSession.id)
          activeIdRef.current = hydratedSession.id
          setSessionState((prev) => {
            const flushed = prev.sessions.map((item) =>
              item.id === prev.activeId
                ? {
                    ...item,
                    document: withDocumentTitle(prevSnap.document, item.title),
                    transactions: prevSnap.transactions.slice(-MAX_SESSION_TRANSACTIONS),
                  }
                : item,
            )
            const { nextState, removedIds } = pruneAndCollectRemovedEmptySessions(
              { sessions: [...flushed, hydratedSession], activeId: hydratedSession.id },
              hydratedSession.id,
            )
            for (const removedId of removedIds) {
              cleanupPrunedDraftRecords(
                removedId,
                remoteKnownIdsRef.current,
                autoSyncProviderSettings,
              )
            }
            return nextState
          })
          setConversationKey((key) => key + 1)
          setView('canvas')
          setViewportFitRequest((seq) => seq + 1)
          setAppToast({
            kind: 'ok',
            text: `已导入 Mermaid 架构图「${nextTitle}」（${built.nodeElements.length} 个节点，${built.connectorElements.length} 条连线）`,
          })
          return
        }

        if (!raw.trim().startsWith('{')) {
          setAppToast({
            kind: 'error',
            text: '导入失败：仅支持画布 JSON（.json / .repro.json）或 Mermaid 流程图（.mmd / .mermaid）文件',
          })
          return
        }

        const fallbackTitle = file.name.replace(/\.(repro\.)?json$/i, '') || '导入画布'
        const {
          document: nextDoc,
          transactions: nextTransactions,
          selectedIds: nextSelectedIds,
          title: nextTitle,
        } = normalizeImportedCanvasPayload(raw, fallbackTitle)

        const prevId = activeIdRef.current
        const prevSnap = store.getSnapshot()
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
        setCanvasPrompts([])
        clearCanvasPromptQueue(hydratedSession.id)
        activeIdRef.current = hydratedSession.id
        setSessionState((prev) => {
          const flushed = prev.sessions.map((item) =>
            item.id === prev.activeId
              ? {
                  ...item,
                  document: withDocumentTitle(prevSnap.document, item.title),
                  transactions: prevSnap.transactions.slice(-MAX_SESSION_TRANSACTIONS),
                }
              : item,
          )
          const { nextState, removedIds } = pruneAndCollectRemovedEmptySessions(
            { sessions: [...flushed, hydratedSession], activeId: hydratedSession.id },
            hydratedSession.id,
          )
          for (const removedId of removedIds) {
            cleanupPrunedDraftRecords(
              removedId,
              remoteKnownIdsRef.current,
              autoSyncProviderSettings,
            )
          }
          return nextState
        })
        setConversationKey((key) => key + 1)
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
    [autoSyncProviderSettings, canvasPrompts, mentionHolder, savePromptQueue, store],
  )

  const doClearAllCanvas = () => {
    for (const key of Object.keys(window.localStorage)) {
      if (key.startsWith('ac::')) window.localStorage.removeItem(key)
    }
    if (autoSyncProviderSettings) {
      clearingSessions.current = true
      void Promise.all(sessions.map(({ id }) => deleteRemoteSession(id)))
        .catch(() => false)
        .finally(() => {
          window.location.reload()
        })
      return
    }
    window.location.reload()
  }

  return (
    <TooltipProvider delayDuration={350}>
      <div
        ref={appRef}
        data-search-ready={
          serverProviderSettings?.webSearch?.enabled && serverProviderSettings.webSearch.configured
        }
        className={`app-shell is-workspace${sidebarCollapsed ? ' has-collapsed-sidebar' : ''}${view === 'canvas' && zenMode ? ' is-zen-mode' : ''}${effectiveTheme === 'dark' ? ' is-dark-workspace is-dark-theme' : ''}`}
        data-theme={effectiveTheme}
        data-preset={activePreset.id}
        data-theme-pref={workbenchPrefs.theme}
      >
        {activeSession !== undefined && (
          <PersistentSidebarLayout>
            <ActiveHarnessProvider
              key={`${activeSession.id}-${conversationKey}`}
              createAssembly={createSessionAssembly}
              canvasId={activeSession?.id}
              imageMode={imageMode}
              writeMode={workbenchPrefs.writeMode}
              activeSessionBusyOrPreparingRef={activeSessionBusyOrPreparingRef}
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
                sessions={sessions}
                activeId={activeId}
                activeIdRef={activeIdRef}
                setSessionState={setSessionState}
                view={view}
                setView={setView}
                canvasPrompts={canvasPrompts}
                setCanvasPrompts={setCanvasPrompts}
                imageMode={imageMode}
                setConversationKey={setConversationKey}
                settingsOpen={settingsOpen}
                setSettingsOpen={setSettingsOpen}
                attributionEnabled={attributionEnabled}
                setAttributionEnabled={setAttributionEnabled}
                attributionFilter={attributionFilter}
                setAttributionFilter={setAttributionFilter}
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
                onToggleSidebarCollapse={() => {
                  zenRestoreRef.current = null
                  setSidebarCollapsed((prev) => !prev)
                }}
                rightCollapsed={rightCollapsed}
                setRightCollapsed={setRightCollapsed}
                narrowViewport={narrowViewport}
                rightTab={rightTab}
                openRightTab={openRightTab}
                navSurface={navSurface}
                setNavSurface={setNavSurface}
                zenMode={zenMode}
                onToggleZenMode={handleToggleZenMode}
                onOpenClearAllConfirm={() => setConfirmClearAllOpen(true)}
                onMentionedIdsChange={handleMentionedIdsChange}
                onImportCanvasFile={(file) => void handleImportCanvasFile(file)}
                onNotify={setAppToast}
                viewportFitRequest={viewportFitRequest}
                onRequestViewportFit={handleRequestViewportFit}
                onViewportFitHandled={handleViewportFitHandled}
                saveStatus={saveStatus}
                onRetrySave={retrySave}
                onSavePromptQueue={savePromptQueue}
                onOpenProviderSettings={openProviderSettings}
                autoSyncRemotePersistence={autoSyncProviderSettings}
                remoteKnownIdsRef={remoteKnownIdsRef}
                contextWindow={
                  resolveAgentMode(agentMode, activeRuntime.runtimeProvider !== undefined) ===
                  'real'
                    ? activeRuntime.contextWindow
                    : undefined
                }
              />
            </ActiveHarnessProvider>
          </PersistentSidebarLayout>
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
            if (!enabled) setAttributionFilter(null)
          }}
          collabEnabled={collabStatus.mode === 'collab'}
          onCollabToggle={(enabled) => handleCollabModeChange(enabled ? 'collab' : 'standalone')}
          collabStatusText={
            collabStatus.mode === 'standalone'
              ? '当前为单机模式；开启后可通过房间链接多人实时同步画布'
              : collabStatus.state === 'connected'
                ? `房间已连接 · 当前 ${collabStatus.peers.length} 人在线`
                : collabStatus.state === 'connecting'
                  ? '正在连接协同中继服务…'
                  : (collabStatus.lastError ?? '协同连接未就绪，已自动降级单机编辑')
          }
          theme={workbenchPrefs.theme}
          onThemeChange={(theme) => updateWorkbenchPrefs({ theme })}
          activePresetId={activePreset.id}
          onSelectPreset={handleSelectPreset}
          thinkingEffort={workbenchPrefs.thinkingEffort}
          onThinkingEffortChange={(thinkingEffort) => updateWorkbenchPrefs({ thinkingEffort })}
          extraModelsByProvider={workbenchPrefs.extraModelsByProvider}
          onExtraModelsChange={handleExtraModelsChange}
          customModel={workbenchPrefs.customModel}
          onCustomModelChange={(customModel) => updateWorkbenchPrefs({ customModel })}
          userName={workbenchPrefs.userName}
          onUserNameChange={(userName) => updateWorkbenchPrefs({ userName })}
          onClearAllCanvas={() => setConfirmClearAllOpen(true)}
          canvasCount={sessions.length}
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
            <p>
              列表中的所有画布、对话记录和 Agent
              历史都会从本机及已连接的数据库删除，这个操作不能撤销。
            </p>
          </ConfirmDialog>
        )}
      </div>
    </TooltipProvider>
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
  readonly sessions: CanvasSessionState['sessions']
  readonly activeId: string
  readonly activeIdRef: { current: string }
  readonly setSessionState: React.Dispatch<React.SetStateAction<CanvasSessionState>>
  readonly view: 'feed' | 'canvas'
  readonly setView: React.Dispatch<React.SetStateAction<'feed' | 'canvas'>>
  readonly canvasPrompts: readonly CanvasPrompt[]
  readonly setCanvasPrompts: React.Dispatch<React.SetStateAction<readonly CanvasPrompt[]>>
  readonly imageMode: 'native' | 'local'
  readonly setConversationKey: React.Dispatch<React.SetStateAction<number>>
  readonly settingsOpen: boolean
  readonly setSettingsOpen: React.Dispatch<React.SetStateAction<boolean>>
  readonly attributionEnabled: boolean
  readonly setAttributionEnabled: React.Dispatch<React.SetStateAction<boolean>>
  /** 关闭透镜时通知 App 层清空聚光筛选态 */
  readonly attributionFilter: AttributionKind | null
  readonly setAttributionFilter: React.Dispatch<React.SetStateAction<AttributionKind | null>>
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
  readonly zenMode: boolean
  readonly onToggleZenMode: (
    force?: boolean,
    options?: { readonly openRightDrawerOnly?: boolean },
  ) => void
  readonly onOpenClearAllConfirm: () => void
  readonly onMentionedIdsChange: (ids: readonly string[]) => void
  readonly onImportCanvasFile: (file: File) => void
  /** 向 App 层的全局两态轻提示上报操作结果(导出成功 / 失败) */
  readonly onNotify: (toast: AppToast) => void
  /** 演示画布加载后的「适应」请求(序号,0 表示没有待处理的请求) */
  readonly viewportFitRequest: number
  /** 请求工作台在下一帧内容提交后按内容适配视口 */
  readonly onRequestViewportFit: () => void
  /** 工作台处理完(或放弃)一次「适应」请求后回报,App 层据此销掉这次请求 */
  readonly onViewportFitHandled: () => void
  /** 真实的保存状态(issue #159): 顶栏照它显示, Ctrl+S 的提示也跟着它走 */
  readonly saveStatus: SaveStatus
  /** 把最新的画布、会话列表与待发送队列重新写一遍, 返回重试之后的保存状态 */
  readonly onRetrySave: () => SaveStatus
  /** 切换或新建画布前把当前画布的待发送队列落盘, 结果并入保存状态 */
  readonly onSavePromptQueue: (canvasId: string, prompts: readonly CanvasPrompt[]) => void
  /** 错误气泡「打开设置」:打开设置抽屉并定位到供应商配置(issue #165) */
  readonly onOpenProviderSettings?: () => void
  /** 当前真实模型上下文窗口大小（Mock 模式为 undefined），供画布上下文光圈与 Harness 同源计算（#198） */
  readonly contextWindow?: number
  /** 是否允许与服务端 SQLite 同步删除与复制操作（单测默认关闭） */
  readonly autoSyncRemotePersistence?: boolean
  /** 已知存在于远端 SQLite 的会话 ID 集合，供空草稿清理避免 404 或误删 */
  readonly remoteKnownIdsRef: { readonly current: Set<string> }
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
  sessions,
  activeId,
  activeIdRef,
  setSessionState,
  view,
  setView,
  canvasPrompts,
  setCanvasPrompts,
  imageMode,
  setConversationKey,
  settingsOpen,
  setSettingsOpen,
  attributionEnabled,
  setAttributionEnabled,
  attributionFilter,
  setAttributionFilter,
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
  zenMode,
  onToggleZenMode,
  onOpenClearAllConfirm,
  onMentionedIdsChange,
  onImportCanvasFile,
  onNotify,
  viewportFitRequest,
  onRequestViewportFit,
  onViewportFitHandled,
  saveStatus,
  onRetrySave,
  onSavePromptQueue,
  onOpenProviderSettings,
  contextWindow,
  autoSyncRemotePersistence = false,
  remoteKnownIdsRef,
}: WorkspaceShellProps) {
  const { harness, basePanelDeps } = useContext(HarnessContext)!
  const activeSession = sessions.find((s) => s.id === activeId) ?? sessions[0]
  const snapshot = useCanvasSnapshot(store)

  const activeCanvasId = activeSession?.id ?? 'default'
  const [launcherDismissedByCanvas, setLauncherDismissedByCanvas] = useState<
    Readonly<Record<string, boolean>>
  >({})
  const dismissLauncher = useCallback(() => {
    setLauncherDismissedByCanvas((prev) =>
      prev[activeCanvasId] ? prev : { ...prev, [activeCanvasId]: true },
    )
  }, [activeCanvasId])
  const rightAgentOpen = view === 'canvas' && !rightCollapsed && rightTab === 'agent'
  // 在按钮抢走焦点前保存选区，仅在输入面板发生切换时迁移。
  const selection = useRef<{ node: HTMLTextAreaElement; start: number; end: number } | null>(null)
  useLayoutEffect(() => {
    const remember = (event: Event) => {
      const node = document.activeElement
      if (node instanceof HTMLTextAreaElement && node.matches('[data-agent-input]')) {
        selection.current = { node, start: node.selectionStart, end: node.selectionEnd }
        return
      }
      // 全屏对话需要先打开「更多」再选择菜单项，保留中间一步的选区。
      if (
        event.type === 'selectionchange' ||
        (event.target instanceof Element && event.target.closest('.canvas-more-popover'))
      )
        return
      selection.current = null
    }
    document.addEventListener('pointerdown', remember, true)
    document.addEventListener('keydown', remember, true)
    document.addEventListener('selectionchange', remember)
    return () => {
      document.removeEventListener('pointerdown', remember, true)
      document.removeEventListener('keydown', remember, true)
      document.removeEventListener('selectionchange', remember)
    }
  }, [])
  useLayoutEffect(() => {
    const saved = selection.current
    selection.current = null
    if (!saved || hasOpenModal()) return
    const input = document.querySelector<HTMLTextAreaElement>(
      rightAgentOpen ? '.agent-sidebar-panel [data-agent-input]' : 'textarea[data-agent-input]',
    )
    if (input && input !== saved.node) {
      input.focus({ preventScroll: true })
      input.setSelectionRange(saved.start, saved.end)
    }
  }, [view, rightAgentOpen])
  const focusDrawerOnOpen = useRef(false)
  useEffect(() => {
    if (rightAgentOpen && focusDrawerOnOpen.current) {
      focusDrawerOnOpen.current = false
      document
        .querySelector<HTMLTextAreaElement>('.agent-sidebar-panel [data-agent-input]')
        ?.focus()
    }
  }, [rightAgentOpen])
  const drawerAgentShowsLiveStatus = rightAgentOpen
  const activeActorId =
    collabStatus.mode === 'collab' ? collabStatus.self.actorId : LOCAL_USER_ACTOR_ID
  const { undo, redo, canUndo, canRedo, previewEpisodesRevert, revertEpisodes, revertedEpisodes } =
    useCanvasUndo(store, activeSession?.id, activeActorId)

  // 尚未定稿的元素：用户刚手工新建、还没来得及输入文字，暂不参与体检判定（只存在于内存中）
  const draftLedger = useMemo(() => new DraftElementLedger(), [])
  const [draftElementIds, setDraftElementIds] = useState<readonly string[]>([])
  const [docActivityVersion, setDocActivityVersion] = useState(0)
  const [dismissedHealthSignature, setDismissedHealthSignature] = useState<string | null>(null)

  // 原地改动回执状态（issue #193 / #235 / #238）：每轮完成后展示，3s 描边淡出，下次画布操作或新轮次收起
  const [activeReceipt, setActiveReceipt] = useState<ChangeReceiptData | null>(null)
  const [hoveredReceiptDeletedBox, setHoveredReceiptDeletedBox] =
    useState<DeletedElementBox | null>(null)
  const [focusedEpisode, setFocusedEpisode] = useState<{
    readonly episode: string
    readonly nonce: number
  } | null>(null)
  const preTurnDocumentRef = useRef<CanvasDocument | null>(null)
  const prevBusyRef = useRef(false)
  const glowTimerRef = useRef<number | null>(null)
  const receiptTimerRef = useRef<number | null>(null)
  const latestHarnessTurnRef = useRef({
    lastCompletedTurn: harness.lastCompletedTurn,
    records: harness.records,
  })
  useEffect(() => {
    latestHarnessTurnRef.current = {
      lastCompletedTurn: harness.lastCompletedTurn,
      records: harness.records,
    }
  }, [harness.lastCompletedTurn, harness.records])

  const clearGlowTimer = useCallback(() => {
    if (glowTimerRef.current !== null) {
      window.clearTimeout(glowTimerRef.current)
      glowTimerRef.current = null
    }
  }, [])

  const clearReceiptTimer = useCallback(() => {
    if (receiptTimerRef.current !== null) {
      window.clearTimeout(receiptTimerRef.current)
      receiptTimerRef.current = null
    }
  }, [])

  useEffect(
    () => () => {
      clearGlowTimer()
      clearReceiptTimer()
    },
    [clearGlowTimer, clearReceiptTimer],
  )

  // 事务应用后同步台账；切换或重置画布、或本地用户新编辑时收起原地回执
  useEffect(() => {
    return store.subscribe((snap, event) => {
      if (event.type === 'reset') {
        draftLedger.clear()
        clearGlowTimer()
        clearReceiptTimer()
        setHoveredReceiptDeletedBox(null)
        setActiveReceipt(null)
        setDismissedHealthSignature(null)
        setDocActivityVersion((v) => v + 1)
      } else if (event.type === 'transaction_applied' && event.transaction !== undefined) {
        if (event.transaction.origin === 'user') {
          clearReceiptTimer()
          clearGlowTimer()
          setHoveredReceiptDeletedBox(null)
          setActiveReceipt(null)
        }
        draftLedger.applyTransaction(event.transaction, snap.document)
        setDocActivityVersion((v) => v + 1)
      } else {
        return
      }
      const nextIds = draftLedger.getDraftIds(snap.document)
      setDraftElementIds((prev) =>
        prev.length === nextIds.length && prev.every((id, i) => id === nextIds[i]) ? prev : nextIds,
      )
    })
  }, [clearGlowTimer, clearReceiptTimer, draftLedger, store])

  const [rightWidth, setRightWidth] = useState(356)
  // 归因透镜的瞬态高亮(issue #195):悬停轮次 / 协作者时只改渲染层,不写 Store
  const [transientHighlight, setTransientHighlight] = useState<TransientHighlight | null>(null)
  const [canvasMoreOpen, setCanvasMoreOpen] = useState(false)
  const [themePickerOpen, setThemePickerOpen] = useState(false)
  const [auditElementFilter, setAuditElementFilter] = useState<string | null>(null)
  const [commandOpen, setCommandOpen] = useState(false)
  const [activeCreateTool, setActiveCreateTool] = useState<CanvasToolMode>('select')
  const [editingTitle, setEditingTitle] = useState(false)
  const [titleDraft, setTitleDraft] = useState('')
  const [confirmCloseCanvasOpen, setConfirmCloseCanvasOpen] = useState(false)
  // 左侧列表菜单里待删除的画布(issue #154):非 null 时显示删除确认弹窗
  const [deleteCanvasId, setDeleteCanvasId] = useState<string | null>(null)
  // 运行中切换画布二次确认：保留当前画布、停止并保留改动、或停止并撤回本轮
  const [pendingBusySwitch, setPendingBusySwitch] = useState<{
    readonly label: string
    readonly run: () => void
    readonly turnId: string | null
    readonly episode: string | null
  } | null>(null)
  const [workbenchToast, setWorkbenchToast] = useState<{
    readonly text: string
    readonly actionLabel?: string
    readonly onAction?: () => void
  } | null>(null)
  const [manualScale, setManualScale] = useState<number | null>(null)
  const [panOffset, setPanOffset] = useState<Point>({ x: 0, y: 0 })
  const manualViewRef = useRef(false)
  const [pendingFit, setPendingFit] = useState<'first' | 'check' | null>(null)
  const [spacePressed, setSpacePressed] = useState(false)
  const [isPanning, setIsPanning] = useState(false)
  const [exportMenuOpen, setExportMenuOpen] = useState(false)
  const [mermaidStudioOpen, setMermaidStudioOpen] = useState(false)
  const [templateGalleryOpen, setTemplateGalleryOpen] = useState(false)
  // 导出菜单底部「开发者」分组：默认收起，故障复现包等开发用入口收在这里
  const [exportDeveloperOpen, setExportDeveloperOpen] = useState(false)
  // 导出是否保留归因角标（issue #161）：独立的本地偏好，默认关闭，不与顶栏「归因透镜」显示联动
  const [exportIncludeBadge, setExportIncludeBadge] = useState(loadExportIncludeBadge)
  const [exportLayout, setExportLayout] = useState(loadExportLayout)
  const [collabMenuOpen, setCollabMenuOpen] = useState(false)
  const [copiedShareLink, setCopiedShareLink] = useState(false)
  const [shortcutsHelpOpen, setShortcutsHelpOpen] = useState(false)
  // 指向帮助入口的一次性提示:本地偏好里没有「已看过」记录时才出现(issue #157)
  const [shortcutsHintVisible, setShortcutsHintVisible] = useState(
    () => Object.keys(snapshot.document.elements).length === 0 && !loadShortcutsHintSeen(),
  )
  // 「最近画布」列表按更新时间由新到旧展示;关闭 / 删除后的去向也按这个顺序取「剩余画布里的第一个」
  const recentSessions = sortCanvasSessionsByRecency(sessions)
  const deleteCanvasTarget =
    deleteCanvasId === null ? undefined : sessions.find((session) => session.id === deleteCanvasId)

  const [editorPoint, setEditorPoint] = useState<Point | null>(null)
  const [editorCleared, setEditorCleared] = useState(false)
  const editingInline = editorPoint !== null && !editorCleared
  const [editorTargetId, setEditorTargetId] = useState<string | null>(null)
  const [editorInitialText, setEditorInitialText] = useState('')
  const [editorSize, setEditorSize] = useState<{ width: number; height: number } | undefined>()
  const [editorAlign, setEditorAlign] = useState<'left' | 'center' | 'right'>('left')
  const [editorFontSize, setEditorFontSize] = useState(14)
  const [editorAllowEmpty, setEditorAllowEmpty] = useState(false)

  const [contextMenu, setContextMenu] = useState<{
    readonly x: number
    readonly y: number
    readonly canvasPoint: Point
    readonly targetElementId: string | null
  } | null>(null)
  const frameRef = useRef<HTMLDivElement>(null)
  const motionTimer = useRef<number | undefined>(undefined)
  const stopMotion = useCallback(() => {
    window.clearTimeout(motionTimer.current)
    frameRef.current?.classList.remove('is-smooth-zoom')
  }, [])
  const startMotion = useCallback(() => {
    stopMotion()
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    frameRef.current?.classList.add('is-smooth-zoom')
    motionTimer.current = window.setTimeout(stopMotion, 180)
  }, [stopMotion])
  useEffect(() => stopMotion, [stopMotion, view])
  const panRafRef = useRef<number | null>(null)
  const pendingPanRef = useRef<Point | null>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  // 确认弹窗关闭后的焦点归还目标:菜单项随菜单卸载,焦点回到菜单入口而非已消失的菜单项
  const canvasMoreBtnRef = useRef<HTMLButtonElement>(null)
  const commandPaletteBtnRef = useRef<HTMLButtonElement>(null)
  // 快捷键帮助面板关闭后的焦点归还目标:经命令面板或按 `?` 打开时,原焦点元素已不在文档中
  const shortcutsHelpBtnRef = useRef<HTMLButtonElement>(null)
  const canvasSvgRef = useRef<SVGSVGElement | null>(null)
  const panStartRef = useRef<{
    clientX: number
    clientY: number
    origin: Point
    limits: PanLimits
  } | null>(null)
  const clipboardRef = useRef<{
    readonly nodes: readonly CanvasElement[]
    readonly connectors: readonly ConnectorElement[]
  } | null>(null)

  const elements = Object.values(snapshot.document.elements)
  // 画布扩张、视口适应与滚轮平移共享同一份内容范围（含绕行连线及标签）。
  const layoutElements = useLayoutElements(snapshot.document.elements)
  const fitTarget = useMemo(() => buildFitTarget(Object.values(layoutElements)), [layoutElements])
  const contentBox = fitTarget?.bounds ?? null
  // 首次渲染时独立文档缓存可能为空，会话随后才写入 store。按选中会话决定是否进入适配。
  const [fitContentActive, setFitContentActive] = useState(() =>
    Object.values(activeSession?.document.elements ?? snapshot.document.elements).some(
      (element) => element.type !== 'scene',
    ),
  )
  const canvasSurface = useMemo(() => canvasSurfaceFromBox(contentBox), [contentBox])
  const [stagePointerActive, setStagePointerActive] = useState(false)
  const stagePointerActiveRef = useRef(false)
  const { waitingForClick, finishClick } = useCanvasClickGuard(stageRef)
  const fitPaused = stagePointerActive || editingInline || waitingForClick
  // 画板以顶部中心缩放。扩张画幅也会移动原有节点，手势和编辑期间只固定显示用的画幅。
  const [heldSurface, setHeldSurface] = useState<BoundingBox | null>(null)
  if (fitPaused !== (heldSurface !== null)) setHeldSurface(fitPaused ? canvasSurface : null)
  const frameSurface = heldSurface ?? canvasSurface
  // 默认自动缩放始终以标准首屏画幅为基准：画布表面向外扩张时不突然改变当前缩放比例，由「适应」或视野跟随平滑响应
  const autoFitScale = useCanvasScale(
    stageRef,
    CANVAS_WIDTH,
    CANVAS_HEIGHT,
    view === 'canvas' && (!fitPaused || manualScale !== null),
  )
  const effectiveScale = manualScale ?? autoFitScale
  const needsStageLayout =
    view === 'canvas' &&
    (elements.length > 0 ||
      (activeReceipt !== null && !harness.busy) ||
      harness.pendingApproval !== null)
  const stageLayout = useStageLayoutSnapshot(
    stageRef,
    needsStageLayout,
    `${rightCollapsed}-${rightWidth}-${activeReceipt?.episode ?? ''}-${harness.pendingApproval?.call.callId ?? ''}-${frameSurface.x}-${frameSurface.y}-${frameSurface.width}-${frameSurface.height}`,
  )
  const mapViewport =
    stageLayout && buildSpawnViewport({ ...stageLayout, pan: panOffset, scale: effectiveScale })
  const showReceipt =
    view === 'canvas' && activeReceipt !== null && !harness.busy && harness.pendingApproval === null
  const receiptProjection =
    showReceipt && activeReceipt !== null
      ? projectCanvasBoxFromLayout(stageLayout, panOffset, effectiveScale, activeReceipt.unionBox)
      : null
  // 语义缩放(issue #200):离散三档字符串,同档连续缩放不触发文字层重算
  const canvasLod = useMemo(() => resolveLod(effectiveScale), [effectiveScale])

  const visibleElements = elements.filter((el) => el.type !== 'scene')
  const elementCount = elements.length

  // 捕获每轮开始前快照并在轮次结束时生成原地改动回执（issue #193）
  useEffect(() => {
    const wasBusy = prevBusyRef.current
    prevBusyRef.current = harness.busy
    if (!wasBusy && harness.busy) {
      manualViewRef.current = panStartRef.current !== null
      preTurnDocumentRef.current = store.getDocument()
      clearGlowTimer()
      clearReceiptTimer()
      receiptTimerRef.current = window.setTimeout(() => {
        receiptTimerRef.current = null
        if (prevBusyRef.current) {
          setPendingFit(null)
          setHoveredReceiptDeletedBox(null)
          setActiveReceipt(null)
        }
      }, 0)
      return
    }
    if (!wasBusy || harness.busy) return

    clearReceiptTimer()
    receiptTimerRef.current = window.setTimeout(() => {
      receiptTimerRef.current = null
      if (prevBusyRef.current) return
      const { lastCompletedTurn, records } = latestHarnessTurnRef.current
      const completedEpisode = lastCompletedTurn?.episode
      if (completedEpisode === undefined) {
        preTurnDocumentRef.current = null
        return
      }

      const epRecords = records.filter(
        (r) => r.episode === completedEpisode && r.status === 'success' && r.result?.ok,
      )
      const affectedIds = [
        ...new Set(epRecords.flatMap((r) => (r.result?.ok ? r.result.affectedIds : []))),
      ]
      const preDoc = preTurnDocumentRef.current
      const preElements = preDoc?.elements ?? {}
      preTurnDocumentRef.current = null
      if (affectedIds.length === 0) return

      const liveDoc = store.getDocument()
      const liveElements = liveDoc.elements
      const createdIds: string[] = []
      const updatedIds: string[] = []
      const deletedIds: string[] = []
      const deletedBoxes: DeletedElementBox[] = []
      const deletedBoxMap = new Map<string, DeletedElementBox>()
      const boxes: BoundingBox[] = []

      for (const id of affectedIds) {
        const before = preElements[id]
        const after = liveElements[id]
        if (before === undefined && after !== undefined) {
          createdIds.push(id)
        } else if (before !== undefined && after !== undefined) {
          updatedIds.push(id)
        } else if (before !== undefined && after === undefined) {
          deletedIds.push(id)
          if (before.type !== 'connector' && before.type !== 'scene') {
            const box: DeletedElementBox = {
              id,
              x: before.position.x,
              y: before.position.y,
              width: before.size.width,
              height: before.size.height,
            }
            deletedBoxes.push(box)
            deletedBoxMap.set(id, box)
            boxes.push(box)
          }
        }
        if (after !== undefined && after.type !== 'connector' && after.type !== 'scene') {
          boxes.push({
            x: after.position.x,
            y: after.position.y,
            width: after.size.width,
            height: after.size.height,
          })
        }
      }

      const liveIds = [...createdIds, ...updatedIds]
      const liveLabels = liveIds.length > 0 ? describeElements(liveDoc, liveIds) : []
      const liveLabelMap = new Map(liveIds.map((id, idx) => [id, liveLabels[idx]!]))
      const deletedLabels =
        deletedIds.length > 0 && preDoc !== null
          ? describeElements(preDoc, deletedIds)
          : deletedIds.map((_, idx) => `已删除元素 ${idx + 1}`)
      const deletedLabelMap = new Map(deletedIds.map((id, idx) => [id, deletedLabels[idx]!]))

      const reviewItems: ChangeReceiptReviewItem[] = [
        ...createdIds.map((id, idx) => ({
          id,
          label: liveLabelMap.get(id) ?? `新增元素 ${idx + 1}`,
          kind: 'created' as const,
        })),
        ...updatedIds.map((id, idx) => ({
          id,
          label: liveLabelMap.get(id) ?? `修改元素 ${idx + 1}`,
          kind: 'updated' as const,
        })),
        ...deletedIds.map((id, idx) => {
          const deletedBox = deletedBoxMap.get(id)
          return {
            id,
            label: deletedLabelMap.get(id) ?? `已删除元素 ${idx + 1}`,
            kind: 'deleted' as const,
            ...(deletedBox !== undefined ? { deletedBox } : {}),
          }
        }),
      ]

      const unionBox = boxes.length > 0 ? unionBoxes(boxes) : null
      if (!manualViewRef.current && liveIds.length > 0) {
        setPendingFit(Object.keys(preElements).length === 0 ? 'first' : 'check')
      }
      clearGlowTimer()
      setHoveredReceiptDeletedBox(null)
      setActiveReceipt({
        episode: completedEpisode,
        affectedIds,
        createdIds,
        updatedIds,
        deletedBoxes,
        reviewItems,
        unionBox,
        glowActive: true,
      })
      glowTimerRef.current = window.setTimeout(() => {
        glowTimerRef.current = null
        setActiveReceipt((prev) => (prev === null ? null : { ...prev, glowActive: false }))
      }, 3000)
    }, 0)
  }, [clearGlowTimer, clearReceiptTimer, harness.busy, store])

  // 批量删除挂起时仅接管空白区域的 Enter，不能把「取消」按钮的键盘操作变成批准。
  useEffect(() => {
    if (view !== 'canvas' || harness.pendingApproval === null) return
    const isEditableTarget = (target: EventTarget | null): boolean =>
      target instanceof Element &&
      Boolean(
        target.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]') ||
        (target as HTMLElement).isContentEditable,
      )
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || hasOpenModal() || isEditableTarget(event.target)) return
      if (event.key === 'Enter' && (event.repeat || event.isComposing || event.keyCode === 229)) {
        event.preventDefault()
        return
      }
      if (event.isComposing || event.keyCode === 229) return
      if (event.key === 'Enter') {
        if (
          hasKeyboardAction(event.target) ||
          event.metaKey ||
          event.ctrlKey ||
          event.altKey ||
          event.shiftKey
        )
          return
        event.preventDefault()
        event.stopPropagation()
        harness.approvePendingTool()
        return
      }
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopImmediatePropagation()
        event.stopPropagation()
        harness.rejectPendingTool('用户取消批量删除')
      }
    }
    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [harness, view])

  // 允许到达的内容区域: 默认画板与全部真实元素的并集(用于滚轮平移边界，到头时不把内容整块移丢)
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
  const resetContentFit = useContentFit(
    stageRef,
    fitTarget,
    fitContentActive && fitTarget !== null && view === 'canvas' && pendingFit === null,
    fitPaused || harness.busy,
    applyContentFit,
  )

  /** 用户主动缩放 / 平移视图后退出内容适配态(缩放与平移已是当前值, 视图不会跳动) */
  const leaveContentFit = useCallback(() => {
    finishClick()
    resetContentFit()
    manualViewRef.current = true
    setPendingFit(null)
    setFitContentActive(false)
  }, [finishClick, resetContentFit])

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

  // 在回执挂载后检查全部节点和连线。拖动或正在编辑时，等操作结束再读取最新内容。
  useEffect(() => {
    if (!pendingFit || harness.busy || fitPaused || view !== 'canvas') return
    const apply = () => {
      if (manualViewRef.current || stagePointerActiveRef.current || isEditableDraftActive()) return
      const stage = stageRef.current
      const layout = measureStageLayout(stage)
      if (!stage || !layout) return
      setPendingFit(null)
      if (!fitTarget) return
      const transform = { pan: panOffset, scale: effectiveScale }
      const visibleBounds =
        resolveLod(effectiveScale) === 'far' ? fitTarget.farBounds : fitTarget.bounds
      if (
        pendingFit === 'first' ||
        !isContentVisible(layout, transform, visibleBounds, measureFitArea(stage), FIT_MARGIN)
      ) {
        startMotion()
        setFitContentActive(true)
      }
    }
    const frame = window.requestAnimationFrame(apply)
    // React 受控输入被程序清空时不派发 input 事件(如按 Enter 提交), 所以同时轮询草稿状态
    document.addEventListener('input', apply, true)
    document.addEventListener('change', apply, true)
    document.addEventListener('focusout', apply, true)
    const timer = window.setInterval(apply, 250)
    return () => {
      window.cancelAnimationFrame(frame)
      document.removeEventListener('input', apply, true)
      document.removeEventListener('change', apply, true)
      document.removeEventListener('focusout', apply, true)
      window.clearInterval(timer)
    }
  }, [pendingFit, harness.busy, fitPaused, view, fitTarget, effectiveScale, panOffset, startMotion])

  // 元素的用户可读名称（元素 ID → 名称）：类型 + 名称，同名或无标题时以画布方位与序号区分。
  // 图层列表、@ 提及选择器、命令面板与操作日志统一用它指代元素，界面不再出现元素 ID。
  const elementLabels = useMemo(() => {
    const ids = Object.keys(snapshot.document.elements)
    const names = describeElements(snapshot.document, ids)
    return Object.fromEntries(ids.map((id, index) => [id, names[index]!]))
  }, [snapshot.document])

  const mentionableElements = useMemo<readonly MentionedElementRef[]>(
    () =>
      Object.values(snapshot.document.elements).map((el) => ({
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

  // hover 与 focus 分居两个来源槽:焦点仍停留在卡片时鼠标离开不应清掉高亮
  const transientSourcesRef = useRef<{
    hover: TransientHighlight | null
    focus: TransientHighlight | null
  }>({ hover: null, focus: null })
  const applyTransientSources = useCallback(() => {
    const { hover, focus } = transientSourcesRef.current
    const active = focus ?? hover
    setTransientHighlight(active !== null && active.ids.length > 0 ? active : null)
  }, [])
  /** 抽屉 / 浮层 / 视图等悬停来源消失时统一清空两个来源槽 */
  const clearTransientHighlight = useCallback(() => {
    transientSourcesRef.current = { hover: null, focus: null }
    setTransientHighlight(null)
  }, [])
  const setHoverHighlight = useCallback(
    (highlight: TransientHighlight | null) => {
      transientSourcesRef.current.hover =
        highlight !== null && highlight.ids.length > 0 ? highlight : null
      applyTransientSources()
    },
    [applyTransientSources],
  )
  const setFocusHighlight = useCallback(
    (highlight: TransientHighlight | null) => {
      transientSourcesRef.current.focus =
        highlight !== null && highlight.ids.length > 0 ? highlight : null
      applyTransientSources()
    },
    [applyTransientSources],
  )
  /** 鼠标离开只清 hover 槽,键盘仍持有的 focus 高亮不被误清 */
  const clearHoverHighlight = useCallback(() => setHoverHighlight(null), [setHoverHighlight])
  /** 失焦只清 focus 槽,鼠标仍悬停的 hover 高亮继续生效 */
  const clearFocusHighlight = useCallback(() => setFocusHighlight(null), [setFocusHighlight])

  // 命令面板切标签 / 专注模式隐藏抽屉 / 协同浮层关闭 / 切换视图时不会派发 mouseleave,由依赖变化统一清理
  const transientSourceKey = `${rightCollapsed}|${rightTab}|${view}|${zenMode}|${collabMenuOpen}|${collabStatus.mode}|${collabStatus.peers.length}`
  const previousTransientSourceKey = useRef(transientSourceKey)
  useEffect(() => {
    if (previousTransientSourceKey.current === transientSourceKey) return
    previousTransientSourceKey.current = transientSourceKey
    clearTransientHighlight()
  }, [transientSourceKey, clearTransientHighlight])

  /** 执行记录轮次悬停:按轮次归因类别上报受影响元素集合,离开时清空(issue #195) */
  const handleTransientHighlight = useCallback(
    (highlight: TransientHighlight) => setHoverHighlight(highlight),
    [setHoverHighlight],
  )
  const handleTransientFocus = useCallback(
    (highlight: TransientHighlight) => setFocusHighlight(highlight),
    [setFocusHighlight],
  )

  /** 审计条目按自身 actorKind 决定瞬态高亮配色 */
  const handleAuditTransientHighlight = useCallback(
    (entry: AuditLogEntry) =>
      setHoverHighlight(
        entry.affectedIds.length === 0
          ? null
          : { ids: affectedIdsForAuditEntry(entry), origin: entry.actorKind },
      ),
    [setHoverHighlight],
  )
  const handleAuditTransientFocus = useCallback(
    (entry: AuditLogEntry) =>
      setFocusHighlight(
        entry.affectedIds.length === 0
          ? null
          : { ids: affectedIdsForAuditEntry(entry), origin: entry.actorKind },
      ),
    [setFocusHighlight],
  )

  /** 协作者头像 / 列表行:按 actorId 从最后有效归因派生其最近修改的元素 */
  const peerTransientHighlight = useCallback(
    (actorId: string): TransientHighlight | null => {
      const isLocal = actorId === LOCAL_USER_ACTOR_ID || actorId === selfPeer.actorId
      const actorIds = isLocal ? [LOCAL_USER_ACTOR_ID, selfPeer.actorId] : [actorId]
      const ids = elementIdsForActor(attributionSummary.byElementId, actorIds)
      return ids.length === 0 ? null : { ids, origin: isLocal ? 'user' : 'remote' }
    },
    [attributionSummary.byElementId, selfPeer.actorId],
  )
  const handlePeerTransientHighlight = useCallback(
    (actorId: string) => setHoverHighlight(peerTransientHighlight(actorId)),
    [peerTransientHighlight, setHoverHighlight],
  )
  const handlePeerTransientFocus = useCallback(
    (actorId: string) => setFocusHighlight(peerTransientHighlight(actorId)),
    [peerTransientHighlight, setFocusHighlight],
  )

  // 体检只对「已成形」的内容下结论：尚未定稿的手工新建元素暂不参与判定
  const healthReport = useMemo(
    () =>
      harness.busy
        ? { issues: [], score: 100 }
        : analyzeCanvasHealth(snapshot.document, { draftElementIds }),
    [snapshot.document, draftElementIds, harness.busy],
  )
  const healthProblemIds = useMemo(
    () => [...new Set(healthReport.issues.flatMap((issue) => issue.elementIds))].sort(),
    [healthReport.issues],
  )
  const healthIssueSignature = healthProblemIds.join(',')
  const healthPaused =
    view !== 'canvas' ||
    harness.busy ||
    harness.locked ||
    harness.pendingApproval !== null ||
    isPanning ||
    stagePointerActive ||
    editorPoint !== null
  const healthCapsuleSuppressed =
    healthPaused ||
    elementCount === 0 ||
    healthReport.issues.length === 0 ||
    (dismissedHealthSignature !== null && dismissedHealthSignature === healthIssueSignature)
  const hasBlankDraft = draftElementIds.some((id) => {
    const node = snapshot.document.elements[id]
    return node?.type === 'shape' && !node.text.trim()
  })
  const settleDrafts = useCallback(() => {
    if (store.getDocument() !== snapshot.document) return
    if (draftLedger.settleIdleShapes(snapshot.document)) {
      setDraftElementIds(draftLedger.getDraftIds(snapshot.document))
    }
  }, [draftLedger, snapshot.document, store])
  useIdle(3000, {
    activitySignal: docActivityVersion,
    paused: healthPaused || !hasBlankDraft,
    ignoreSelector: '[data-testid="health-capsule"]',
    onIdle: settleDrafts,
  })
  // 提示等待与创作宽限并行，定稿后直接显示体检结果。
  const healthIdle = useIdle(2500, {
    activitySignal: docActivityVersion,
    paused: healthPaused || (healthCapsuleSuppressed && !hasBlankDraft && !waitingForClick),
    ignoreSelector: '[data-testid="health-capsule"]',
    onIdle: finishClick,
  })

  const healthCapsuleVisible = !healthCapsuleSuppressed && healthIdle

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
      startMotion()
      setPanOffset(pan)
    },
    [effectiveScale, leaveContentFit, store, startMotion],
  )

  const centerViewportOnCanvasBox = useCallback(
    (target: BoundingBox) => {
      const stage = stageRef.current
      if (stage === null) return
      const layout = measureStageLayout(stage)
      if (layout === null) return
      const pan = centerViewportOnBox({
        source: { ...layout, pan: { x: 0, y: 0 }, scale: effectiveScale },
        target,
        occluders: collectStageOccluders(stage),
      })
      if (pan === null) return
      leaveContentFit()
      startMotion()
      setPanOffset(pan)
    },
    [effectiveScale, leaveContentFit, startMotion],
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
    if (!exportMenuOpen && !collabMenuOpen && !canvasMoreOpen && !themePickerOpen) {
      return
    }
    const closeAll = () => {
      setExportMenuOpen(false)
      setCollabMenuOpen(false)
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
  }, [exportMenuOpen, collabMenuOpen, canvasMoreOpen, themePickerOpen])

  /** 收起首次提示并记入本地偏好:之后不再出现 */
  const dismissShortcutsHint = useCallback(() => {
    setShortcutsHintVisible(false)
    saveShortcutsHintSeen()
  }, [])

  /** 打开快捷键帮助面板:先收起顶栏浮层;用户已经找到帮助入口,首次提示随之收起 */
  const openShortcutsHelp = useCallback(() => {
    setExportMenuOpen(false)
    setCollabMenuOpen(false)
    setThemePickerOpen(false)
    setCanvasMoreOpen(false)
    dismissShortcutsHint()
    setShortcutsHelpOpen(true)
  }, [dismissShortcutsHint])

  // 首次提示只在画布视图里出现;出现后到时自动消失,并同样记为已看过
  useEffect(() => {
    if (!shortcutsHintVisible || view !== 'canvas' || harness.pendingApproval !== null) return
    const timer = window.setTimeout(dismissShortcutsHint, SHORTCUTS_HINT_DURATION_MS)
    return () => window.clearTimeout(timer)
  }, [dismissShortcutsHint, shortcutsHintVisible, view, harness.pendingApproval])

  // Space 按住平移视口支持
  useEffect(() => {
    if (view !== 'canvas') return
    const isEditable = (target: EventTarget | null) =>
      target instanceof Element &&
      Boolean(target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]'))

    const onKeyDown = (event: KeyboardEvent) => {
      // 页面存在打开的模态弹窗时不处理画布快捷键(只看页面状态,不依赖焦点位置)
      if (hasOpenModal()) return
      if (event.code === 'Space' && !isEditable(event.target) && !hasKeyboardAction(event.target)) {
        event.preventDefault()
        if (!event.repeat) setSpacePressed(true)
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

  /** 拖出 Frame:位置 + sceneId 墓碑 + 句柄包围盒在同一条用户事务 */
  const handleSceneDetach = useCallback(
    ({ id, position, sceneId }: { id: string; position: Point; sceneId: string }) => {
      const elements = store.getDocument().elements
      const box = sceneChildrenBox(elements, sceneId, id)
      commitBatchUpdates([
        { elementId: id, patch: { position, sceneId: '' } },
        { elementId: sceneId, patch: { position: box.position, size: box.size } },
      ])
    },
    [commitBatchUpdates, store],
  )

  const handleDeleteSelected = useCallback(
    (ids: readonly string[]) => {
      if (ids.length === 0) return 0
      // 新建后立即撤销再按 Delete 时, 选中项可能已不在画板上: 只删除仍存在的元素, 并清掉失效选中
      const docElements = store.getDocument().elements
      const liveIds = ids.filter((id) => docElements[id] !== undefined)
      if (liveIds.length > 0) {
        store.applyTransaction(buildUserDeleteTransaction(liveIds, undefined, activeActorId))
        clearGlowTimer()
        setActiveReceipt(null)
      }
      store.setSelection([])
      store.clearTransientStates()
      // 仅计入本次主动删除的目标，排除级联删除的连线。
      return liveIds.length
    },
    [activeActorId, clearGlowTimer, store],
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
            x: el.position.x + 24,
            y: el.position.y + 24,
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
      if (toast.channel === 'workbench') setWorkbenchToast({ text: toast.text })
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
      if (view !== 'canvas') return
      // 抽屉收起会把焦点还给指令栏，仍允许切换专注模式，其余编辑快捷键交给输入框。
      const inComposer =
        event.target instanceof HTMLTextAreaElement && event.target.matches('[data-agent-input]')
      if (mod && event.shiftKey && key === 'f' && (inComposer || !isEditable(event.target))) {
        event.preventDefault()
        onToggleZenMode()
        return
      }
      if (isEditable(event.target)) return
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
              x: el.position.x + 24,
              y: el.position.y + 24,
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
      } else if (!mod && event.key === 'Escape' && activeCreateTool !== 'select') {
        setActiveCreateTool('select')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    activeCreateTool,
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
    const surfaceSize: Size = {
      width: Math.max(CANVAS_WIDTH, canvasSurface.x + canvasSurface.width),
      height: Math.max(CANVAS_HEIGHT, canvasSurface.y + canvasSurface.height),
    }
    const spawn = resolveElementSpawn({
      viewport: measureSpawnViewport(stageRef.current, panOffset, effectiveScale),
      canvasSize: surfaceSize,
      size,
      obstacles: collectSpawnObstacles(docElements),
      anchor: resolveSpawnAnchor(store.getSnapshot().selectedIds, docElements),
    })
    const element = build(spawn.position)
    commitDraftCreate([element])
    selectCreatedElement(element.id)
    if (spawn.panDelta.x !== 0 || spawn.panDelta.y !== 0) {
      leaveContentFit()
      startMotion()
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
    const clamped =
      point.x < 0 || point.y < 0
        ? { x: Math.round(point.x), y: Math.round(point.y) }
        : clampSpawnOrigin(point, size, {
            width: Math.max(CANVAS_WIDTH, canvasSurface.x + canvasSurface.width),
            height: Math.max(CANVAS_HEIGHT, canvasSurface.y + canvasSurface.height),
          })
    const element = build(clamped)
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
      spawnElementAtPoint((position) => buildTextElement(position, '文本'), DEFAULT_TEXT_SIZE, {
        x: Math.round(point.x - DEFAULT_TEXT_SIZE.width / 2),
        y: Math.round(point.y - DEFAULT_TEXT_SIZE.height / 2),
      })
      setActiveCreateTool('select')
    } else if (activeCreateTool !== 'select' && activeCreateTool !== 'pan') {
      spawnElementAtPoint(
        (position) => buildShapeElement(position, activeCreateTool),
        DEFAULT_SHAPE_SIZE,
        {
          x: Math.round(point.x - DEFAULT_SHAPE_SIZE.width / 2),
          y: Math.round(point.y - DEFAULT_SHAPE_SIZE.height / 2),
        },
      )
      setActiveCreateTool('select')
    }
  }

  const handleUseTemplate = (template: TemplateId) => {
    if (harness.busy || harness.locked || harness.pendingApproval !== null) return
    leaveContentFit()
    commitCreate(createTemplateElements(template, activePreset.canvas))
  }

  /** 破冰卡「打开示例：含逻辑漏洞的订单状态流」：以 origin 'user' 事务写入并复用逐帧视口适配链路（issue #192） */
  const handleOpenFlawedOrderSample = () => {
    if (harness.busy || harness.locked || harness.pendingApproval !== null) return
    leaveContentFit()
    commitCreate(createFlawedOrderFlowSample(activePreset.canvas))
    setManualScale(null)
    setPanOffset({ x: 0, y: 0 })
    onRequestViewportFit()
  }

  const resetEditorState = () => {
    setEditorPoint(null)
    setEditorCleared(false)
    setEditorTargetId(null)
    setEditorInitialText('')
    setEditorSize(undefined)
    setEditorAlign('left')
    setEditorFontSize(14)
    setEditorAllowEmpty(false)
  }

  const handleEditorCommit = (text: string) => {
    clearGlowTimer()
    setActiveReceipt(null)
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
    // 在远景与中景之间保留常用的 25% 档。
    if (
      (effectiveScale === 0.3 && delta < 0) ||
      (effectiveScale === 0.2 && delta > 0) ||
      effectiveScale === 0.25
    )
      delta /= 2
    const next = Math.min(
      MAX_VIEWPORT_SCALE,
      Math.max(MIN_VIEWPORT_SCALE, Math.round((effectiveScale + delta) * 20) / 20),
    )
    leaveContentFit()
    startMotion()
    const stage = stageRef.current
    if (stage && (panOffset.x !== 0 || panOffset.y !== 0)) {
      const layout = measureStageLayout(stage)
      if (layout) {
        const safe = resolveSafeArea(layout, collectStageOccluders(stage))
        const ratio = next / effectiveScale - 1
        setPanOffset({
          x:
            panOffset.x -
            (safe.x +
              safe.width / 2 -
              layout.canvasOrigin.x -
              layout.transformOrigin.x -
              panOffset.x) *
              ratio,
          y:
            panOffset.y -
            (safe.y +
              safe.height / 2 -
              layout.canvasOrigin.y -
              layout.transformOrigin.y -
              panOffset.y) *
              ratio,
        })
      }
    }
    setManualScale(next)
  }

  const handleResetHundred = () => {
    leaveContentFit()
    startMotion()
    const stage = stageRef.current
    const fit = stage && measureContentFit(stage, fitTarget, 1)
    setManualScale(1)
    setPanOffset(fit?.pan ?? { x: 0, y: 0 })
  }

  /**
   * 一键恢复可读缩放(issue #153): 用户主动缩放或按「适应」把视图缩到可读下限以下后,
   * 清掉手动缩放与平移、退出内容适配态, 回到不低于 50% 的自动适配缩放。
   */
  const handleRestoreReadableZoom = () => {
    startMotion()
    leaveContentFit()
    const stage = stageRef.current
    const layout = measureStageLayout(stage)
    if (layout && stage && contentBox) {
      const scale = Math.max(autoFitScale, READABLE_SCALE_FLOOR)
      const fit = fitViewportToContent({
        layout,
        contentBox,
        canvasSize: CANVAS_SIZE,
        minScale: scale,
        maxScale: scale,
        safeArea: measureFitArea(stage),
      })
      if (fit) {
        setManualScale(scale)
        setPanOffset(fit.pan)
        return
      }
    }
    setManualScale(null)
    setPanOffset({ x: 0, y: 0 })
  }

  /**
   * 从「更多画布操作」打开被收起的顶栏浮层(窄窗口, issue #153): 菜单收起、其余浮层关闭,
   * 再打开目标浮层; 浮层挂在「更多」按钮下方。
   */
  const openDetachedPopover = (open: () => void) => {
    setCanvasMoreOpen(false)
    setExportMenuOpen(false)
    setCollabMenuOpen(false)
    setThemePickerOpen(false)
    open()
  }

  // 空画布按画板适配，其余按可用区域居中显示全部内容。
  const handleFitViewport = () => {
    finishClick()
    resetContentFit()
    manualViewRef.current = true
    setPendingFit(null)
    const stage = stageRef.current
    const fit = stage === null ? null : measureContentFit(stage, fitTarget)
    const fitsContent = fit !== null
    setFitContentActive(fitsContent)
    startMotion()
    setManualScale(fitsContent ? fit.scale : null)
    setPanOffset(fitsContent ? fit.pan : { x: 0, y: 0 })
  }

  // 提交后把最新的「适应」闭包交给下面的 effect 使用(它随内容变化,不宜作为 effect 的依赖)
  const fitViewportRef = useRef(handleFitViewport)
  useEffect(() => {
    fitViewportRef.current = handleFitViewport
  })

  // 等待选区和工具条完成本次排版。已在安全区内时保留当前缩放与平移。
  const fitAfterLayout = () => {
    requestAnimationFrame(() => {
      const stage = stageRef.current
      if (!stage) return
      const safe = measureFitArea(stage)
      const outside = Array.from(stage.querySelectorAll('.canvas-frame [data-element-id]')).some(
        (el) => {
          const b = el.getBoundingClientRect()
          return (
            b.width > 0 &&
            (b.left < safe.x ||
              b.right > safe.x + safe.width ||
              b.top < safe.y ||
              b.bottom > safe.y + safe.height)
          )
        },
      )
      if (outside) fitViewportRef.current()
    })
  }

  /**
   * 演示画布加载后按内容适配一次(issue #151)。展示页打开期间工作台没有挂载,请求由 App 层记下、
   * 工作台挂载后再执行;舞台布局尚未就绪时逐帧重试,超过上限就放弃,不让这次请求留到之后突然生效。
   * 处理完(或放弃)即回报 App 层销掉请求,之后工作台重新挂载也不会再适配一次。
   */
  useEffect(() => {
    if (viewportFitRequest === 0 || view !== 'canvas') return
    let frame = 0
    let attempts = 0
    const run = () => {
      attempts += 1
      const laidOut = measureStageLayout(stageRef.current) !== null
      if (!laidOut && attempts < VIEWPORT_FIT_MAX_ATTEMPTS) {
        frame = window.requestAnimationFrame(run)
        return
      }
      if (laidOut) fitViewportRef.current()
      onViewportFitHandled()
    }
    frame = window.requestAnimationFrame(run)
    return () => window.cancelAnimationFrame(frame)
  }, [viewportFitRequest, view, onViewportFitHandled])

  const handleResetHundredRef = useRef(handleResetHundred)
  useEffect(() => {
    handleResetHundredRef.current = handleResetHundred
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
      stopMotion()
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

        // 按滚轮位移指数倍乘缩放，触控板微捏合与鼠标滚轮均平滑顺手
        const clampedDelta = Math.max(-120, Math.min(120, rawDy))
        const factor = Math.exp(
          -clampedDelta * (0.0025 + 0.0075 * Math.exp(-Math.abs(clampedDelta) / 4)),
        )
        const nextScale = Math.min(
          MAX_VIEWPORT_SCALE,
          Math.max(MIN_VIEWPORT_SCALE, Number((scaleNow * factor).toFixed(4))),
        )
        if (nextScale === scaleNow) return
        const layout = measureStageLayout(stage)
        if (layout) {
          const anchorX = layout.canvasOrigin.x + layout.transformOrigin.x + panNow.x
          const anchorY = layout.canvasOrigin.y + layout.transformOrigin.y + panNow.y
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

    const preventGesture = (event: Event) => event.preventDefault()
    stage.addEventListener('gesturestart', preventGesture, { passive: false })
    stage.addEventListener('gesturechange', preventGesture, { passive: false })
    stage.addEventListener('wheel', onNativeWheel, { passive: false })
    return () => {
      stage.removeEventListener('gesturestart', preventGesture)
      stage.removeEventListener('gesturechange', preventGesture)
      stage.removeEventListener('wheel', onNativeWheel)
      if (wheelRafId !== null) {
        window.cancelAnimationFrame(wheelRafId)
      }
    }
  }, [view, stopMotion])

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
      if (!docElements[element.fromId] || !docElements[element.toId]) return
      const { mid } = resolveConnectorPath(element, routeEdge(element, docElements))
      // 与已绘制的标签对齐。画板可向四周扩张，不能钳回初始 1200×800。
      const { x, y, width, height } = canvasSurface
      const label = element.text && connectorLabelBox(mid, element.text)
      const centerY = label ? label.y + label.height / 2 : mid.y
      const size = { width: Math.max(160, label ? label.width : 0), height: 38 }
      setEditorPoint({
        x: Math.min(Math.max(x + 8, mid.x - size.width / 2), x + width - size.width - 8),
        y: Math.min(Math.max(y + 8, centerY - size.height / 2), y + height - size.height - 8),
      })
      setEditorTargetId(id)
      setEditorInitialText(element.text ?? '')
      setEditorSize(size)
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
    const frameRect = frameRef.current?.getBoundingClientRect()
    const canvasPoint: Point =
      frameRect !== undefined && effectiveScale > 0
        ? {
            x: canvasSurface.x + Math.round((event.clientX - frameRect.left) / effectiveScale),
            y: canvasSurface.y + Math.round((event.clientY - frameRect.top) / effectiveScale),
          }
        : { x: Math.round(CANVAS_WIDTH / 2), y: Math.round(CANVAS_HEIGHT / 2) }
    const targetGroup =
      event.target instanceof Element ? event.target.closest('[data-element-id]') : null
    let targetElementId = targetGroup?.getAttribute('data-element-id') ?? null
    if (targetElementId === null && frameRect !== undefined && effectiveScale > 0) {
      // 覆盖层或选中外框挡住目标节点时，回退用画布几何坐标倒序命中顶层可见图形/文本/图片
      const candidates = Object.values(snapshot.document.elements)
      for (let idx = candidates.length - 1; idx >= 0; idx -= 1) {
        const el = candidates[idx]!
        if (el.type === 'scene' || el.type === 'connector') continue
        if (
          canvasPoint.x >= el.position.x &&
          canvasPoint.x <= el.position.x + el.size.width &&
          canvasPoint.y >= el.position.y &&
          canvasPoint.y <= el.position.y + el.size.height
        ) {
          targetElementId = el.id
          break
        }
      }
    }
    if (targetElementId !== null && !snapshot.selectedIds.includes(targetElementId)) {
      store.setSelection([targetElementId])
      store.setHighlight([])
      store.setFocus(null)
    }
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

    leaveContentFit()
    stopMotion()
    setIsPanning(true)
    panStartRef.current = {
      limits: measureWheelPanLimits(stageRef.current, effectiveScale, viewportRegion),
      clientX: event.clientX,
      clientY: event.clientY,
      origin: panOffset,
    }
  }

  const handleStagePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!isPanning || panStartRef.current === null) return
    const dx = event.clientX - panStartRef.current.clientX
    const dy = event.clientY - panStartRef.current.clientY
    const { origin, limits } = panStartRef.current
    const nextPan = {
      x: clampDeltaTowardsRange(origin.x, dx, limits.x.min, limits.x.max),
      y: clampDeltaTowardsRange(origin.y, dy, limits.y.min, limits.y.max),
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

  const resolveLayoutOptions = useCallback(
    (layout: ExportLayoutPreference): PngExportOptions =>
      resolveExportOptions(layout, {
        document: snapshot.document,
        selectedIds: snapshot.selectedIds,
        includeAttributionBadges: exportIncludeBadge,
        board: canvasSurface,
      }),
    [snapshot.document, snapshot.selectedIds, exportIncludeBadge, canvasSurface],
  )

  const handleExportSvg = () => {
    setExportMenuOpen(false)
    const svgElement = canvasSvgRef.current
    if (svgElement === null) {
      onNotify(exportCanvasMissingToast('SVG'))
      return
    }
    notifyExportOutcome(
      'SVG',
      exportCanvasAsSvg(svgElement, activeSession?.title, resolveLayoutOptions(exportLayout)),
    )
  }

  const handleExportPng = async () => {
    setExportMenuOpen(false)
    const svgElement = canvasSvgRef.current
    if (svgElement === null) {
      onNotify(exportCanvasMissingToast('PNG'))
      return
    }
    const outcome = await exportCanvasAsPng(
      svgElement,
      activeSession?.title,
      resolveLayoutOptions(exportLayout),
    )
    notifyExportOutcome('PNG', outcome, '可改用「导出 SVG 矢量图」')
  }

  /** 按当前导出设置把画布复制为 PNG 图片(issue #294) */
  const handleCopyPng = async () => {
    setExportMenuOpen(false)
    const svgElement = canvasSvgRef.current
    if (svgElement === null) {
      onNotify({ kind: 'error', text: '复制 PNG 失败：画布尚未显示，请先切回画布视图' })
      return
    }
    const outcome = await copyCanvasPngToClipboard(svgElement, resolveLayoutOptions(exportLayout))
    onNotify(
      outcome.ok
        ? { kind: 'ok', text: '已复制 PNG 到剪贴板，可直接粘贴' }
        : { kind: 'error', text: `复制 PNG 失败：${outcome.reason}` },
    )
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

  const handleRequestRevertEpisode = useCallback(
    (episode: string) => {
      const targetEpisodes = harness.instructionEpisodes?.[episode] ?? [episode]
      const preview = previewEpisodesRevert(targetEpisodes)
      if (!preview.canRevert) {
        setWorkbenchToast({ text: preview.message ?? '该轮次操作已撤回或不存在有效变更' })
        return
      }
      const result = revertEpisodes(targetEpisodes)
      if (!result.ok) {
        setWorkbenchToast({ text: result.message ?? '撤回失败' })
        return
      }
      setWorkbenchToast({
        text: formatRevertEpisodeSummary({
          ...preview,
          ...(result.message !== undefined ? { message: result.message } : {}),
        }),
        actionLabel: '恢复',
        onAction: () => {
          redo()
          setWorkbenchToast(null)
        },
      })
    },
    [harness.instructionEpisodes, previewEpisodesRevert, redo, revertEpisodes],
  )

  const handleReceiptRevert = useCallback(
    (episode: string) => {
      clearGlowTimer()
      setHoveredReceiptDeletedBox(null)
      setHoverHighlight(null)
      setActiveReceipt(null)
      const targetEpisodes = harness.instructionEpisodes?.[episode] ?? [episode]
      const preview = previewEpisodesRevert(targetEpisodes)
      const result = revertEpisodes(targetEpisodes)
      if (!result.ok) {
        setWorkbenchToast({ text: result.message ?? '该轮次操作已撤回或不存在有效变更' })
        return
      }
      setWorkbenchToast({
        text: preview.canRevert
          ? formatRevertEpisodeSummary({
              ...preview,
              ...(result.message !== undefined ? { message: result.message } : {}),
            })
          : (result.message ?? '已撤回本轮改写'),
        actionLabel: '恢复',
        onAction: () => {
          redo()
          setWorkbenchToast(null)
        },
      })
    },
    [
      clearGlowTimer,
      harness.instructionEpisodes,
      previewEpisodesRevert,
      redo,
      revertEpisodes,
      setHoverHighlight,
    ],
  )

  const handleReceiptDismiss = useCallback(() => {
    clearGlowTimer()
    setHoveredReceiptDeletedBox(null)
    setHoverHighlight(null)
    setActiveReceipt(null)
  }, [clearGlowTimer, setHoverHighlight])

  const handleReceiptHoverItem = useCallback(
    (item: ChangeReceiptReviewItem | null) => {
      if (item === null) {
        setHoveredReceiptDeletedBox(null)
        setHoverHighlight(null)
        return
      }
      if (item.kind === 'deleted') {
        setHoverHighlight(null)
        setHoveredReceiptDeletedBox(item.deletedBox ?? null)
        return
      }
      setHoveredReceiptDeletedBox(null)
      setHoverHighlight({ ids: [item.id], origin: 'agent' })
    },
    [setHoverHighlight],
  )

  const handleReceiptSelectItem = useCallback(
    (item: ChangeReceiptReviewItem) => {
      if (item.kind === 'deleted') {
        if (item.deletedBox !== undefined) {
          centerViewportOnCanvasBox(item.deletedBox)
        }
        return
      }
      if (store.getDocument().elements[item.id] !== undefined) {
        focusElements([item.id])
      }
    },
    [centerViewportOnCanvasBox, focusElements, store],
  )

  const handleReceiptDetails = useCallback(
    (episode: string) => {
      setRightCollapsed(false)
      openRightTab('agent')
      setFocusedEpisode({ episode, nonce: Date.now() })
    },
    [openRightTab, setRightCollapsed],
  )

  const handleCopyShareLink = () => {
    const url = new URL(window.location.href)
    url.searchParams.set('room', effectiveRoomId)
    void Promise.resolve(navigator.clipboard?.writeText?.(url.toString())).catch(() => {
      // 无剪贴板写入权限环境（如非 HTTPS 或无头浏览器）静默降级
    })
    setCopiedShareLink(true)
    window.setTimeout(() => setCopiedShareLink(false), 1800)
  }

  const guardCanvasSwitch = useCallback(
    (label: string, run: () => void) => {
      if (harness.busy) {
        setPendingBusySwitch({
          label,
          run,
          turnId: harness.activeTurnId ?? null,
          episode: harness.activeEpisode ?? null,
        })
        return
      }
      run()
    },
    [harness.activeEpisode, harness.activeTurnId, harness.busy],
  )

  const guardedImportCanvasFile = useCallback(
    (file: File) => {
      guardCanvasSwitch(`导入「${file.name}」并切换画布`, () => {
        onImportCanvasFile(file)
      })
    },
    [guardCanvasSwitch, onImportCanvasFile],
  )

  const busySwitchEpisodes = useMemo<readonly string[]>(() => {
    if (pendingBusySwitch === null) return []
    let ep: string | undefined
    if (
      harness.activeEpisode !== null &&
      harness.activeEpisode !== undefined &&
      (pendingBusySwitch.turnId === null || harness.activeTurnId === pendingBusySwitch.turnId)
    ) {
      ep = harness.activeEpisode
    } else if (pendingBusySwitch.episode !== null) {
      ep = pendingBusySwitch.episode
    } else if (
      pendingBusySwitch.turnId !== null &&
      harness.lastCompletedTurn?.turnId === pendingBusySwitch.turnId
    ) {
      ep = harness.lastCompletedTurn.episode
    } else if (pendingBusySwitch.turnId !== null) {
      ep = harness.records.find((record) => record.turnId === pendingBusySwitch.turnId)?.episode
    }
    if (ep === undefined) return []
    return harness.instructionEpisodes?.[ep] ?? [ep]
  }, [
    harness.activeEpisode,
    harness.activeTurnId,
    harness.instructionEpisodes,
    harness.lastCompletedTurn,
    harness.records,
    pendingBusySwitch,
  ])

  const busySwitchCommittedTxCount = useMemo(() => {
    if (busySwitchEpisodes.length === 0) return 0
    const epSet = new Set(busySwitchEpisodes)
    return resolveActiveTransactions(snapshot.transactions).filter(
      (tx) => tx.episode !== undefined && epSet.has(tx.episode),
    ).length
  }, [busySwitchEpisodes, snapshot.transactions])

  const busySwitchRevertPreview = useMemo(
    () => (busySwitchEpisodes.length > 0 ? previewEpisodesRevert(busySwitchEpisodes) : null),
    [busySwitchEpisodes, previewEpisodesRevert],
  )

  const handleBusySwitchStay = useCallback(() => {
    setPendingBusySwitch(null)
  }, [])

  const handleBusySwitchStopAndKeep = useCallback(() => {
    const pending = pendingBusySwitch
    if (pending === null) return
    setPendingBusySwitch(null)
    harness.detachForSwitch?.('切换画布，生成已中断')
    pending.run()
  }, [harness, pendingBusySwitch])

  const handleBusySwitchStopAndRevert = useCallback(() => {
    const pending = pendingBusySwitch
    if (pending === null) return
    setPendingBusySwitch(null)
    harness.detachForSwitch?.('切换画布，生成已中断并已撤回本轮改动')
    if (busySwitchEpisodes.length > 0) {
      revertEpisodes(busySwitchEpisodes)
    }
    pending.run()
  }, [busySwitchEpisodes, harness, pendingBusySwitch, revertEpisodes])

  /**
   * 实时判定某张画布是否为未编辑过的可丢弃空白草稿（顶栏与侧栏共用同一实时快照、对话与队列检查）。
   */
  const isLiveDisposableBlankSession = (canvasId: string): boolean => {
    const target = sessions.find((session) => session.id === canvasId)
    if (target === undefined || target.hasAgentEvents === true) return false
    if (canvasId === activeId) {
      const currentSnap = store.getSnapshot()
      if (
        Object.keys(currentSnap.document.elements).length > 0 ||
        currentSnap.transactions.length > 0 ||
        harness.entries.length > 0 ||
        canvasPrompts.length > 0
      ) {
        return false
      }
      return isDisposableEmptySession({
        ...target,
        document: withDocumentTitle(currentSnap.document, target.title),
        transactions: [],
      })
    }
    return isDisposableEmptySession(target)
  }

  /** 用于去向文案与确认弹窗的裁剪列表：剔除其它非目标、非当前的幽灵空草稿 */
  const effectiveSessionsForDestination = (targetId: string) =>
    recentSessions.filter(
      (session) =>
        session.id === activeId ||
        session.id === targetId ||
        !isLiveDisposableBlankSession(session.id),
    )

  /**
   * 免弹窗静默清理/重置空白未命名草稿：
   * - 若是唯一一张画布，原地静默重置，不发远端删除也不变更会话 ID；
   * - 若还有其它实质画布，一并裁剪冗余空草稿并切回最近一张，仅对已知落盘草稿发条件删除（?ifEmptyDraft=1）；
   * - 若删除来自侧栏条目菜单，清理后将焦点归还给「新建画布」按钮避免落回 body。
   */
  const discardBlankCanvas = (canvasId: string) => {
    setConfirmCloseCanvasOpen(false)
    const activeEl = document.activeElement
    const focusWasInSidebarItem =
      activeEl instanceof HTMLElement &&
      activeEl.closest(`.recent-item[data-canvas-id="${canvasId}"]`) !== null

    if (canvasId !== activeId) {
      cleanupPrunedDraftRecords(canvasId, remoteKnownIdsRef.current, autoSyncRemotePersistence)
      setSessionState((prev) => ({
        ...prev,
        sessions: prev.sessions.filter((session) => session.id !== canvasId),
      }))
      if (focusWasInSidebarItem) {
        window.requestAnimationFrame(() => {
          document.querySelector<HTMLElement>('.new-canvas-btn')?.focus()
        })
      }
      return
    }

    const remainingSubstantive = recentSessions.filter(
      (session) => session.id !== canvasId && !isLiveDisposableBlankSession(session.id),
    )
    if (remainingSubstantive.length === 0) {
      // 仅剩当前空白草稿：原地静默重置并清掉其它多余空草稿
      setSessionState((prev) => {
        const { nextState, removedIds } = pruneAndCollectRemovedEmptySessions(prev, prev.activeId)
        for (const removedId of removedIds) {
          cleanupPrunedDraftRecords(removedId, remoteKnownIdsRef.current, autoSyncRemotePersistence)
        }
        return nextState
      })
      onMentionedIdsChange([])
      resetEditorState()
      setAuditElementFilter(null)
      setView('canvas')
      if (focusWasInSidebarItem) {
        window.requestAnimationFrame(() => {
          document.querySelector<HTMLElement>('.new-canvas-btn')?.focus()
        })
      }
      return
    }

    const next = remainingSubstantive[0]!
    const extraDisposableIds = sessions
      .filter((session) => session.id !== next.id && isLiveDisposableBlankSession(session.id))
      .map((session) => session.id)
    for (const removedId of new Set([canvasId, ...extraDisposableIds])) {
      cleanupPrunedDraftRecords(removedId, remoteKnownIdsRef.current, autoSyncRemotePersistence)
    }
    const removedSet = new Set([canvasId, ...extraDisposableIds])
    activeIdRef.current = next.id
    setSessionState((prev) => {
      const kept = prev.sessions.filter((session) => !removedSet.has(session.id))
      const fallbackActive = kept.some((session) => session.id === next.id)
        ? next.id
        : (kept[0]?.id ?? prev.activeId)
      return { sessions: kept, activeId: fallbackActive }
    })
    setCanvasPrompts(loadCanvasPromptQueue(next.id))
    onMentionedIdsChange([])
    resetEditorState()
    setAuditElementFilter(null)
    setConversationKey((key) => key + 1)
    harness.detachForSwitch?.()
    store.reset(next.document)
    hydrateStoreTransactions(store, next.transactions ?? [])
    setView('canvas')
    if (focusWasInSidebarItem) {
      window.requestAnimationFrame(() => {
        document.querySelector<HTMLElement>('.new-canvas-btn')?.focus()
      })
    }
  }

  /**
   * 关闭 / 删除画布。顶栏「删除当前画布」关的是当前画布;列表菜单「删除」可以删任意一张(issue #154):
   * 删的不是当前画布时只把它移出列表,其它画布与当前视图都不变。
   */
  const executeCloseCanvas = (canvasId?: string) => {
    const closing =
      canvasId === undefined ? activeSession : sessions.find((session) => session.id === canvasId)
    if (closing === undefined) return
    setConfirmCloseCanvasOpen(false)
    remoteKnownIdsRef.current.delete(closing.id)
    removeCanvasRecords(closing.id, autoSyncRemotePersistence ? 'force' : 'none')
    if (closing.id !== activeId) {
      setSessionState((prev) => ({
        ...prev,
        sessions: prev.sessions.filter((session) => session.id !== closing.id),
      }))
      return
    }
    harness.detachForSwitch?.()
    const destinationList = effectiveSessionsForDestination(closing.id)
    // 关闭之后切到剩余实质画布里的第一个(列表里紧挨着的下一张),与菜单项、确认弹窗里点名的去向一致
    const next = destinationList.find((session) => session.id !== closing.id)
    const extraEmptyIds = sessions
      .filter(
        (session) =>
          session.id !== closing.id &&
          session.id !== next?.id &&
          isLiveDisposableBlankSession(session.id),
      )
      .map((session) => session.id)
    for (const removedId of extraEmptyIds) {
      cleanupPrunedDraftRecords(removedId, remoteKnownIdsRef.current, autoSyncRemotePersistence)
    }
    const removedSet = new Set([closing.id, ...extraEmptyIds])
    setCanvasPrompts([])
    onMentionedIdsChange([])
    resetEditorState()
    setAuditElementFilter(null)
    setConversationKey((key) => key + 1)
    if (next === undefined) {
      const session = createCanvasSession('未命名画布')
      activeIdRef.current = session.id
      setSessionState({ sessions: [session], activeId: session.id })
      // 一张不剩时直接换上一张空白画布,仍停在工作台里(issue #191 起不再有首页)
      store.reset(session.document)
      setView('canvas')
      return
    }
    activeIdRef.current = next.id
    setSessionState((prev) => ({
      sessions: prev.sessions.filter((session) => !removedSet.has(session.id)),
      activeId: next.id,
    }))
    setCanvasPrompts(loadCanvasPromptQueue(next.id))
    store.reset(next.document)
    hydrateStoreTransactions(store, next.transactions ?? [])
    setView('canvas')
  }

  const doCloseCanvas = (canvasId?: string) => {
    const closing =
      canvasId === undefined ? activeSession : sessions.find((session) => session.id === canvasId)
    if (closing === undefined) return
    setConfirmCloseCanvasOpen(false)
    if (closing.id === activeId) {
      guardCanvasSwitch(`删除「${closing.title}」`, () => executeCloseCanvas(closing.id))
      return
    }
    executeCloseCanvas(closing.id)
  }

  /** 列表菜单「删除」:确认弹窗里点击「删除画布」之后执行 */
  const doDeleteCanvas = (canvasId: string) => {
    setDeleteCanvasId(null)
    doCloseCanvas(canvasId)
  }

  /** 列表菜单「复制」:复制画布、元素与对话记录,然后切到副本(issue #154) */
  const executeDuplicateCanvas = (canvasId: string) => {
    const source = sessions.find((session) => session.id === canvasId)
    if (source === undefined) return
    harness.detachForSwitch?.()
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
    // 只带走已持久化保存的对话记录;待发送的指令不带过去,副本一打开就替用户把指令发出去
    const copiedLocally = copyCanvasAgentSession(origin.id, copy.id)
    if (!copiedLocally && autoSyncRemotePersistence) {
      void copyRemoteAgentEvents(origin.id, copy.id)
    }
    setConversationKey((key) => key + 1)
    saveCanvasPromptQueue(activeId, canvasPrompts)
    setCanvasPrompts([])
    onMentionedIdsChange([])
    resetEditorState()
    setAuditElementFilter(null)
    activeIdRef.current = copy.id
    setSessionState((prev) => {
      const flushed = prev.sessions.map((item) =>
        item.id === prev.activeId
          ? {
              ...item,
              document: withDocumentTitle(currentSnap.document, item.title),
              transactions: currentSnap.transactions.slice(-MAX_SESSION_TRANSACTIONS),
            }
          : item,
      )
      const { nextState, removedIds } = pruneAndCollectRemovedEmptySessions(
        { sessions: [...flushed, copy], activeId: copy.id },
        copy.id,
      )
      for (const removedId of removedIds) {
        cleanupPrunedDraftRecords(removedId, remoteKnownIdsRef.current, autoSyncRemotePersistence)
      }
      return nextState
    })
    store.reset(copy.document)
    hydrateStoreTransactions(store, copy.transactions ?? [])
    setView('canvas')
    onNotify({ kind: 'ok', text: `已复制为「${copy.title}」` })
  }

  const duplicateCanvas = (canvasId: string) => {
    const source = sessions.find((session) => session.id === canvasId)
    if (source === undefined) return
    guardCanvasSwitch(`复制「${source.title}」并切换到副本`, () => executeDuplicateCanvas(canvasId))
  }

  const executeNewCanvas = () => {
    const currentSnap = store.getSnapshot()
    const flushedCurrent =
      activeSession !== undefined
        ? {
            ...activeSession,
            document: withDocumentTitle(currentSnap.document, activeSession.title),
            transactions: currentSnap.transactions.slice(-MAX_SESSION_TRANSACTIONS),
          }
        : undefined
    // 当前已处于空白未命名草稿时，不再叠加新建「未命名画布 N」，仅清掉其余空草稿并复位编辑器状态
    if (flushedCurrent !== undefined && isLiveDisposableBlankSession(flushedCurrent.id)) {
      setSessionState((prev) => {
        const flushed = prev.sessions.map((item) =>
          item.id === prev.activeId ? flushedCurrent : item,
        )
        const { nextState, removedIds } = pruneAndCollectRemovedEmptySessions(
          { sessions: flushed, activeId: prev.activeId },
          prev.activeId,
        )
        for (const removedId of removedIds) {
          cleanupPrunedDraftRecords(removedId, remoteKnownIdsRef.current, autoSyncRemotePersistence)
        }
        return nextState
      })
      onMentionedIdsChange([])
      resetEditorState()
      setAuditElementFilter(null)
      setView('canvas')
      return
    }

    harness.detachForSwitch?.()
    onSavePromptQueue(activeId, canvasPrompts)
    // 使用函数式更新器在最新 prev.sessions 上 flush / prune / append，避免覆盖并发合并的远端画布
    const baseSession = createCanvasSession(nextUntitledCanvasTitle(sessions))
    clearCanvasPromptQueue(baseSession.id)
    activeIdRef.current = baseSession.id
    setSessionState((prev) => {
      const flushed = prev.sessions.map((item) =>
        item.id === prev.activeId
          ? {
              ...item,
              document: withDocumentTitle(currentSnap.document, item.title),
              transactions: currentSnap.transactions.slice(-MAX_SESSION_TRANSACTIONS),
            }
          : item,
      )
      const { nextState: prunedBeforeCreate, removedIds: preRemovedIds } =
        pruneAndCollectRemovedEmptySessions(
          { sessions: flushed, activeId: prev.activeId },
          prev.activeId,
        )
      for (const removedId of preRemovedIds) {
        cleanupPrunedDraftRecords(removedId, remoteKnownIdsRef.current, autoSyncRemotePersistence)
      }
      const nextTitle = nextUntitledCanvasTitle(prunedBeforeCreate.sessions)
      const finalDoc = withDocumentTitle(baseSession.document, nextTitle)
      const finalSession = { ...baseSession, title: nextTitle, document: finalDoc }
      return {
        sessions: [...prunedBeforeCreate.sessions, finalSession],
        activeId: finalSession.id,
      }
    })
    store.reset(baseSession.document)
    setConversationKey((key) => key + 1)
    setCanvasPrompts([])
    onMentionedIdsChange([])
    resetEditorState()
    setAuditElementFilter(null)
    // 新建后直接停在新画布上(issue #191 起不再回到首页)
    setView('canvas')
  }

  const doNewCanvas = () => {
    if (
      !harness.busy &&
      activeSession !== undefined &&
      isLiveDisposableBlankSession(activeSession.id)
    ) {
      executeNewCanvas()
      return
    }
    guardCanvasSwitch('新建画布', () => executeNewCanvas())
  }

  const handleNewCanvas = () => {
    doNewCanvas()
  }

  const executeSwitchCanvas = (id: string) => {
    if (id === activeId) return
    const target = sessions.find((session) => session.id === id)
    if (!target) return
    harness.detachForSwitch?.()
    setConversationKey((key) => key + 1)
    onSavePromptQueue(activeId, canvasPrompts)
    setCanvasPrompts(loadCanvasPromptQueue(id))
    onMentionedIdsChange([])
    resetEditorState()
    setAuditElementFilter(null)
    const currentSnap = store.getSnapshot()
    activeIdRef.current = id
    setSessionState((prev) => {
      const flushed = prev.sessions.map((item) =>
        item.id === prev.activeId
          ? {
              ...item,
              document: withDocumentTitle(currentSnap.document, item.title),
              transactions: currentSnap.transactions.slice(-MAX_SESSION_TRANSACTIONS),
              updatedAt: Date.now(),
            }
          : item,
      )
      // 离开新建后未写入任何内容的空白画布时自动清除，避免侧栏残留空草稿
      const { nextState, removedIds } = pruneAndCollectRemovedEmptySessions(
        { sessions: flushed, activeId: id },
        id,
      )
      for (const removedId of removedIds) {
        cleanupPrunedDraftRecords(removedId, remoteKnownIdsRef.current, autoSyncRemotePersistence)
      }
      return nextState
    })
    store.reset(target.document)
    hydrateStoreTransactions(store, target.transactions ?? [])
    setView('canvas')
  }

  const switchCanvas = (id: string) => {
    if (id === activeId) return
    const target = sessions.find((session) => session.id === id)
    if (!target) return
    guardCanvasSwitch(`切换到「${target.title}」`, () => executeSwitchCanvas(id))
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
    void basePanelDeps
      .executeTool(
        {
          callId: `reflow-${Date.now()}`,
          toolName: 'reflow_scene',
          input: { sceneId },
        },
        `reflow-${Date.now()}`,
      )
      .then((result) => {
        if (!result.ok) setWorkbenchToast({ text: `重排未完成：${result.message}` })
      })
  }

  const endResize = useRef<(() => void) | null>(null)
  useLayoutEffect(() => () => endResize.current?.(), [view, rightCollapsed])
  const beginRightResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    endResize.current?.()
    const { currentTarget: handle, pointerId, clientX } = event
    const body = handle.closest<HTMLElement>('.workspace-body') ?? document.body
    const oldCursor = document.body.style.cursor
    body.dataset.resizing = 'true'
    document.body.style.cursor = 'col-resize'
    handle.setPointerCapture?.(pointerId)
    let frame: number | null = null
    let width = rightWidth
    const flush = () => {
      frame = null
      setRightWidth(width)
    }
    const move = (e: PointerEvent) => {
      if (e.pointerId !== pointerId) return
      width = Math.min(MAX_RIGHT_WIDTH, Math.max(MIN_RIGHT_WIDTH, rightWidth + clientX - e.clientX))
      if (frame === null) frame = requestAnimationFrame(flush)
    }
    const end = (e?: PointerEvent) => {
      if (e && e.pointerId !== pointerId) return
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      handle.removeEventListener('lostpointercapture', end)
      if (frame !== null) {
        cancelAnimationFrame(frame)
        if (e) flush()
      }
      if (handle.hasPointerCapture?.(pointerId)) handle.releasePointerCapture(pointerId)
      document.body.style.cursor = oldCursor
      delete body.dataset.resizing
      endResize.current = null
    }
    endResize.current = end
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
    handle.addEventListener('lostpointercapture', end)
  }
  const selectedElements = visibleElements.filter((el) => snapshot.selectedIds.includes(el.id))
  const modelControls = {
    isMock: agentMode === 'mock',
    activeModelName: runtimeModel,
    defaultModelName,
    providerLabel,
    configuredModels,
    modelGroups,
    onSelectProviderModel,
    modeOptions,
    activeMode: agentMode,
    onModeChange,
    onOpenSettings: onOpenProviderSettings,
    customModel: workbenchPrefs.customModel,
    onCustomModelChange: (customModel: string) => updateWorkbenchPrefs({ customModel }),
  }
  const commandBarRef = useRef<CanvasCommandBarHandle>(null)
  const [commandBarRefs, setCommandBarRefs] = useState<ActiveContextRefsSnapshot>({
    hasChips: false,
    mentionedIds: [],
  })
  const updateRefs = useCallback((next: ActiveContextRefsSnapshot) => {
    setCommandBarRefs((prev) =>
      prev.hasChips === next.hasChips &&
      prev.mentionedIds.length === next.mentionedIds.length &&
      prev.mentionedIds.every((id, i) => id === next.mentionedIds[i])
        ? prev
        : next,
    )
  }, [])
  const handleFirstPrompt = (text: string) => {
    dismissLauncher()
    if (
      text &&
      activeSession &&
      isDefaultUntitledTitle(activeSession.title) &&
      !activeSession.transactions?.length &&
      !harness.entries.some((entry) => entry.kind === 'user')
    ) {
      renameCanvas(activeSession.id, deriveCanvasTitleFromPrompt(text, sessions))
    }
  }
  const showCenterLauncher =
    elementCount === 0 &&
    harness.entries.length === 0 &&
    !harness.busy &&
    !launcherDismissedByCanvas[activeCanvasId] &&
    !rightAgentOpen
  const [commandBarOverride, setCommandBarOverride] = useState<{
    readonly forRightAgentOpen: boolean
    readonly collapsed: boolean
  } | null>(null)
  const commandBarCollapsed =
    commandBarOverride !== null && commandBarOverride.forRightAgentOpen === rightAgentOpen
      ? commandBarOverride.collapsed
      : rightAgentOpen
  const handleCommandBarCollapsedChange = useCallback(
    (nextCollapsed: boolean) => {
      if (!nextCollapsed && rightAgentOpen) {
        setRightCollapsed(true)
        setCommandBarOverride(null)
        return
      }
      setCommandBarOverride({ forRightAgentOpen: rightAgentOpen, collapsed: nextCollapsed })
    },
    [rightAgentOpen, setCommandBarOverride, setRightCollapsed],
  )

  const focusCommandBar = useCallback(() => {
    if (view !== 'canvas') {
      setView('canvas')
      window.setTimeout(() => {
        commandBarRef.current?.focus()
      }, 0)
      return
    }
    commandBarRef.current?.focus()
  }, [setView, view])

  const handleContextDrop = useCallback((ids: readonly string[]) => {
    if (ids.length === 0) return
    commandBarRef.current?.addMentionIds(ids)
  }, [])

  // 上下文光圈（#198）：与 Harness 实际发送路径共享预算常量并调用同一 buildCanvasContext，
  // 指令栏无任何选区或手动引用 Chip 时提前返回空数组，且仅依赖元素/选区/引用变化避免 hover/拖拽抖动
  const contextHaloIds = useMemo<readonly string[]>(() => {
    if (!commandBarRefs.hasChips) return []
    const localActorIds = new Set([LOCAL_USER_ACTOR_ID, selfPeer.actorId])
    const peerNames = buildPeerNameDirectory(
      collabStatus.peers,
      selfPeer.actorId,
      workbenchPrefs.userName,
    )
    // 显式消费文档引用作为重算触发信号，deriveContextHaloIds 内部仍从 live store 快照读取
    void snapshot.document.elements
    return deriveContextHaloIds(store, {
      hasChips: commandBarRefs.hasChips,
      selectedIds: snapshot.selectedIds,
      mentionedIds: commandBarRefs.mentionedIds,
      ...(contextWindow === undefined ? {} : { contextWindow }),
      localActorIds,
      peerNames,
    })
  }, [
    store,
    snapshot.document.elements,
    snapshot.selectedIds,
    commandBarRefs,
    contextWindow,
    collabStatus.peers,
    selfPeer.actorId,
    workbenchPrefs.userName,
  ])

  const collabButtonLabel =
    collabStatus.mode === 'standalone'
      ? '协作'
      : collabStatus.state === 'connected'
        ? `协作 · ${collabStatus.peers.length}`
        : collabStatus.state === 'connecting'
          ? '连接中'
          : '单机兜底'

  const collabSummaryText =
    collabStatus.mode === 'standalone'
      ? '当前为单机模式；开启后可通过房间链接多人实时同步画布'
      : collabStatus.state === 'connected'
        ? `房间已连接 · 当前 ${collabStatus.peers.length} 人在线`
        : collabStatus.state === 'connecting'
          ? '正在连接协作中继服务…'
          : (collabStatus.lastError ?? '协作连接未就绪，已自动降级单机编辑')

  // 「更多画布操作」里协同条目右侧的即时状态(issue #153): 与顶栏协同按钮同一套状态用语
  const collabMenuHint =
    collabStatus.mode === 'standalone'
      ? '未开启'
      : collabStatus.state === 'connected'
        ? `已连接 · ${collabStatus.peers.length} 人`
        : collabStatus.state === 'connecting'
          ? '连接中'
          : '单机兜底'

  // 收在「更多」里的导出 / 主题浮层(issue #191), 以及窄窗口下的协同浮层(issue #153)挂在「更多」按钮下方:
  // 浮层打开期间「更多」按钮保持高亮
  const detachedPopoverOpen =
    exportMenuOpen || themePickerOpen || (narrowViewport && collabMenuOpen)

  /** 经命令面板打开协同浮层: 窄窗口下顶栏没有协同按钮, 这是它的一条固定入口 */
  const openCollabMenu = () => {
    if (zenMode) onToggleZenMode(false)
    setExportMenuOpen(false)
    setThemePickerOpen(false)
    setCanvasMoreOpen(false)
    setCollabMenuOpen(true)
  }

  const openMermaidStudio = useCallback(() => {
    setCanvasMoreOpen(false)
    setExportMenuOpen(false)
    setThemePickerOpen(false)
    setCollabMenuOpen(false)
    setView('canvas')
    setMermaidStudioOpen(true)
  }, [setView])

  const handleMermaidImportElements = useCallback(
    ({
      elements: nextElements,
      target,
      suggestedTitle,
    }: {
      readonly elements: readonly CanvasElement[]
      readonly bounds: {
        readonly x: number
        readonly y: number
        readonly width: number
        readonly height: number
      }
      readonly target: MermaidImportTarget
      readonly suggestedTitle?: string
    }) => {
      if (nextElements.length === 0) return
      const createdNodeIds = nextElements
        .filter((el) => el.type !== 'connector' && el.type !== 'scene')
        .map((el) => el.id)
      const createdConnectorCount = nextElements.filter((el) => el.type === 'connector').length

      if (target === 'new-canvas') {
        const nextTitle = suggestedTitle?.trim() || nextUntitledCanvasTitle(sessions)
        setMermaidStudioOpen(false)
        guardCanvasSwitch(`新建 Mermaid 画布「${nextTitle}」`, () => {
          harness.detachForSwitch?.()
          const session = createCanvasSession(nextTitle)
          const currentSnap = store.getSnapshot()
          onSavePromptQueue(activeId, canvasPrompts)
          clearCanvasPromptQueue(session.id)
          store.reset(session.document)
          store.applyTransaction(buildUserCreateTransaction(nextElements, undefined, activeActorId))
          store.setSelection(createdNodeIds)
          const newSnap = store.getSnapshot()
          const hydratedNew = {
            ...session,
            document: withDocumentTitle(newSnap.document, nextTitle),
            transactions: newSnap.transactions.slice(-MAX_SESSION_TRANSACTIONS),
          }
          activeIdRef.current = hydratedNew.id
          setSessionState((prev) => {
            const flushed = prev.sessions.map((item) =>
              item.id === prev.activeId
                ? {
                    ...item,
                    document: withDocumentTitle(currentSnap.document, item.title),
                    transactions: currentSnap.transactions.slice(-MAX_SESSION_TRANSACTIONS),
                  }
                : item,
            )
            const { nextState, removedIds } = pruneAndCollectRemovedEmptySessions(
              { sessions: [...flushed, hydratedNew], activeId: hydratedNew.id },
              hydratedNew.id,
            )
            for (const removedId of removedIds) {
              cleanupPrunedDraftRecords(
                removedId,
                remoteKnownIdsRef.current,
                autoSyncRemotePersistence,
              )
            }
            return nextState
          })
          setConversationKey((key) => key + 1)
          setCanvasPrompts([])
          onMentionedIdsChange([])
          resetEditorState()
          setAuditElementFilter(null)
          setView('canvas')
          onRequestViewportFit()
          onNotify({
            kind: 'ok',
            text: `已在新画布中从 Mermaid 生成 ${createdNodeIds.length} 个节点与 ${createdConnectorCount} 条连线`,
          })
        })
        return
      }

      store.applyTransaction(buildUserCreateTransaction(nextElements, undefined, activeActorId))
      store.setSelection(createdNodeIds)
      setMermaidStudioOpen(false)
      onRequestViewportFit()
      onNotify({
        kind: 'ok',
        text: `已从 Mermaid 生成 ${createdNodeIds.length} 个节点与 ${createdConnectorCount} 条连线（可按 Ctrl/Cmd+Z 单步撤销）`,
      })
    },
    [
      activeActorId,
      activeId,
      activeIdRef,
      autoSyncRemotePersistence,
      canvasPrompts,
      guardCanvasSwitch,
      harness,
      onMentionedIdsChange,
      onNotify,
      onRequestViewportFit,
      onSavePromptQueue,
      remoteKnownIdsRef,
      sessions,
      setCanvasPrompts,
      setConversationKey,
      setSessionState,
      setView,
      store,
    ],
  )

  const commandActionsRef = useRef({
    handleNewCanvas,
    handleExportPng,
    handleExportSvg,
    handleExportRepro,
    openCollabMenu,
    openMermaidStudio,
    updateWorkbenchPrefs,
  })
  useLayoutEffect(() => {
    commandActionsRef.current = {
      handleNewCanvas,
      handleExportPng,
      handleExportSvg,
      handleExportRepro,
      openCollabMenu,
      openMermaidStudio,
      updateWorkbenchPrefs,
    }
  })

  const commandPaletteCommands = useMemo(
    () => [
      {
        id: 'cmd-tab-inspector',
        label: '切换右侧面板：属性',
        hint: '属性',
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
        hint: 'Agent',
        run: () => {
          if (zenMode) onToggleZenMode(false)
          setView('canvas')
          setRightCollapsed(false)
          openRightTab('agent')
        },
      },
      {
        id: 'cmd-tab-audit',
        label: '切换右侧面板：修改轨迹',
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
        run: () =>
          commandActionsRef.current.updateWorkbenchPrefs({
            theme: effectiveTheme === 'dark' ? 'light' : 'dark',
          }),
      },
      {
        id: 'cmd-collab',
        label: '打开协作与房间分享',
        hint: '房间分享',
        // 窄窗口下顶栏没有协同按钮(issue #153), 命令面板是任何宽度都可达的入口
        run: () => commandActionsRef.current.openCollabMenu(),
      },
      {
        id: 'cmd-export-png',
        label: '导出高清 PNG 位图',
        hint: '导出',
        // PNG 生成是异步的，命令面板只负责触发，结果由全局轻提示回报
        run: () => {
          void commandActionsRef.current.handleExportPng()
        },
      },
      {
        id: 'cmd-export-svg',
        label: '导出 SVG 矢量图',
        hint: '导出',
        run: () => commandActionsRef.current.handleExportSvg(),
      },
      {
        id: 'cmd-export-repro',
        label: '导出故障复现包 (.repro.json)',
        // 故障复现包是给开发回归用的能力，在命令面板里以「开发者」标识与常规命令区分
        hint: '开发者',
        run: () => commandActionsRef.current.handleExportRepro(),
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
        run: () => commandActionsRef.current.handleNewCanvas(),
      },
      ...THEME_PRESETS.map((preset) => ({
        id: `cmd-preset-${preset.id}`,
        label: `切换主题：${preset.name}`,
        hint: preset.polarity === 'dark' ? '深色主题' : '浅色主题',
        run: () => onSelectPreset(preset.id),
      })),
      {
        id: 'cmd-mermaid-studio',
        label: 'Mermaid 架构图双向转换 (.mmd)',
        hint: 'Mermaid',
        run: () => commandActionsRef.current.openMermaidStudio(),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      auditSummary.counts.total,
      effectiveTheme,
      activeSession?.title,
      elementCount,
      zenMode,
      onToggleZenMode,
      onSelectPreset,
      openShortcutsHelp,
    ],
  )

  const exportHasSelection = snapshot.selectedIds.some((id) => {
    const element = snapshot.document.elements[id]
    return element !== undefined && element.type !== 'connector'
  })

  // 导出预览:画布内容、选区、角标开关或主题变化时换新引用,导出浮层据此刷新预览
  const renderExportPreview = useCallback(
    (layout: ExportLayoutPreference) => {
      const svgElement = canvasSvgRef.current
      if (svgElement === null) return null
      const options = resolveLayoutOptions(layout)
      try {
        const markup = serializeCanvasSvg(svgElement, options)
        return {
          src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`,
          width: options.region?.width ?? canvasSurface.width,
          height: options.region?.height ?? canvasSurface.height,
        }
      } catch {
        return null
      }
    },
    [resolveLayoutOptions, canvasSurface],
  )

  const exportPopover = exportMenuOpen && (
    <ExportPopover
      exportIncludeBadge={exportIncludeBadge}
      attributionEnabled={attributionEnabled}
      exportDeveloperOpen={exportDeveloperOpen}
      onExportSvg={handleExportSvg}
      onExportPng={handleExportPng}
      onExportJson={handleExportJson}
      onExportRepro={handleExportRepro}
      onToggleIncludeBadge={(next) => {
        setExportIncludeBadge(next)
        saveExportIncludeBadge(next)
      }}
      onToggleDeveloperOpen={() => setExportDeveloperOpen((prev) => !prev)}
      layout={exportLayout}
      onLayoutChange={(next) => {
        setExportLayout(next)
        saveExportLayout(next)
      }}
      hasSelection={exportHasSelection}
      renderPreview={renderExportPreview}
      previewKey={activePreset.id}
      onCopyPng={() => void handleCopyPng()}
    />
  )

  const collabPopover = collabMenuOpen && (
    <CollabPopover
      collabStatus={collabStatus}
      collabSummaryText={collabSummaryText}
      effectiveRoomId={effectiveRoomId}
      selfActorId={selfPeer.actorId}
      copiedShareLink={copiedShareLink}
      onCollabModeChange={onCollabModeChange}
      onReconnect={() => collabClientRef.current?.reconnect()}
      onCopyShareLink={handleCopyShareLink}
      onPeerHover={handlePeerTransientHighlight}
      onPeerHoverEnd={clearHoverHighlight}
      onPeerFocus={handlePeerTransientFocus}
      onPeerBlur={clearFocusHighlight}
    />
  )

  const canvas_svgRefCallback = useCanvasHandler<'svgRefCallback'>((node) => {
    canvasSvgRef.current = node
  })
  const canvas_onCreateAtPoint = useCanvasHandler<'onCreateAtPoint'>(handleCreateAtPoint)
  const canvas_onContextDrop = useCanvasHandler<'onContextDrop'>(handleContextDrop)
  const canvas_onCanvasDoubleClick = useCanvasHandler<'onCanvasDoubleClick'>((point) => {
    setEditorTargetId(null)
    setEditorInitialText('')
    setEditorSize(undefined)
    setEditorAlign('left')
    setEditorFontSize(14)
    setEditorAllowEmpty(false)
    // 贴近画板边缘时夹取到画板内, 行内编辑器与最终文本框位置一致
    setEditorPoint(
      point.x < 0 || point.y < 0
        ? { x: Math.round(point.x), y: Math.round(point.y) }
        : clampSpawnOrigin(point, DEFAULT_TEXT_SIZE, {
            width: Math.max(CANVAS_WIDTH, canvasSurface.x + canvasSurface.width),
            height: Math.max(CANVAS_HEIGHT, canvasSurface.y + canvasSurface.height),
          }),
    )
  })
  const canvas_onSelectionChange = useCanvasHandler<'onSelectionChange'>((ids) => {
    store.setSelection(ids)
    store.setHighlight(ids)
    store.setFocus(ids.length === 1 ? (ids[0] ?? null) : null)
  })
  const canvas_onElementSelect = useCanvasHandler<'onElementSelect'>((id) => {
    store.setSelection(id === null ? [] : [id])
    store.setHighlight(id === null ? [] : [id])
    store.setFocus(id)
  })
  const canvas_onElementMove = useCanvasHandler<'onElementMove'>((id, position) => {
    if (editorPoint !== null) resetEditorState()
    commitUpdate(id, { position })
  })
  const canvas_onElementsMove = useCanvasHandler<'onElementsMove'>((moves) => {
    if (editorPoint !== null) resetEditorState()
    commitBatchMoves(moves)
  })
  const canvas_onReflowScene = useCanvasHandler<'onReflowScene'>(handleReflowScene)
  const canvas_onSceneDetach = useCanvasHandler<'onSceneDetach'>(handleSceneDetach)
  const canvas_onSceneFrameMove = useCanvasHandler<'onSceneFrameMove'>(commitBatchMoves)
  const canvas_onElementResize = useCanvasHandler<'onElementResize'>((id, geometry) =>
    commitUpdate(id, {
      position: geometry.position,
      size: geometry.size,
    }),
  )
  const canvas_onConnect = useCanvasHandler<'onConnect'>(
    ({ fromId, toId, fromAnchor, toAnchor }) => {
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
          element.type === 'connector' && element.fromId === fromId && element.toId === toId,
      )
      if (duplicate) return
      const created = buildConnectorElement(from, to, fromAnchor, toAnchor)
      commitCreate([created])
      store.setSelection([created.id])
    },
  )
  const canvas_onReconnect = useCanvasHandler<'onReconnect'>(
    ({ connectorId, endpoint, targetId, targetAnchor }) => {
      const docElements = store.getDocument().elements
      const connector = docElements[connectorId]
      if (!connector || connector.type !== 'connector') return
      const nextEndpoints =
        endpoint === 'to'
          ? {
              fromId: connector.fromId,
              toId: targetId,
              fromAnchor: connector.fromAnchor ?? 'auto',
              toAnchor: targetAnchor,
            }
          : {
              fromId: targetId,
              toId: connector.toId,
              fromAnchor: targetAnchor,
              toAnchor: connector.toAnchor ?? 'auto',
            }
      const patch = buildConnectorEndpointPatch(docElements, nextEndpoints)
      if (patch === null) return
      commitBatchUpdates([{ elementId: connectorId, patch }])
    },
  )
  const canvas_onElementDoubleClick = useCanvasHandler<'onElementDoubleClick'>(openElementEditor)
  const canvas_onDeleteSelected = useCanvasHandler<'onDeleteSelected'>(handleDeleteSelected)
  const publishSidebar = useContext(SidebarSlot)
  const sidebar = (
    <Sidebar
      onFocusAgent={() => {
        if (view === 'canvas') {
          setRightCollapsed(false)
          openRightTab('agent')
          window.requestAnimationFrame(() => {
            document
              .querySelector<HTMLTextAreaElement>('.agent-sidebar-panel [data-agent-input]')
              ?.focus()
          })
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
      onImportCanvasFile={guardedImportCanvasFile}
      activeView={view}
      rightTab={rightTab}
      rightCollapsed={rightCollapsed}
      navSurface={navSurface}
      canvases={recentSessions.map((session) => ({
        id: session.id,
        title: session.title,
        active: session.id === activeId,
        elementCount: Object.keys(session.document.elements).length,
        updatedAt: session.updatedAt,
      }))}
      onSwitchCanvas={switchCanvas}
      onRenameCanvas={renameCanvas}
      onDuplicateCanvas={duplicateCanvas}
      onDeleteCanvas={(id) => {
        if (isLiveDisposableBlankSession(id)) {
          discardBlankCanvas(id)
          return
        }
        setDeleteCanvasId(id)
      }}
      onOpenSettings={() => setSettingsOpen(true)}
      settingsOpen={settingsOpen}
      userName={workbenchPrefs.userName}
      collabSummary={collabStatus.mode === 'collab' ? collabButtonLabel : '单机工作台'}
      collapsed={sidebarCollapsed}
      onToggleCollapse={onToggleSidebarCollapse}
    />
  )
  useLayoutEffect(() => {
    publishSidebar?.(sidebar)
  })
  return (
    <>
      {pendingBusySwitch !== null && (
        <BusyCanvasSwitchDialog
          targetLabel={pendingBusySwitch.label}
          committedTxCount={busySwitchCommittedTxCount}
          canRevert={busySwitchRevertPreview?.canRevert === true}
          onStay={handleBusySwitchStay}
          onStopAndKeep={handleBusySwitchStopAndKeep}
          onStopAndRevert={handleBusySwitchStopAndRevert}
        />
      )}

      {confirmCloseCanvasOpen && (
        <ConfirmDialog
          titleId="confirm-close-canvas-title"
          title="删除当前画布？"
          testId="confirm-dialog-close-canvas"
          confirmLabel="删除画布"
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
          {/* 删除后的去向与 doCloseCanvas 的实际行为一致(issue #152):有其它画布时点名将切到哪一张 */}
          <p data-testid="confirm-dialog-close-canvas-destination">
            {describeCloseCanvasDestination(
              effectiveSessionsForDestination(activeSession?.id ?? ''),
              activeSession?.id ?? '',
            )}
          </p>
        </ConfirmDialog>
      )}

      {/* 左侧列表菜单「删除」的确认弹窗(issue #154):与「删除当前画布」同一个公共确认弹窗 */}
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
            {describeDeleteCanvasDestination(
              effectiveSessionsForDestination(deleteCanvasTarget.id),
              deleteCanvasTarget.id,
              activeId,
            )}
          </p>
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
          <span>{workbenchToast.text}</span>
          {workbenchToast.actionLabel !== undefined && workbenchToast.onAction !== undefined && (
            <button
              type="button"
              className="workbench-toast-action"
              data-testid="workbench-toast-action"
              onClick={workbenchToast.onAction}
            >
              {workbenchToast.actionLabel}
            </button>
          )}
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

      <WorkbenchShell
        drawerOpen={view === 'canvas' && !rightCollapsed}
        drawerWidth={rightWidth}
        healthCapsule={
          healthCapsuleVisible ? (
            <HealthCapsule
              issues={healthReport.issues}
              visible={healthCapsuleVisible}
              dismissedSignature={dismissedHealthSignature}
              onHoverIssues={(ids) => basePanelDeps.onHighlight(ids)}
              onFixIssues={(ids, kind) => {
                basePanelDeps.onHighlight([])
                store.setSelection([])
                commandBarRef.current?.submitWithSkillAndMentions(
                  'audit-and-fix',
                  ids,
                  kind === 'overlapping-nodes' ? CAPSULE_OVERLAP_INPUT : CAPSULE_REPAIR_INPUT,
                )
              }}
              onDismiss={(sig) => {
                basePanelDeps.onHighlight([])
                setDismissedHealthSignature(sig)
              }}
              score={healthReport.score}
              onLocateIssue={(ids) => focusElements(ids)}
              onResolveOverlaps={(ids) => {
                const resolution = resolveOverlaps(store.getDocument(), ids, {
                  canvasWidth: CANVAS_WIDTH,
                  canvasHeight: CANVAS_HEIGHT,
                })
                if (!resolution.ok) return { ok: false, message: resolution.reason }
                if (resolution.moves.length === 0) return { ok: true }
                basePanelDeps.onHighlight([])
                commitBatchUpdates(
                  resolution.moves.map((move) => ({
                    elementId: move.elementId,
                    patch: { position: move.position },
                  })),
                )
                onNotify({
                  kind: 'ok',
                  text: `已错开 ${resolution.moves.length} 个重叠元素，可按 ${formatShortcut(['mod', 'z'])} 撤销`,
                })
                return { ok: true }
              }}
              reviewEmptyShapes={(ids) => clearableEmptyShapeIds(store.getDocument(), ids)}
              onClearEmptyShapes={(ids) => {
                // 协同编辑期间可能已被删除或补上文字，确认时只清理仍为空白的图形。
                const emptyIds = clearableEmptyShapeIds(store.getDocument(), ids)
                let deleted: number
                try {
                  deleted = handleDeleteSelected(emptyIds)
                } catch {
                  onNotify({ kind: 'error', text: '空白图形清理失败，本次未删除，请重试' })
                  return
                }
                if (!deleted) {
                  onNotify({ kind: 'error', text: '空白图形已变化，本次未删除' })
                  return
                }
                onNotify({
                  kind: 'ok',
                  text: `已删除 ${deleted} 个空白图形，可按 ${formatShortcut(['mod', 'z'])} 撤销`,
                })
              }}
            />
          ) : undefined
        }
        changeReceipt={
          showReceipt && activeReceipt !== null && receiptProjection !== null ? (
            <ChangeReceipt
              key={activeReceipt.episode}
              receipt={activeReceipt}
              anchorRect={receiptProjection.rect}
              stageSize={receiptProjection.stageSize}
              drawerInset={!rightCollapsed ? rightWidth : 0}
              bottomClearance={!commandBarCollapsed ? 192 : 96}
              onRevert={handleReceiptRevert}
              onOpenDetails={handleReceiptDetails}
              onPanToChanges={() => {
                const liveAffectedIds = activeReceipt.affectedIds.filter(
                  (id) => store.getDocument().elements[id] !== undefined,
                )
                if (liveAffectedIds.length > 0) {
                  focusElements(liveAffectedIds)
                } else if (activeReceipt.unionBox !== null) {
                  centerViewportOnCanvasBox(activeReceipt.unionBox)
                }
              }}
              onHoverItem={handleReceiptHoverItem}
              onSelectItem={handleReceiptSelectItem}
              onDismiss={handleReceiptDismiss}
            />
          ) : undefined
        }
        topbar={
          <WorkspaceTopbar
            view={view}
            title={activeSession?.title ?? '未命名画布'}
            editingTitle={editingTitle}
            titleDraft={titleDraft}
            onTitleDraftChange={setTitleDraft}
            onStartRenameTitle={() => {
              setTitleDraft(activeSession?.title ?? '未命名画布')
              setEditingTitle(true)
            }}
            onCommitRenameTitle={commitRenameTitle}
            onCancelRenameTitle={() => setEditingTitle(false)}
            saveStatus={saveStatus}
            elementCount={elementCount}
            onRetrySave={() => onRetrySave()}
            onExportBackup={handleExportBackup}
            modeWarning={modeWarning}
            restoreWarning={restoreWarning}
            sessionsWarning={sessionsWarning}
            onBackToCanvas={backToCanvas}
            canUndo={canUndo}
            canRedo={canRedo}
            onUndo={undo}
            onRedo={redo}
            attributionEnabled={attributionEnabled}
            onToggleAttribution={() => {
              const next = !attributionEnabled
              setAttributionEnabled(next)
              saveAttributionEnabled(next)
              if (!next) setAttributionFilter(null)
            }}
            narrowViewport={narrowViewport}
            collabStatus={collabStatus}
            collabButtonLabel={collabButtonLabel}
            collabMenuHint={collabMenuHint}
            collabMenuOpen={collabMenuOpen}
            onToggleCollabMenu={() => {
              setExportMenuOpen(false)
              setThemePickerOpen(false)
              setCanvasMoreOpen(false)
              setCollabMenuOpen((prev) => !prev)
            }}
            collabPopover={collabPopover}
            rightCollapsed={rightCollapsed}
            onToggleRightDrawer={() => {
              if (rightCollapsed) {
                setNavSurface('panel')
                focusDrawerOnOpen.current = rightTab === 'agent' && elementCount === 0
              }
              setRightCollapsed(!rightCollapsed)
              if (!rightCollapsed) clearTransientHighlight()
            }}
            commandPaletteBtnRef={commandPaletteBtnRef}
            onOpenCommandPalette={() => setCommandOpen(true)}
            canvasMoreBtnRef={canvasMoreBtnRef}
            canvasMoreOpen={canvasMoreOpen}
            detachedPopoverOpen={detachedPopoverOpen}
            onToggleCanvasMore={() => {
              setExportMenuOpen(false)
              setCollabMenuOpen(false)
              setThemePickerOpen(false)
              setCanvasMoreOpen((prev) => !prev)
            }}
            onOpenCollabFromMore={() => openDetachedPopover(() => setCollabMenuOpen(true))}
            onOpenExportFromMore={() =>
              openDetachedPopover(() => {
                if (view !== 'canvas') backToCanvas()
                setExportDeveloperOpen(false)
                setExportMenuOpen(true)
              })
            }
            onOpenMermaidFromMore={() => {
              setCanvasMoreOpen(false)
              openMermaidStudio()
            }}
            onOpenThemeFromMore={() => openDetachedPopover(() => setThemePickerOpen(true))}
            onTriggerZenFromMore={() => {
              setCanvasMoreOpen(false)
              onToggleZenMode()
            }}
            onOpenFeedFromMore={() => {
              setCanvasMoreOpen(false)
              setView('feed')
            }}
            onCloseCanvasFromMore={() => {
              setCanvasMoreOpen(false)
              if (activeSession !== undefined && isLiveDisposableBlankSession(activeSession.id)) {
                discardBlankCanvas(activeSession.id)
                return
              }
              setConfirmCloseCanvasOpen(true)
            }}
            closeCanvasDescription={describeCloseCanvasMenuAction(
              effectiveSessionsForDestination(activeSession?.id ?? ''),
              activeSession?.id ?? '',
            )}
            exportPopover={exportPopover}
            themePickerOpen={themePickerOpen}
            themeMode={workbenchPrefs.theme}
            onThemeModeChange={(theme) => updateWorkbenchPrefs({ theme })}
            activePreset={activePreset}
            onSelectPreset={(id) => {
              onSelectPreset(id)
              setThemePickerOpen(false)
            }}
            shortcutsHelpBtnRef={shortcutsHelpBtnRef}
            onOpenShortcutsHelp={openShortcutsHelp}
            userName={workbenchPrefs.userName}
            onPeerHover={handlePeerTransientHighlight}
            onPeerHoverEnd={clearHoverHighlight}
            onPeerFocus={handlePeerTransientFocus}
            onPeerBlur={clearFocusHighlight}
          />
        }
        // 宽屏专注对话流视图 (feed),仅在激活时挂载，保证全应用任意时刻仅存在 1 个 Agent 文本输入框（issue #192）
        secondaryView={
          view === 'feed' ? (
            <FullscreenFeedView
              title={activeSession?.title ?? '未命名画布'}
              runtimeLabel={runtimeLabel}
              modeLabel={describeMode(runtimeLabel, runtimeModel)}
              elementCount={elements.length}
              connectorCount={elements.filter((element) => element.type === 'connector').length}
              selectedCount={snapshot.selectedIds.length}
              canvasId={activeSession?.id}
              canvasWidth={canvasSurface.width}
              canvasHeight={canvasSurface.height}
              canvasTheme={activePreset.canvas}
              store={store}
              harness={harness}
              panelDeps={panelDepsWithFocus}
              imageMode={imageMode}
              modelControls={modelControls}
              composerShortcutHint={describeComposerShortcuts()}
              externalPrompt={canvasPrompts[0] ?? null}
              onExternalPromptConsumed={() => setCanvasPrompts(consumeFirstCanvasPrompt)}
              onFirstPrompt={handleFirstPrompt}
              modeOptions={modeOptions}
              activeMode={agentMode}
              onModeChange={onModeChange}
              thinkingEffort={workbenchPrefs.thinkingEffort}
              onThinkingEffortChange={(thinkingEffort) => updateWorkbenchPrefs({ thinkingEffort })}
              writeMode={workbenchPrefs.writeMode}
              onWriteModeChange={(writeMode) => updateWorkbenchPrefs({ writeMode })}
              customModel={workbenchPrefs.customModel}
              onCustomModelChange={(customModel) => updateWorkbenchPrefs({ customModel })}
              mentionableElements={mentionableElements}
              onMentionedIdsChange={onMentionedIdsChange}
              onImportCanvasFile={guardedImportCanvasFile}
              onOpenMermaidStudio={openMermaidStudio}
              onOpenProviderSettings={onOpenProviderSettings}
              elementLabels={elementLabels}
              revertedEpisodes={revertedEpisodes}
              onRevertEpisode={handleRequestRevertEpisode}
              onBackToCanvas={backToCanvas}
            />
          ) : undefined
        }
        commandBar={
          view === 'canvas' ? (
            <CanvasCommandBar
              onFirstPrompt={(text) => {
                handleFirstPrompt(text)
                if (zenMode) return
                setRightCollapsed(false)
                openRightTab('agent')
              }}
              modelControls={modelControls}
              ref={commandBarRef}
              isEmptyCanvas={showCenterLauncher}
              collapsed={commandBarCollapsed}
              onCollapsedChange={handleCommandBarCollapsedChange}
              onOpenSidebar={() => {
                setCommandBarOverride(null)
                focusDrawerOnOpen.current = true
                if (zenMode) {
                  onToggleZenMode(false, { openRightDrawerOnly: true })
                } else {
                  setRightCollapsed(false)
                }
                openRightTab('agent')
              }}
              harness={harness}
              selectedIds={snapshot.selectedIds}
              canvasElements={mentionableElements}
              onMentionedIdsChange={onMentionedIdsChange}
              onActiveContextRefsChange={updateRefs}
              onHoverHighlight={basePanelDeps.onHighlight}
              onImportCanvasFile={guardedImportCanvasFile}
              onOpenMermaidStudio={openMermaidStudio}
              templates={TEMPLATES}
              onUseTemplate={(templateId) => handleUseTemplate(templateId as TemplateId)}
              onOpenTemplateGallery={() => setTemplateGalleryOpen(true)}
              onOpenFlawedOrderSample={handleOpenFlawedOrderSample}
              thinkingEffort={workbenchPrefs.thinkingEffort}
              onThinkingEffortChange={(thinkingEffort) => updateWorkbenchPrefs({ thinkingEffort })}
              writeMode={workbenchPrefs.writeMode}
              onWriteModeChange={(writeMode) => updateWorkbenchPrefs({ writeMode })}
              customModel={workbenchPrefs.customModel}
              onCustomModelChange={(customModel) => updateWorkbenchPrefs({ customModel })}
              quickActionHint={agentMode === 'mock' ? MOCK_INLINE_AI_HINT.title : undefined}
              liveStatusMirroredInDrawer={drawerAgentShowsLiveStatus}
            />
          ) : undefined
        }
        stage={
          view === 'canvas' ? (
            <div
              className={`canvas-stage${spacePressed || activeCreateTool === 'pan' ? ' is-pan-ready' : ''}${isPanning ? ' is-panning' : ''}`}
              ref={stageRef}
              // 在画布舞台内(画布节点、行内编辑器、浮动工具条、小地图)按下指针或获得焦点 = 在画布上操作;
              // 捕获阶段同时记录「按住指针」(Agent 生成期间的视图跟随延迟到松开)
              onFocusCapture={() => markNavSurface('canvas')}
              onContextMenu={handleStageContextMenu}
              onPointerDown={handleStagePointerDown}
              onPointerDownCapture={(event) => {
                markNavSurface('canvas')
                // SVG 拖动会阻止默认聚焦。转向别的图元时先按失焦规则提交，保留编辑框内的选字操作。
                const active = document.activeElement
                if (
                  active instanceof HTMLTextAreaElement &&
                  (active.matches('[data-agent-input]') ||
                    (active.matches('.inline-text-editor') &&
                      event.target instanceof Element &&
                      event.target.closest('.canvas-frame svg')))
                )
                  active.blur()
                markStagePointerActive(true)
                clearGlowTimer()
                setHoveredReceiptDeletedBox(null)
                setHoverHighlight(null)
                setActiveReceipt(null)
              }}
              onPointerMove={handleStagePointerMove}
              onPointerUp={handleStagePointerUp}
              onPointerCancel={handleStagePointerUp}
            >
              <div className="canvas-reveal">
                <div
                  ref={frameRef}
                  className="canvas-frame"
                  data-origin-x={frameSurface.x}
                  data-origin-y={frameSurface.y}
                  style={{
                    width: frameSurface.width,
                    height: frameSurface.height,
                    transform: `translate(${panOffset.x}px, ${panOffset.y}px) scale(${effectiveScale})`,
                    transition: isPanning ? 'none' : undefined,
                  }}
                >
                  <MemoCanvasView
                    store={store}
                    originX={frameSurface.x}
                    originY={frameSurface.y}
                    width={frameSurface.width}
                    height={frameSurface.height}
                    canvasTheme={activePreset.canvas}
                    svgRefCallback={canvas_svgRefCallback}
                    interactionDisabled={spacePressed || isPanning || activeCreateTool === 'pan'}
                    activeCreateTool={activeCreateTool}
                    onCreateAtPoint={canvas_onCreateAtPoint}
                    plannedPreview={harness.pendingApproval?.plan ?? null}
                    changeReceiptGlow={
                      showReceipt && (activeReceipt.glowActive || hoveredReceiptDeletedBox !== null)
                        ? ({
                            createdIds: activeReceipt.glowActive ? activeReceipt.createdIds : [],
                            updatedIds: activeReceipt.glowActive ? activeReceipt.updatedIds : [],
                            deletedBoxes: hoveredReceiptDeletedBox
                              ? [hoveredReceiptDeletedBox]
                              : [],
                            active: true,
                          } satisfies ChangeReceiptGlowState)
                        : null
                    }
                    onContextDrop={canvas_onContextDrop}
                    contextHaloIds={contextHaloIds}
                    lod={canvasLod}
                    // 只有远景消费连续 scale 做字号补偿; 中/近景传常量避免无谓的 props 变化
                    viewportScale={canvasLod === 'far' ? effectiveScale : 1}
                    streamingGhosts={harness.streamingGhosts}
                    showAttribution={attributionEnabled}
                    attributions={attributionSummary.byElementId}
                    attributionFilter={attributionFilter}
                    transientHighlight={transientHighlight}
                    onCanvasDoubleClick={canvas_onCanvasDoubleClick}
                    onSelectionChange={canvas_onSelectionChange}
                    onElementSelect={canvas_onElementSelect}
                    onElementMove={canvas_onElementMove}
                    onElementsMove={canvas_onElementsMove}
                    onReflowScene={canvas_onReflowScene}
                    onEditScene={setEditingSceneId}
                    onSceneDetach={canvas_onSceneDetach}
                    onSceneFrameMove={canvas_onSceneFrameMove}
                    onElementResize={canvas_onElementResize}
                    onConnect={canvas_onConnect}
                    onReconnect={canvas_onReconnect}
                    onElementDoubleClick={canvas_onElementDoubleClick}
                    onDeleteSelected={canvas_onDeleteSelected}
                  >
                    {editorPoint && (
                      <InlineTextEditor
                        key={`${editorTargetId ?? 'new'}-${editorPoint.x}-${editorPoint.y}`}
                        point={editorPoint}
                        initialValue={editorInitialText}
                        align={editorAlign}
                        fontSize={editorFontSize}
                        {...(editorTargetId &&
                        snapshot.document.elements[editorTargetId]?.type === 'connector'
                          ? connectorLabelFont
                          : {})}
                        allowEmpty={editorAllowEmpty}
                        onDraftChange={(text) => setEditorCleared(text.length === 0)}
                        canvasTheme={activePreset.canvas}
                        {...(editorSize === undefined
                          ? {}
                          : { width: editorSize.width, height: editorSize.height })}
                        onCommit={handleEditorCommit}
                        onCancel={resetEditorState}
                      />
                    )}
                  </MemoCanvasView>
                </div>
              </div>

              {harness.pendingApproval !== null &&
                (() => {
                  const plan = harness.pendingApproval.plan
                  const docElements = snapshot.document.elements
                  const deleteTargets = plan.deletes
                    .filter((item) => item.type !== 'connector')
                    .map((item) => docElements[item.id])
                    .filter(
                      (el): el is CanvasElement => el !== undefined && el.type !== 'connector',
                    )
                  const nonSceneTargets = deleteTargets.filter((el) => el.type !== 'scene')
                  const boxTargets = nonSceneTargets.length > 0 ? nonSceneTargets : deleteTargets
                  const unionBox =
                    boxTargets.length > 0
                      ? unionBoxes(
                          boxTargets.map((el) => ({
                            x: el.position.x,
                            y: el.position.y,
                            width: el.size.width,
                            height: el.size.height,
                          })),
                        )
                      : null
                  const projected = projectCanvasBoxFromLayout(
                    stageLayout,
                    panOffset,
                    effectiveScale,
                    unionBox,
                  )
                  return (
                    <DeleteGuardCard
                      {...countDeletions(plan.deletes)}
                      reason={harness.pendingApproval.selectionWarning}
                      anchorRect={projected.rect}
                      stageSize={projected.stageSize}
                      drawerInset={rightCollapsed ? 0 : rightWidth}
                      onConfirm={() => harness.approvePendingTool()}
                      onCancel={() => harness.rejectPendingTool('用户取消批量删除')}
                    />
                  )
                })()}

              {/* 左上角可交互视口缩放与归因工具条 */}
              <ViewportZoomBar
                effectiveScale={effectiveScale}
                isFitActive={
                  fitContentActive ||
                  (manualScale === null && panOffset.x === 0 && panOffset.y === 0)
                }
                onZoomOut={() => adjustZoom(-0.1)}
                onResetHundred={handleResetHundred}
                onZoomIn={() => adjustZoom(0.1)}
                onFitViewport={handleFitViewport}
                onRestoreReadableZoom={handleRestoreReadableZoom}
              />

              {/* 专注无界模式轻量悬浮 HUD */}
              {zenMode && view === 'canvas' && (
                <ZenModeHud
                  title={activeSession?.title ?? '未命名画布'}
                  elementCount={elementCount}
                  onOpenAgent={() => {
                    onToggleZenMode(false)
                    setRightCollapsed(false)
                    openRightTab('agent')
                  }}
                  onExitZen={() => onToggleZenMode(false)}
                />
              )}

              {/* 选中元素浮动操作条 */}
              {!editorPoint && (
                <SelectionToolbar
                  selectedElements={selectedElements}
                  flowConnectors={elements.filter(
                    (element): element is ConnectorElement =>
                      element.type === 'connector' &&
                      snapshot.selectedIds.includes(element.fromId) &&
                      snapshot.selectedIds.includes(element.toId),
                  )}
                  onUpdateElements={commitBatchUpdates}
                  onDuplicateSelected={() => cloneElementsBatch(snapshot.selectedIds)}
                  onDeleteSelected={() => handleDeleteSelected(snapshot.selectedIds)}
                  onAfterLayout={fitAfterLayout}
                  visibleElements={visibleElements}
                  onViewHistory={(id) => {
                    if (zenMode) onToggleZenMode(false)
                    setAuditElementFilter(id)
                    setRightCollapsed(false)
                    openRightTab('audit')
                  }}
                  onFocusCommandBar={focusCommandBar}
                  onReverseConnectors={(targetConnectors) => {
                    const docElements = store.getDocument().elements
                    const updates = targetConnectors
                      .map((conn) => {
                        const patch = buildReverseConnectorPatch(conn, docElements)
                        return patch === null ? null : { elementId: conn.id, patch }
                      })
                      .filter(
                        (
                          item,
                        ): item is {
                          readonly elementId: string
                          readonly patch: Record<string, unknown>
                        } => item !== null,
                      )
                    if (updates.length > 0) commitBatchUpdates(updates)
                  }}
                  onEditConnectorLabel={openElementEditor}
                />
              )}

              {contextMenu !== null && (
                <CanvasContextMenu
                  x={contextMenu.x}
                  y={contextMenu.y}
                  targetElementId={contextMenu.targetElementId}
                  canEditTargetText={(() => {
                    if (contextMenu.targetElementId === null) return false
                    const targetEl = store.getDocument().elements[contextMenu.targetElementId]
                    return (
                      targetEl !== undefined &&
                      (targetEl.type === 'text' ||
                        targetEl.type === 'shape' ||
                        targetEl.type === 'connector')
                    )
                  })()}
                  canvasPoint={contextMenu.canvasPoint}
                  onEditText={(id) => {
                    setContextMenu(null)
                    openElementEditor(id)
                  }}
                  onDuplicateTarget={(id) => {
                    const ids = snapshot.selectedIds.length > 0 ? snapshot.selectedIds : [id]
                    setContextMenu(null)
                    cloneElementsBatch(ids)
                  }}
                  optimizeDisabled={
                    harness.busy ||
                    harness.preparing ||
                    harness.locked ||
                    harness.pendingApproval !== null
                  }
                  onOptimizeWithAi={() => {
                    setContextMenu(null)
                    commandBarRef.current?.submitWithSkillAndMentions(
                      null,
                      snapshot.selectedIds,
                      '请优化当前选中元素的排版、配色与文字表达。',
                    )
                  }}
                  onViewAudit={(id) => {
                    setContextMenu(null)
                    if (zenMode) onToggleZenMode(false)
                    setAuditElementFilter(id)
                    setRightCollapsed(false)
                    openRightTab('audit')
                  }}
                  onDeleteTarget={(id) => {
                    const ids = snapshot.selectedIds.length > 0 ? snapshot.selectedIds : [id]
                    setContextMenu(null)
                    handleDeleteSelected(ids)
                  }}
                  onCreateTextAt={(pt) => {
                    setContextMenu(null)
                    setEditorTargetId(null)
                    setEditorInitialText('')
                    setEditorSize(undefined)
                    setEditorAlign('left')
                    setEditorFontSize(14)
                    setEditorAllowEmpty(false)
                    setEditorPoint(
                      pt.x < 0 || pt.y < 0
                        ? { x: Math.round(pt.x), y: Math.round(pt.y) }
                        : clampSpawnOrigin(pt, DEFAULT_TEXT_SIZE, {
                            width: Math.max(CANVAS_WIDTH, canvasSurface.x + canvasSurface.width),
                            height: Math.max(CANVAS_HEIGHT, canvasSurface.y + canvasSurface.height),
                          }),
                    )
                  }}
                  onCreateRectAt={(pt) => {
                    setContextMenu(null)
                    spawnElementAtPoint(
                      (position) => buildShapeElement(position, 'rectangle'),
                      DEFAULT_SHAPE_SIZE,
                      pt,
                    )
                  }}
                  onFitViewport={() => {
                    setContextMenu(null)
                    handleFitViewport()
                  }}
                  onResetHundred={() => {
                    setContextMenu(null)
                    handleResetHundred()
                  }}
                />
              )}
              {/* 右下角画布缩略小地图 */}
              {visibleElements.length > 0 && (
                <Minimap
                  elements={elements}
                  region={viewportRegion}
                  viewport={mapViewport}
                  drawerWidth={rightCollapsed ? 0 : rightWidth}
                  onPanToCanvasPoint={(pt, dragging) => {
                    if (dragging) stopMotion()
                    else startMotion()
                    if (!mapViewport) return
                    leaveContentFit()
                    const { origin, visible, scale } = mapViewport
                    setPanOffset({
                      x: Math.round(
                        panOffset.x +
                          visible.x +
                          Math.max(0, visible.width - (rightCollapsed ? 0 : rightWidth)) / 2 -
                          origin.x -
                          pt.x * scale,
                      ),
                      y: Math.round(
                        panOffset.y + visible.y + visible.height / 2 - origin.y - pt.y * scale,
                      ),
                    })
                  }}
                />
              )}

              {/* 右上角归因图例与点击聚光筛选条 */}
              {attributionEnabled && visibleElements.length > 0 && (
                <AttributionLegend
                  counts={attributionSummary.counts}
                  isStandaloneCollab={collabStatus.mode === 'standalone'}
                  activeFilter={attributionFilter}
                  onToggleFilter={(kind) =>
                    setAttributionFilter((prev) => (prev === kind ? null : kind))
                  }
                />
              )}

              {/* 首次进入工作台的一次性提示(issue #157):指向顶栏「?」快捷键帮助入口 */}
              {shortcutsHintVisible && view === 'canvas' && harness.pendingApproval === null && (
                <ShortcutsHintToast
                  onOpenHelp={openShortcutsHelp}
                  onDismiss={dismissShortcutsHint}
                />
              )}

              <div className="stage-bottom-stack">
                <FloatingToolbar
                  activeTool={activeCreateTool}
                  onToolChange={(tool) => {
                    if (tool !== 'select' && tool !== 'pan') dismissLauncher()
                    setActiveCreateTool(tool)
                  }}
                  onCreateText={handleCreateText}
                  onCreateShape={handleCreateShape}
                />
              </div>
            </div>
          ) : undefined
        }
        drawer={
          <WorkbenchDrawer
            tab={rightTab}
            onTabChange={(tab) => {
              clearTransientHighlight()
              openRightTab(tab)
            }}
            auditCount={auditSummary.counts.total}
            width={rightWidth}
            onResizeStart={beginRightResize}
            onClose={() => {
              clearTransientHighlight()
              setRightCollapsed(true)
            }}
            // 在抽屉内(标签栏与标签内容)按下指针或获得焦点 = 在该面板内操作
            onInteract={() => markNavSurface('panel')}
          >
            {rightTab === 'inspector' && (
              <Inspector
                modeLabel={runtimeLabel}
                elements={elements}
                elementLabels={elementLabels}
                highlightedIds={snapshot.highlightedIds}
                selectedIds={snapshot.selectedIds}
                attributions={attributionEnabled ? attributionSummary.byElementId : undefined}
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
                canvasWidth={canvasSurface.width}
                canvasHeight={canvasSurface.height}
              />
            )}

            {rightTab === 'agent' && (
              <AgentPanel
                onFirstPrompt={handleFirstPrompt}
                modelControls={modelControls}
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
                writeMode={workbenchPrefs.writeMode}
                onWriteModeChange={(writeMode) => updateWorkbenchPrefs({ writeMode })}
                customModel={workbenchPrefs.customModel}
                onCustomModelChange={(customModel) => updateWorkbenchPrefs({ customModel })}
                selectedCount={snapshot.selectedIds.length}
                canvasElements={mentionableElements}
                onMentionedIdsChange={onMentionedIdsChange}
                onHoverHighlight={basePanelDeps.onHighlight}
                onTransientHighlight={handleTransientHighlight}
                onTransientFocus={handleTransientFocus}
                onTransientBlur={clearFocusHighlight}
                onImportCanvasFile={guardedImportCanvasFile}
                onOpenMermaidStudio={openMermaidStudio}
                onOpenProviderSettings={onOpenProviderSettings}
                onFocusCommandBar={focusCommandBar}
                focusedEpisode={focusedEpisode}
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
                  auditElementFilter !== null ? elementLabels[auditElementFilter] : undefined
                }
                onClearElementFilter={() => setAuditElementFilter(null)}
                onFocusElements={(ids) => focusElements(ids)}
                onRevertEpisode={handleRequestRevertEpisode}
                onTransientHighlight={handleAuditTransientHighlight}
                onTransientFocus={handleAuditTransientFocus}
                onClearTransientHover={clearHoverHighlight}
                onClearTransientFocus={clearFocusHighlight}
              />
            )}
          </WorkbenchDrawer>
        }
      />
      {editingScene !== undefined && (
        <SceneEditor
          scene={editingScene}
          onClose={() => setEditingSceneId(null)}
          onSave={(spec) => handleSaveScene(editingScene.id, spec)}
        />
      )}
      {templateGalleryOpen && (
        <TemplateGalleryModal
          returnFocusTo={() =>
            document.querySelector<HTMLElement>('[data-testid="template-gallery-open"]')
          }
          onClose={() => setTemplateGalleryOpen(false)}
          onUseTemplate={(templateId) => {
            setTemplateGalleryOpen(false)
            handleUseTemplate(templateId)
            // 套用时入口随破冰卡卸载，等模态层释放焦点后转到常驻画布操作按钮。
            window.requestAnimationFrame(() =>
              canvasMoreBtnRef.current?.focus({ preventScroll: true }),
            )
          }}
        />
      )}
      {mermaidStudioOpen && (
        <MermaidStudioModal
          document={snapshot.document}
          selectedIds={snapshot.selectedIds}
          returnFocusTo={() => canvasMoreBtnRef.current}
          onClose={() => setMermaidStudioOpen(false)}
          onImportElements={handleMermaidImportElements}
          onNotify={(text) => onNotify({ kind: 'ok', text })}
        />
      )}
    </>
  )
}
