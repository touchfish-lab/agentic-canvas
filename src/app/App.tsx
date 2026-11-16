// src/app —— 组装层:页面布局、Store、交互增强、归因着色与协同通道装配。
// M1/M2:首页命令行 → 画布工作区(左栏 + 中央画布 + 右侧检查器 + 底部 Agent dock + 顶栏导出/协同)。

import {
  useEffect,
  useCallback,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  type WheelEvent as ReactWheelEvent,
} from 'react'
import { createCanvasStore } from '../canvas/store'
import { attachPersistenceSaver, restoreCanvasFromStorage } from '../canvas/persistence'
import { repairEmptyScenes } from '../canvas/layout/scene'
import { CanvasView, type ElementMoveItem } from '../canvas/renderer/CanvasView'
import { polylineMidpoint } from '../canvas/renderer/connectorPath'
import { useCanvasSnapshot } from '../canvas/renderer/useCanvasSnapshot'
import { InlineTextEditor } from '../canvas/interactions/InlineTextEditor'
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
import { exportCanvasAsJson, exportCanvasAsSvg } from '../canvas/export'
import { AgentPanel, ModeSelect } from '../agent/panel'
import { describeMode, describeModeShort } from './modeLabel'
import {
  clearCanvasPromptQueue,
  consumeFirstCanvasPrompt,
  loadCanvasPromptQueue,
  saveCanvasPromptQueue,
  type CanvasPrompt,
} from './canvasPromptQueue'
import { loadAgentMode, resolveAgentMode, saveAgentMode, type AgentMode } from './modePreference'
import { createAppAssembly as createPanelAssembly } from './assembly'
import { useCanvasUndo } from './useCanvasUndo'
import { createAnthropicProvider, createOpenAICompatibleProvider } from '../agent/runtime/providers'
import {
  LOCAL_USER_ACTOR_ID,
  buildConnectorElement,
  buildShapeElement,
  buildTextElement,
  buildUserCreateTransaction,
  buildUserDeleteTransaction,
  buildUserUpdateTransaction,
} from '../canvas/interactions/userTransactions'
import { computeConnectorPathPoints } from '../shared/geometry'
import { LocalStorageNamespaceAdapter } from '../shared/persistence'
import type { CanvasStore } from '../shared/store'
import type { CanvasElement, Point, ShapeKind } from '../shared/element'
import type { AgentImage } from '../shared/agent-runtime'
import { Sidebar } from './ui/Sidebar'
import { useAmbientPalette } from './ui/ambient'
import { loadAmbientEnabled, saveAmbientEnabled } from './ambientPreference'
import { loadWorkspaceTheme, saveWorkspaceTheme } from './workspaceTheme'
import { LandingHero } from './ui/LandingHero'
import { SettingsDrawer } from './ui/SettingsDrawer'
import { TEMPLATES, createTemplateElements, type TemplateId } from './templates'
import {
  createCanvasSession,
  loadCanvasSessions,
  saveCanvasSessions,
  type CanvasSessionState,
} from './canvasSessions'
import { TemplatePreview } from './ui/TemplatePreview'
import { Inspector } from './ui/Inspector'
import { SceneEditor } from './ui/SceneEditor'
import type { SceneElement } from '../shared/element'
import type { SceneSpec } from '../canvas/layout/types'
import { CanvasComposer } from './ui/CanvasComposer'
import {
  CloseIcon,
  ChevronDownIcon,
  DownloadIcon,
  GridIcon,
  RedoIcon,
  ShareIcon,
  SparklesIcon,
  UndoIcon,
} from './ui/icons'

const CANVAS_WIDTH = 1200
const CANVAS_HEIGHT = 800
/** 底部 Agent dock 预留高度,避免画布被输入区遮住 */
const DOCK_SPACE = 250
const ATTRIBUTION_PREF_KEY = 'ac::canvas::attribution::v1'
const MIN_VIEWPORT_SCALE = 0.25
const MAX_VIEWPORT_SCALE = 2.5

interface AppShell {
  readonly store: CanvasStore
  readonly storage: LocalStorageNamespaceAdapter
  readonly restoreWarning: string | undefined
  readonly runtime: ReturnType<typeof configuredRuntime>
  readonly sharedRoomParam: string | null
}

function loadAttributionEnabled(): boolean {
  try {
    const saved = window.localStorage?.getItem(ATTRIBUTION_PREF_KEY)
    if (saved === 'false') return false
    return true
  } catch {
    return true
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
  // 空串/纯空格视同未配置,避免把 model: '' 传给 provider 导致每轮请求失败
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

/** 创建 store 并在首次渲染前完成启动恢复(任务 5.3);面板装配复用同一 store */
function createAppShell(): AppShell {
  const storage = new LocalStorageNamespaceAdapter()
  const store = createCanvasStore()
  const { warning } = restoreCanvasFromStorage(store, storage)
  // 旧版误删场景子元素后只剩句柄:启动时按 spec 自愈,避免空白画布
  const repaired = repairEmptyScenes(store.getDocument())
  if (repaired.repaired > 0) store.reset(repaired.document)
  return {
    store,
    storage,
    restoreWarning:
      repaired.repaired > 0
        ? `${repaired.repaired} 个场景的子元素缺失, 已按保存的 spec 自动恢复`
        : warning,
    runtime: configuredRuntime(),
    sharedRoomParam: readRoomFromQuery(),
  }
}

/**
 * 按当前模式装配面板依赖(任务 5.2 / issue #39)。
 * 切模式只替换 runtime,store 与本地存储保持同一实例,会话记录不受影响。
 */
function createPanelDepsFor(
  store: CanvasStore,
  mode: AgentMode,
  runtime: ReturnType<typeof configuredRuntime>,
): ReturnType<typeof createPanelAssembly>['panelDeps'] {
  const useReal = resolveAgentMode(mode, runtime.runtimeProvider !== undefined) === 'real'
  return createPanelAssembly(store, {
    ...(useReal && runtime.runtimeProvider !== undefined
      ? { runtimeProvider: runtime.runtimeProvider }
      : {}),
    ...(useReal
      ? {
          runtimeConfig: {
            ...(runtime.model === undefined ? {} : { model: runtime.model }),
            ...(runtime.baseURL === undefined ? {} : { baseURL: runtime.baseURL }),
            ...(runtime.contextWindow === undefined
              ? {}
              : { contextWindow: runtime.contextWindow }),
            ...(runtime.outputTokens === undefined ? {} : { outputTokens: runtime.outputTokens }),
          },
        }
      : {}),
  }).panelDeps
}

/**
 * 画布按工作区尺寸计算自适应基准缩放。
 * 双击与拖拽坐标换算仍由 CanvasView 基于 getBoundingClientRect 完成,缩放/平移后依然准确。
 */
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
      const availableWidth = rect.width - 72
      const availableHeight = rect.height - DOCK_SPACE
      setScale(Math.max(0.1, Math.min(availableWidth / width, availableHeight / height, 1)))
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

export function App() {
  const [{ store, storage, restoreWarning, runtime, sharedRoomParam }] = useState(createAppShell)
  const [modePreference, setModePreference] = useState(loadAgentMode)
  /** 环境没配置真实 provider 时,即使存过 real 也只能用 Mock */
  const agentMode = resolveAgentMode(modePreference.mode, runtime.runtimeProvider !== undefined)
  const panelDeps = useMemo(
    () => createPanelDepsFor(store, agentMode, runtime),
    [store, agentMode, runtime],
  )
  const runtimeLabel = agentMode === 'real' ? runtime.runtimeLabel : 'Mock'
  const runtimeModel = agentMode === 'real' ? runtime.model : undefined
  const modeOptions = useMemo(
    () => [
      { value: 'mock', label: 'Mock(离线演示)' },
      ...(runtime.runtimeProvider === undefined
        ? []
        : [{ value: 'real', label: describeMode(runtime.runtimeLabel, runtime.model) }]),
    ],
    [runtime],
  )
  /** 落地页 / 画布 / 对话流三处共用同一个写入路径,保证持久化键与状态同步(issue #56) */
  const handleModeChange = useCallback((next: string) => {
    const mode: AgentMode = next === 'real' ? 'real' : 'mock'
    setModePreference({ mode })
    saveAgentMode(mode)
  }, [])

  // 会话列表只读一次;损坏提示与文档恢复提示合并展示,两者都是「本地数据坏了」这一类信息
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

  const [editorPoint, setEditorPoint] = useState<Point | null>(null)
  const [editorTargetId, setEditorTargetId] = useState<string | null>(null)
  const [editorInitialText, setEditorInitialText] = useState('')
  const [editorSize, setEditorSize] = useState<{ width: number; height: number } | undefined>()
  const [editorAlign, setEditorAlign] = useState<'left' | 'center' | 'right'>('left')
  const [editorFontSize, setEditorFontSize] = useState(14)
  const [editorAllowEmpty, setEditorAllowEmpty] = useState(false)

  /**
   * 首页命令行 → 工作区的切换;有恢复内容、恢复提示或携带协同房间参数时直接进入工作区。
   */
  const [started, setStarted] = useState(
    () =>
      sharedRoomParam !== null ||
      Object.keys(activeSession?.document.elements ?? {}).length > 0 ||
      restoreWarning !== undefined ||
      sessionsWarning !== undefined,
  )
  /** feed:提交后的单列对话流;canvas:完整编辑器 */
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
  const [confirmNewCanvasOpen, setConfirmNewCanvasOpen] = useState(false)
  const [confirmClearAllOpen, setConfirmClearAllOpen] = useState(false)
  const [confirmCloseCanvasOpen, setConfirmCloseCanvasOpen] = useState(false)
  /** 设置抽屉(issue #57):右侧滑出,不打断当前画布 */
  const [settingsOpen, setSettingsOpen] = useState(false)
  /** 环境光效开关:关闭后 useAmbientPalette 不再漂移;偏好持久化到 localStorage */
  const [ambientEnabled, setAmbientEnabled] = useState(loadAmbientEnabled)
  const [workspaceTheme, setWorkspaceTheme] = useState(loadWorkspaceTheme)
  const imageMode = import.meta.env.VITE_AGENT_IMAGE_MODE === 'local' ? 'local' : 'native'

  // 归因着色与图例筛选状态 (A3 / P1)
  const [attributionEnabled, setAttributionEnabled] = useState(loadAttributionEnabled)
  const [attributionFilter, setAttributionFilter] = useState<AttributionKind | null>(null)

  // 视口缩放与平移状态
  const [manualScale, setManualScale] = useState<number | null>(null)
  const [panOffset, setPanOffset] = useState<Point>({ x: 0, y: 0 })
  const [spacePressed, setSpacePressed] = useState(false)
  const [isPanning, setIsPanning] = useState(false)
  const panStartRef = useRef<{ clientX: number; clientY: number; origin: Point } | null>(null)

  // 导出与协同弹层状态
  const [exportMenuOpen, setExportMenuOpen] = useState(false)
  const [collabMenuOpen, setCollabMenuOpen] = useState(false)
  const [copiedShareLink, setCopiedShareLink] = useState(false)
  const canvasSvgRef = useRef<SVGSVGElement | null>(null)

  // 协同通道装配 (A6, D14, D15, D17, D18)
  const effectiveRoomId = sharedRoomParam ?? activeSession?.id ?? 'default-room'
  const [selfPeer] = useState(loadOrCreateSessionPeer)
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
    // 仅在 store 或初始身份变化时重建实例, 房间与模式切换通过实例方法平滑过渡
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

  const stageRef = useRef<HTMLDivElement>(null)
  const appRef = useRef<HTMLDivElement>(null)
  useAmbientPalette(appRef, ambientEnabled)
  const autoFitScale = useCanvasScale(
    stageRef,
    CANVAS_WIDTH,
    CANVAS_HEIGHT,
    started && view === 'canvas',
  )
  const effectiveScale = manualScale ?? autoFitScale

  // 挂接自动保存(刷新恢复链路的写入侧)
  useEffect(() => attachPersistenceSaver(store, storage), [store, storage])

  useEffect(() => {
    activeIdRef.current = activeId
  }, [activeId])

  const activeActorId =
    collabStatus.mode === 'collab' ? collabStatus.self.actorId : LOCAL_USER_ACTOR_ID

  const snapshot = useCanvasSnapshot(store)
  const { undo, redo, canUndo, canRedo } = useCanvasUndo(store, activeSession?.id, activeActorId)

  const attributionSummary = useMemo(
    () =>
      deriveElementAttributions(
        snapshot.transactions,
        snapshot.document.elements,
        new Set([LOCAL_USER_ACTOR_ID, selfPeer.actorId]),
      ),
    [snapshot.transactions, snapshot.document.elements, selfPeer.actorId],
  )

  // 点击弹层外部自动收起导出/协同菜单
  useEffect(() => {
    if (!exportMenuOpen && !collabMenuOpen) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (target instanceof Element && target.closest('.topbar-popover-wrap')) return
      setExportMenuOpen(false)
      setCollabMenuOpen(false)
    }
    window.addEventListener('pointerdown', onPointerDown)
    return () => window.removeEventListener('pointerdown', onPointerDown)
  }, [exportMenuOpen, collabMenuOpen])

  // Space 按住平移视口支持
  useEffect(() => {
    if (!started || view !== 'canvas') return
    const isEditable = (target: EventTarget | null) =>
      target instanceof Element &&
      Boolean(target.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]'))

    const onKeyDown = (event: KeyboardEvent) => {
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
  }, [started, view])

  // 会话列表持久化
  useEffect(() => {
    saveCanvasSessions(sessionState)
  }, [sessionState])

  // 画布 composer 队列随画布持久化;AgentPanel 只消费队首
  useEffect(() => {
    saveCanvasPromptQueue(activeSession?.id ?? 'default', canvasPrompts)
  }, [activeSession?.id, canvasPrompts])

  // 从会话列表恢复时,把 store 对齐到当前画布快照
  const hydratedSessions = useRef(false)
  useEffect(() => {
    if (hydratedSessions.current) return
    hydratedSessions.current = true
    if (activeSession && activeSession.document !== store.getDocument()) {
      store.reset(activeSession.document)
    }
  }, [activeSession, store])

  // 会话内的画布切换/事务都回写到会话快照(store 订阅回调,避免 effect 内同步 setState)
  useEffect(
    () =>
      store.subscribe((snap) => {
        setSessionState((prev) => {
          const currentId = activeIdRef.current
          const current = prev.sessions.find((session) => session.id === currentId)
          if (!current || current.document === snap.document) return prev
          return {
            ...prev,
            sessions: prev.sessions.map((session) =>
              session.id === currentId
                ? { ...session, document: snap.document, updatedAt: Date.now() }
                : session,
            ),
          }
        })
      }),
    [store],
  )

  const elements = Object.values(snapshot.document.elements)
  const visibleElements = elements.filter((el) => el.type !== 'scene')
  const elementCount = elements.length

  /** 工具栏新建位置: 按元素数量阶梯错开, 避免完全堆叠 */
  const nextToolbarPoint = (): Point => {
    const step = (elementCount % 6) * 48
    return { x: 80 + step, y: 80 + step }
  }

  const commitCreate = (items: readonly CanvasElement[]) => {
    store.applyTransaction(buildUserCreateTransaction(items, activeActorId))
  }

  const commitUpdate = (elementId: string, patch: Record<string, unknown>) => {
    store.applyTransaction(buildUserUpdateTransaction([{ elementId, patch }], activeActorId))
  }

  const commitBatchMoves = (moves: readonly ElementMoveItem[]) => {
    if (moves.length === 0) return
    store.applyTransaction(
      buildUserUpdateTransaction(
        moves.map((item) => ({ elementId: item.id, patch: { position: item.position } })),
        activeActorId,
      ),
    )
  }

  const handleDeleteSelected = (ids: readonly string[]) => {
    if (ids.length === 0) return
    store.applyTransaction(buildUserDeleteTransaction(ids, activeActorId))
    store.setSelection([])
    store.clearTransientStates()
  }

  const handleCreateText = () => {
    setStarted(true)
    setView('canvas')
    commitCreate([buildTextElement(nextToolbarPoint(), '文本')])
  }

  const handleCreateShape = (kind: ShapeKind) => {
    setStarted(true)
    setView('canvas')
    commitCreate([buildShapeElement(nextToolbarPoint(), kind)])
  }

  /** 空画布模板:一次用户事务写入一组示例元素,方便直接看到画布效果 */
  const handleUseTemplate = (template: TemplateId) => {
    commitCreate(createTemplateElements(template))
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
      commitCreate([buildTextElement(point, text)])
    }
  }

  const handleEditorCancel = () => {
    resetEditorState()
  }

  /** 视口缩放与平移手势控制 */
  const adjustZoom = (delta: number) => {
    const next = Math.min(
      MAX_VIEWPORT_SCALE,
      Math.max(MIN_VIEWPORT_SCALE, Math.round((effectiveScale + delta) * 20) / 20),
    )
    setManualScale(next)
  }

  const handleResetHundred = () => {
    setManualScale(1)
    setPanOffset({ x: 0, y: 0 })
  }

  const handleFitViewport = () => {
    setManualScale(null)
    setPanOffset({ x: 0, y: 0 })
  }

  const handleStageWheel = (event: ReactWheelEvent<HTMLDivElement>) => {
    if (!(event.ctrlKey || event.metaKey)) return
    event.preventDefault()
    const step = event.deltaY < 0 ? 0.08 : -0.08
    const next = Math.min(
      MAX_VIEWPORT_SCALE,
      Math.max(MIN_VIEWPORT_SCALE, Number((effectiveScale + step).toFixed(2))),
    )
    setManualScale(next)
  }

  const handleStagePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    const isMiddleButton = event.button === 1
    if (!spacePressed && !isMiddleButton) return
    event.preventDefault()
    event.currentTarget.setPointerCapture?.(event.pointerId)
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
    setPanOffset({
      x: panStartRef.current.origin.x + dx,
      y: panStartRef.current.origin.y + dy,
    })
  }

  const handleStagePointerUp = () => {
    if (!isPanning) return
    setIsPanning(false)
    panStartRef.current = null
  }

  /** 导出当前画布 */
  const handleExportSvg = () => {
    setExportMenuOpen(false)
    if (canvasSvgRef.current !== null) {
      exportCanvasAsSvg(canvasSvgRef.current, activeSession?.title)
    }
  }

  const handleExportJson = () => {
    setExportMenuOpen(false)
    exportCanvasAsJson(store.getDocument(), activeSession?.title)
  }

  const handleCopyShareLink = () => {
    const url = new URL(window.location.href)
    url.searchParams.set('room', effectiveRoomId)
    void navigator.clipboard?.writeText?.(url.toString())
    setCopiedShareLink(true)
    window.setTimeout(() => setCopiedShareLink(false), 1800)
  }

  /** 首页命令行或侧栏入口进入画布;prompt 会由 AgentPanel 挂载后自动执行 */
  const startWorkspace = (prompt?: string, images: readonly AgentImage[] = []) => {
    setInitialPrompt(prompt)
    setInitialImages(images)
    setView(prompt === undefined ? 'canvas' : 'feed')
    setStarted(true)
  }

  const doClearAllCanvas = () => {
    for (const key of Object.keys(window.localStorage)) {
      if (key.startsWith('ac::')) window.localStorage.removeItem(key)
    }
    window.location.reload()
  }

  const doCloseCanvas = () => {
    const closing = activeSession
    if (closing === undefined) return
    // 删除键要等面板卸载后的 flush 跑完,否则卸载时的 flush 会把会话又写回来
    window.setTimeout(() => {
      try {
        window.localStorage.removeItem(`ac::agent::session::v1::${closing.id}`)
      } catch {
        // 本地存储不可用时仍需关闭当前画布
      }
    }, 0)
    const remaining = sessions.filter((session) => session.id !== closing.id)
    setConfirmCloseCanvasOpen(false)
    clearCanvasPromptQueue(closing.id)
    setCanvasPrompts([])
    handleEditorCancel()
    setConversationKey((key) => key + 1)
    if (remaining.length === 0) {
      const session = createCanvasSession('未命名画布')
      activeIdRef.current = session.id
      setSessionState({ sessions: [session], activeId: session.id })
      store.reset(session.document)
      setInitialPrompt(undefined)
      setStarted(false)
      setView('feed')
      return
    }
    const next = remaining[0]
    if (next === undefined) return
    activeIdRef.current = next.id
    setSessionState({ sessions: remaining, activeId: next.id })
    setCanvasPrompts(loadCanvasPromptQueue(next.id))
    store.reset(next.document)
    setStarted(true)
    setView('canvas')
  }

  const doNewCanvas = () => {
    const session = createCanvasSession(`未命名画布 ${sessions.length + 1}`)
    const currentDocument = store.getDocument()
    saveCanvasPromptQueue(activeId, canvasPrompts)
    clearCanvasPromptQueue(session.id)
    activeIdRef.current = session.id
    setSessionState((prev) => ({
      sessions: [
        ...prev.sessions.map((item) =>
          item.id === prev.activeId
            ? { ...item, document: currentDocument, updatedAt: Date.now() }
            : item,
        ),
        session,
      ],
      activeId: session.id,
    }))
    store.reset(session.document)
    setConversationKey((key) => key + 1)
    setInitialPrompt(undefined)
    setCanvasPrompts([])
    handleEditorCancel()
    setConfirmNewCanvasOpen(false)
    setView('feed')
    setStarted(false)
  }

  /** 用应用内确认框代替原生 confirm,避免 WebView/iframe 里 confirm 被拦截后无响应 */
  const handleNewCanvas = () => {
    if (elementCount > 0) {
      setConfirmNewCanvasOpen(true)
      return
    }
    doNewCanvas()
  }

  const showCanvas = () => {
    setStarted(true)
    setView('canvas')
  }

  /** 切换本地画布:先落盘当前快照,再 reset 到目标文档 */
  const switchCanvas = (id: string) => {
    if (id === activeId) return
    const target = sessions.find((session) => session.id === id)
    if (!target) return
    setConversationKey((key) => key + 1)
    saveCanvasPromptQueue(activeId, canvasPrompts)
    setCanvasPrompts(loadCanvasPromptQueue(id))
    // 切换画布时内联编辑器必须收起:它挂在旧文档的元素上,提交会命中「未找到目标元素」
    handleEditorCancel()
    const currentDocument = store.getDocument()
    activeIdRef.current = id
    setSessionState((prev) => ({
      sessions: prev.sessions.map((item) =>
        item.id === prev.activeId
          ? { ...item, document: currentDocument, updatedAt: Date.now() }
          : item,
      ),
      activeId: id,
    }))
    store.reset(target.document)
    setStarted(true)
    setView('canvas')
  }

  const [editingSceneId, setEditingSceneId] = useState<string | null>(null)
  const editingSceneElement =
    editingSceneId === null ? undefined : snapshot.document.elements[editingSceneId]
  const editingScene =
    editingSceneElement?.type === 'scene' ? (editingSceneElement as SceneElement) : undefined

  /** 场景内容编辑:spec + 重排在同一条工具事务里完成。 */
  const handleSaveScene = async (sceneId: string, spec: SceneSpec) => {
    const result = await panelDeps.executeTool(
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
    void panelDeps.executeTool(
      {
        callId: `reflow-${Date.now()}`,
        toolName: 'reflow_scene',
        input: { sceneId },
      },
      `reflow-${Date.now()}`,
    )
  }

  /** 编辑器底部指令交给已挂载的 feed AgentPanel 消费,避免双会话 */
  const handleCanvasPrompt = (text: string, images: readonly AgentImage[] = []) => {
    setCanvasPrompts((prev) => [
      ...prev,
      { id: Date.now(), text, ...(images.length === 0 ? {} : { images }) },
    ])
    setView('feed')
  }

  /** 回到对话流,并把执行记录滚到可视区 */
  const showHistory = () => {
    setStarted(true)
    setView('feed')
    window.setTimeout(() => {
      document.querySelector('.execution-log')?.scrollIntoView?.({ block: 'start' })
    }, 0)
  }

  /** 点击 Agent:首页时聚焦首页创作输入;工作区才进入对话流 */
  const focusAgent = () => {
    if (!started) {
      window.setTimeout(() => {
        document
          .querySelector<HTMLInputElement | HTMLTextAreaElement>('[data-agent-input]')
          ?.focus()
      }, 0)
      return
    }
    setView('feed')
    window.setTimeout(() => {
      document.querySelector<HTMLInputElement | HTMLTextAreaElement>('[data-agent-input]')?.focus()
    }, 0)
  }

  const collabButtonLabel =
    collabStatus.mode === 'standalone'
      ? '协同'
      : collabStatus.state === 'connected'
        ? `协同 · ${collabStatus.peers.length}`
        : collabStatus.state === 'connecting'
          ? '连接中'
          : '单机兜底'

  const collabSummaryText =
    collabStatus.mode === 'standalone'
      ? '当前为单机模式；开启后可通过房间链接多人实时同步画布'
      : collabStatus.state === 'connected'
        ? `房间已连接 · 当前 ${collabStatus.peers.length} 人在线`
        : collabStatus.state === 'connecting'
          ? '正在连接协同中继服务…'
          : (collabStatus.lastError ?? '协同连接未就绪，已自动降级单机编辑')

  return (
    <div
      ref={appRef}
      className={`app-shell ${started ? 'is-workspace' : 'is-landing'}${workspaceTheme === 'dark' ? ' is-dark-workspace' : ''}`}
    >
      <Sidebar
        onCreateText={handleCreateText}
        onCreateShape={handleCreateShape}
        onFocusAgent={focusAgent}
        onNewCanvas={handleNewCanvas}
        onClearAllCanvas={() => setConfirmClearAllOpen(true)}
        onShowCanvas={showCanvas}
        onShowHistory={showHistory}
        activeView={started ? view : null}
        workspaceStarted={started}
        canvases={sessions.map((session) => ({
          id: session.id,
          title: session.title,
          active: session.id === activeId,
        }))}
        onSwitchCanvas={switchCanvas}
        onOpenSettings={() => setSettingsOpen(true)}
        settingsOpen={settingsOpen}
      />

      {confirmNewCanvasOpen && (
        <div className="confirm-backdrop" role="presentation">
          <div
            className="confirm-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-new-canvas-title"
          >
            <h2 id="confirm-new-canvas-title">新建画布？</h2>
            <p>当前画布和对话记录会被清空，这个操作不能撤销。</p>
            <div className="confirm-actions">
              <button
                type="button"
                className="confirm-cancel"
                onClick={() => setConfirmNewCanvasOpen(false)}
              >
                取消
              </button>
              <button type="button" className="confirm-danger" onClick={doNewCanvas}>
                新建画布
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmClearAllOpen && (
        <div className="confirm-backdrop" role="presentation">
          <div
            className="confirm-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-clear-all-title"
          >
            <h2 id="confirm-clear-all-title">清空所有画布？</h2>
            <p>所有画布、对话记录和 Agent 历史都会从本机删除，这个操作不能撤销。</p>
            <div className="confirm-actions">
              <button
                type="button"
                className="confirm-cancel"
                onClick={() => setConfirmClearAllOpen(false)}
              >
                取消
              </button>
              <button type="button" className="confirm-danger" onClick={doClearAllCanvas}>
                清空所有画布
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmCloseCanvasOpen && (
        <div className="confirm-backdrop" role="presentation">
          <div
            className="confirm-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-close-canvas-title"
          >
            <h2 id="confirm-close-canvas-title">关闭当前画布？</h2>
            <p>
              「{activeSession?.title ?? '未命名画布'}」的画布和对话记录会删除，这个操作不能撤销。
            </p>
            <div className="confirm-actions">
              <button
                type="button"
                className="confirm-cancel"
                onClick={() => setConfirmCloseCanvasOpen(false)}
              >
                取消
              </button>
              <button type="button" className="confirm-danger" onClick={doCloseCanvas}>
                关闭画布
              </button>
            </div>
          </div>
        </div>
      )}

      {!started ? (
        <LandingHero
          onSubmit={startWorkspace}
          onStartBlank={() => startWorkspace()}
          modeLabel={describeModeShort(runtimeLabel, runtimeModel)}
          modeOptions={modeOptions}
          activeMode={agentMode}
          onModeChange={handleModeChange}
        />
      ) : (
        <section className="workspace">
          <header className="topbar">
            <div className="doc-meta">
              <div className="breadcrumb">
                <span>Canvas AI</span>
                <ChevronDownIcon size={12} />
                <span className="breadcrumb-current">工作区</span>
              </div>
              <div className="doc-title-row">
                <h1>{activeSession?.title ?? '未命名画布'}</h1>
                <span className="autosave">
                  <span className="autosave-dot" />
                  已自动保存
                </span>
              </div>
            </div>

            <div className="topbar-actions">
              {modePreference.warning !== undefined && (
                <span role="alert" data-testid="mode-warning" className="restore-warning">
                  {modePreference.warning}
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
              <button
                type="button"
                className="topbar-text-btn view-toggle"
                onClick={() => setView(view === 'feed' ? 'canvas' : 'feed')}
              >
                {view === 'feed' ? (
                  <>
                    <GridIcon size={16} />
                    打开画布
                  </>
                ) : (
                  <>
                    <SparklesIcon size={16} />
                    返回对话
                  </>
                )}
              </button>
              <button
                type="button"
                className="topbar-text-btn close-canvas-btn"
                onClick={() => setConfirmCloseCanvasOpen(true)}
              >
                <CloseIcon size={15} />
                关闭画布
              </button>
              <span className="count-pill">元素 {elementCount}</span>
              {/*
                画布视图用顶栏胶囊切换;对话流里由 AgentPanel 自己的选择器负责。
                两处同时渲染会让同名 combobox 在同一 DOM 里出现两次,故按视图二选一。
              */}
              {view === 'canvas' && (
                <span className="mode-pill-wrap">
                  <span className="mode-dot" aria-hidden="true" />
                  <ModeSelect
                    className="mode-pill"
                    options={modeOptions}
                    value={agentMode}
                    onChange={handleModeChange}
                    fallbackLabel={runtimeLabel}
                  />
                </span>
              )}
              <div className="icon-group">
                <button
                  type="button"
                  className="icon-btn"
                  disabled={!canUndo}
                  title="撤销 (Ctrl/Cmd+Z)"
                  aria-label="撤销"
                  onClick={undo}
                >
                  <UndoIcon size={17} />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  disabled={!canRedo}
                  title="重做 (Ctrl/Cmd+Shift+Z)"
                  aria-label="重做"
                  onClick={redo}
                >
                  <RedoIcon size={17} />
                </button>
              </div>

              {/* 导出菜单 (SVG / JSON) */}
              <div className="topbar-popover-wrap">
                <button
                  type="button"
                  className={`topbar-text-btn${exportMenuOpen ? ' active' : ''}`}
                  data-testid="export-menu-btn"
                  onClick={() => {
                    if (view !== 'canvas') setView('canvas')
                    setCollabMenuOpen(false)
                    setExportMenuOpen((prev) => !prev)
                  }}
                >
                  <DownloadIcon size={16} />
                  导出
                </button>
                {exportMenuOpen && (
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
                      data-testid="export-json-btn"
                      onClick={handleExportJson}
                    >
                      <strong>导出 JSON 数据</strong>
                      <span>完整 CanvasDocument 结构化文档快照</span>
                    </button>
                  </div>
                )}
              </div>

              {/* 协同与房间分享菜单 (A6, D17, D18) */}
              <div className="topbar-popover-wrap">
                <button
                  type="button"
                  className={`topbar-text-btn collab-btn state-${collabStatus.state}${collabMenuOpen ? ' active' : ''}`}
                  data-testid="collab-menu-btn"
                  onClick={() => {
                    setExportMenuOpen(false)
                    setCollabMenuOpen((prev) => !prev)
                  }}
                >
                  <span className={`collab-dot state-${collabStatus.state}`} aria-hidden="true" />
                  <ShareIcon size={15} />
                  {collabButtonLabel}
                </button>
                {collabMenuOpen && (
                  <div className="topbar-popover collab-popover" data-testid="collab-popover">
                    <div className="collab-popover-head">
                      <div>
                        <strong>实时协同通道</strong>
                        <span>{collabSummaryText}</span>
                      </div>
                      <button
                        type="button"
                        className={`collab-mode-switch${collabStatus.mode === 'collab' ? ' is-on' : ''}`}
                        data-testid="collab-toggle-btn"
                        onClick={() =>
                          handleCollabModeChange(
                            collabStatus.mode === 'collab' ? 'standalone' : 'collab',
                          )
                        }
                      >
                        {collabStatus.mode === 'collab' ? '已开启' : '单机'}
                      </button>
                    </div>

                    {collabStatus.state === 'degraded' && (
                      <div className="collab-degraded-banner" data-testid="collab-degraded-banner">
                        <span>
                          {collabStatus.lastError ?? '连接异常，当前本地单机编辑不受影响'}
                        </span>
                        <button type="button" onClick={() => collabClientRef.current?.reconnect()}>
                          重连
                        </button>
                      </div>
                    )}

                    <div className="collab-room-box">
                      <span className="collab-room-label">
                        房间 ID：{effectiveRoomId.slice(0, 18)}
                      </span>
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
                )}
              </div>

              {collabStatus.mode === 'collab' && collabStatus.peers.length > 0 ? (
                <div
                  className="peer-avatar-stack"
                  title={`在线协作者 (${collabStatus.peers.length})`}
                >
                  {collabStatus.peers.slice(0, 3).map((peer) => (
                    <div
                      key={peer.actorId}
                      className="avatar peer-avatar"
                      style={{ background: peer.color, borderColor: 'rgba(255,255,255,0.25)' }}
                      title={`${peer.name} (${peer.actorId})`}
                    >
                      {peer.name.slice(-1)}
                    </div>
                  ))}
                </div>
              ) : (
                <div className="avatar" title={selfPeer.name}>
                  A
                </div>
              )}
            </div>
          </header>

          {/*
            feed 视图切走后仍保持挂载(会话状态与滚动位置不丢),因此用 `hidden` 而不是只靠
            `.view-hidden` 的 CSS:隐藏视图里的模式选择器不应出现在可访问性树里,
            否则同一个 `Agent 模式` 选择器会在 DOM 中出现两次。
          */}
          <div
            className={`feed-shell${view === 'feed' ? '' : ' view-hidden'}`}
            hidden={view !== 'feed'}
          >
            <div className="feed-main">
              <header className="feed-heading">
                <div>
                  <h2>Today</h2>
                  <p>
                    {activeSession?.title ?? '未命名画布'} · {runtimeLabel}
                  </p>
                </div>
                <span>{elements.length} 个元素</span>
              </header>
              <AgentPanel
                key={`${conversationKey}-${agentMode}`}
                canvasId={activeSession?.id}
                imageMode={imageMode}
                deps={panelDeps}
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
                onModeChange={handleModeChange}
                canvasSlot={
                  view === 'feed' ? (
                    <div className="result-card">
                      <header className="result-header">
                        <div>
                          <span className="result-kicker">Canvas result</span>
                          <strong>{elementCount} 个元素</strong>
                        </div>
                        <button
                          type="button"
                          className="result-open"
                          onClick={() => setView('canvas')}
                        >
                          打开画布
                          <span aria-hidden="true">→</span>
                        </button>
                      </header>
                      <div className="result-canvas">
                        <div className="result-canvas-view">
                          <CanvasView store={store} width={CANVAS_WIDTH} height={CANVAS_HEIGHT} />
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
                className={`canvas-stage${spacePressed ? ' is-pan-ready' : ''}${isPanning ? ' is-panning' : ''}`}
                ref={stageRef}
                onWheel={handleStageWheel}
                onPointerDown={handleStagePointerDown}
                onPointerMove={handleStagePointerMove}
                onPointerUp={handleStagePointerUp}
                onPointerCancel={handleStagePointerUp}
              >
                <div className="canvas-reveal">
                  <div
                    className="canvas-frame"
                    style={{
                      width: CANVAS_WIDTH,
                      height: CANVAS_HEIGHT,
                      transform: `translate(${panOffset.x}px, ${panOffset.y}px) scale(${effectiveScale})`,
                      transition: isPanning ? 'none' : undefined,
                    }}
                  >
                    <CanvasView
                      store={store}
                      width={CANVAS_WIDTH}
                      height={CANVAS_HEIGHT}
                      svgRefCallback={(node) => {
                        canvasSvgRef.current = node
                      }}
                      interactionDisabled={spacePressed || isPanning}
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
                        setEditorPoint(point)
                      }}
                      onSelectionChange={(ids) => {
                        store.setSelection(ids)
                        store.setHighlight(ids)
                        store.setFocus(ids.length === 1 ? (ids[0] ?? null) : null)
                      }}
                      onElementSelect={(id) => {
                        store.setSelection(id === null ? [] : [id])
                        store.setHighlight(id === null ? [] : [id])
                        store.setFocus(id)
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
                      onElementDoubleClick={(id) => {
                        const docElements = store.getDocument().elements
                        const element = docElements[id]
                        if (
                          element === undefined ||
                          element.type === 'image' ||
                          element.type === 'scene'
                        ) {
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
                        setEditorAlign(
                          element.type === 'shape' ? 'center' : (element.style.textAlign ?? 'left'),
                        )
                        setEditorFontSize(element.style.fontSize ?? 14)
                        setEditorAllowEmpty(isShape)
                      }}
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
                          {...(editorSize === undefined
                            ? {}
                            : { width: editorSize.width, height: editorSize.height })}
                          onCommit={handleEditorCommit}
                          onCancel={handleEditorCancel}
                        />
                      )}
                    </CanvasView>
                  </div>
                </div>

                {elementCount === 0 && (
                  <div className="canvas-empty">
                    <span className="canvas-empty-kicker">空白画布</span>
                    <strong>从一个想法开始</strong>
                    <p>选择一个模板快速开始，或在下方让 Agent 生成。</p>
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

                {/* 左上角可交互视口缩放与归因工具条 */}
                <div className="zoom-pill viewport-bar" data-testid="viewport-bar">
                  <button
                    type="button"
                    className="viewport-btn"
                    data-testid="zoom-out-btn"
                    aria-label="缩小画布"
                    title="缩小 (Ctrl/Cmd + 滚轮)"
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
                    title="放大 (Ctrl/Cmd + 滚轮)"
                    onClick={() => adjustZoom(0.1)}
                  >
                    +
                  </button>
                  <span className="viewport-divider" aria-hidden="true" />
                  <button
                    type="button"
                    className={`viewport-btn viewport-text-btn${manualScale === null && panOffset.x === 0 && panOffset.y === 0 ? ' active' : ''}`}
                    data-testid="zoom-fit-btn"
                    title="自适应舞台尺寸并居中"
                    onClick={handleFitViewport}
                  >
                    适应
                  </button>
                  <span className="viewport-divider" aria-hidden="true" />
                  <button
                    type="button"
                    className={`viewport-btn viewport-text-btn${attributionEnabled ? ' active' : ''}`}
                    data-testid="attribution-toggle-btn"
                    aria-pressed={attributionEnabled}
                    title="切换元素归因角标(区分我 / AI / 远程协作者)"
                    onClick={() => {
                      const next = !attributionEnabled
                      setAttributionEnabled(next)
                      saveAttributionEnabled(next)
                      if (!next) setAttributionFilter(null)
                    }}
                  >
                    归因
                  </button>
                </div>

                {/* 右上角归因图例与点击聚光筛选条 (A3 / P1) */}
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

                <CanvasComposer onSubmit={handleCanvasPrompt} />
              </div>

              <Inspector
                modeLabel={runtimeLabel}
                elements={elements}
                highlightedIds={snapshot.highlightedIds}
                selectedIds={snapshot.selectedIds}
                attributions={attributionEnabled ? attributionSummary.byElementId : undefined}
                onReflowScene={handleReflowScene}
                onEditScene={setEditingSceneId}
                onSelect={(id) => {
                  store.setSelection([id])
                  store.setHighlight([id])
                  store.setFocus(id)
                }}
              />
            </div>
          )}
        </section>
      )}
      {editingScene !== undefined && (
        <SceneEditor
          scene={editingScene}
          onClose={() => setEditingSceneId(null)}
          onSave={(spec) => handleSaveScene(editingScene.id, spec)}
        />
      )}

      <SettingsDrawer
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        modeOptions={modeOptions}
        activeMode={agentMode}
        onModeChange={handleModeChange}
        modeLabel={describeMode(runtimeLabel, runtimeModel)}
        runtimeLabel={runtimeLabel}
        runtimeModel={runtimeModel}
        ambientEnabled={ambientEnabled}
        workspaceDark={workspaceTheme === 'dark'}
        onWorkspaceDarkToggle={(dark) => {
          const next = dark ? 'dark' : 'light'
          setWorkspaceTheme(next)
          saveWorkspaceTheme(next)
        }}
        onAmbientToggle={(enabled) => {
          setAmbientEnabled(enabled)
          saveAmbientEnabled(enabled)
        }}
        attributionEnabled={attributionEnabled}
        onAttributionToggle={(enabled) => {
          setAttributionEnabled(enabled)
          saveAttributionEnabled(enabled)
          if (!enabled) setAttributionFilter(null)
        }}
        collabEnabled={collabStatus.mode === 'collab'}
        onCollabToggle={(enabled) => handleCollabModeChange(enabled ? 'collab' : 'standalone')}
        collabStatusText={collabSummaryText}
        onClearAllCanvas={() => {
          setSettingsOpen(false)
          setConfirmClearAllOpen(true)
        }}
        canvasCount={sessions.length}
      />
    </div>
  )
}
