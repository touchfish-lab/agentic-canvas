// src/app —— 组装层:页面布局、Store 与持久化装配。
// M1:首页命令行 → 画布工作区(左栏 + 中央画布 + 底部 Agent dock)。

import { useEffect, useCallback, useMemo, useRef, useState, type RefObject } from 'react'
import { createCanvasStore } from '../canvas/store'
import { attachPersistenceSaver, restoreCanvasFromStorage } from '../canvas/persistence'
import { CanvasView } from '../canvas/renderer/CanvasView'
import { useCanvasSnapshot } from '../canvas/renderer/useCanvasSnapshot'
import { InlineTextEditor } from '../canvas/interactions/InlineTextEditor'
import { AgentPanel, ModeSelect } from '../agent/panel'
import { describeMode, describeModeShort } from './modeLabel'
import { loadAgentMode, resolveAgentMode, saveAgentMode, type AgentMode } from './modePreference'
import { createAppAssembly as createPanelAssembly } from './assembly'
import { useCanvasUndo } from './useCanvasUndo'
import { createAnthropicProvider, createOpenAICompatibleProvider } from '../agent/runtime/providers'
import {
  buildConnectorElement,
  buildShapeElement,
  buildTextElement,
  buildUserCreateTransaction,
  buildUserDeleteTransaction,
  buildUserUpdateTransaction,
} from '../canvas/interactions/userTransactions'
import { LocalStorageNamespaceAdapter } from '../shared/persistence'
import type { CanvasStore } from '../shared/store'
import type { CanvasElement, Point, ShapeKind } from '../shared/element'
import type { AgentImage } from '../shared/agent-runtime'
import { Sidebar } from './ui/Sidebar'
import { useAmbientPalette } from './ui/ambient'
import { loadAmbientEnabled, saveAmbientEnabled } from './ambientPreference'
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

interface AppShell {
  readonly store: CanvasStore
  readonly storage: LocalStorageNamespaceAdapter
  readonly restoreWarning: string | undefined
  readonly runtime: ReturnType<typeof configuredRuntime>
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
      runtimeProvider: createOpenAICompatibleProvider({ baseURL }),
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
      runtimeProvider: createAnthropicProvider({ baseURL }),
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
  return { store, storage, restoreWarning: warning, runtime: configuredRuntime() }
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
 * 画布按工作区尺寸等比缩放展示(M1 固定 1200×800 逻辑坐标)。
 * 双击坐标换算仍由 CanvasView 基于 getBoundingClientRect 完成,缩放后依然准确。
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
  const [{ store, storage, restoreWarning, runtime }] = useState(createAppShell)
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
  /**
   * 首页命令行 → 工作区的切换;有恢复内容或存在恢复提示时直接进入工作区。
   * 提示只渲染在 workspace topbar,停留在首页会静默丢失(issue #33)。
   */
  const [started, setStarted] = useState(
    () =>
      Object.keys(activeSession?.document.elements ?? {}).length > 0 ||
      restoreWarning !== undefined ||
      sessionsWarning !== undefined,
  )
  /** feed:提交后的单列对话流;canvas:完整编辑器 */
  const [view, setView] = useState<'feed' | 'canvas'>(() =>
    Object.keys(activeSession?.document.elements ?? {}).length > 0 ||
    restoreWarning !== undefined ||
    sessionsWarning !== undefined
      ? 'canvas'
      : 'feed',
  )
  const [initialPrompt, setInitialPrompt] = useState<string | undefined>(undefined)
  const [initialImages, setInitialImages] = useState<readonly AgentImage[]>([])
  const [conversationKey, setConversationKey] = useState(0)
  const [canvasPrompt, setCanvasPrompt] = useState<{
    id: number
    text: string
    images?: readonly AgentImage[]
  } | null>(null)
  const [confirmNewCanvasOpen, setConfirmNewCanvasOpen] = useState(false)
  const [confirmClearAllOpen, setConfirmClearAllOpen] = useState(false)
  const [confirmCloseCanvasOpen, setConfirmCloseCanvasOpen] = useState(false)
  /** 设置抽屉(issue #57):右侧滑出,不打断当前画布 */
  const [settingsOpen, setSettingsOpen] = useState(false)
  /** 环境光效开关:关闭后 useAmbientPalette 不再漂移;偏好持久化到 localStorage */
  const [ambientEnabled, setAmbientEnabled] = useState(loadAmbientEnabled)
  const stageRef = useRef<HTMLDivElement>(null)
  const appRef = useRef<HTMLDivElement>(null)
  useAmbientPalette(appRef, ambientEnabled)
  const canvasScale = useCanvasScale(
    stageRef,
    CANVAS_WIDTH,
    CANVAS_HEIGHT,
    started && view === 'canvas',
  )

  // 挂接自动保存(刷新恢复链路的写入侧)
  useEffect(() => attachPersistenceSaver(store, storage), [store, storage])

  useEffect(() => {
    activeIdRef.current = activeId
  }, [activeId])

  const snapshot = useCanvasSnapshot(store)
  const { undo, redo, canUndo, canRedo } = useCanvasUndo(store, activeSession?.id)

  // 会话列表持久化
  useEffect(() => {
    saveCanvasSessions(sessionState)
  }, [sessionState])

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
  // 用 ref 读取 activeId,确保 reset 事件在 setState 渲染前也能落到正确会话。
  useEffect(
    () =>
      store.subscribe((snapshot) => {
        setSessionState((prev) => {
          const currentId = activeIdRef.current
          const current = prev.sessions.find((session) => session.id === currentId)
          if (!current || current.document === snapshot.document) return prev
          return {
            ...prev,
            sessions: prev.sessions.map((session) =>
              session.id === currentId
                ? { ...session, document: snapshot.document, updatedAt: Date.now() }
                : session,
            ),
          }
        })
      }),
    [store],
  )

  const elements = Object.values(snapshot.document.elements)
  const elementCount = elements.length

  /** 工具栏新建位置: 按元素数量阶梯错开, 避免完全堆叠 */
  const nextToolbarPoint = (): Point => {
    const step = (elementCount % 6) * 48
    return { x: 80 + step, y: 80 + step }
  }

  const commitCreate = (elements: readonly CanvasElement[]) => {
    store.applyTransaction(buildUserCreateTransaction(elements))
  }

  const commitUpdate = (elementId: string, patch: Record<string, unknown>) => {
    store.applyTransaction(buildUserUpdateTransaction([{ elementId, patch }]))
  }

  const handleDeleteSelected = (ids: readonly string[]) => {
    if (ids.length === 0) return
    store.applyTransaction(buildUserDeleteTransaction(ids))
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

  const handleEditorCommit = (text: string) => {
    const point = editorPoint
    const targetId = editorTargetId
    setEditorPoint(null)
    setEditorTargetId(null)
    setEditorInitialText('')
    setEditorSize(undefined)
    setEditorAlign('left')
    setEditorFontSize(14)
    if (targetId !== null) {
      commitUpdate(targetId, { text })
      return
    }
    if (point) {
      commitCreate([buildTextElement(point, text)])
    }
  }

  const handleEditorCancel = () => {
    setEditorPoint(null)
    setEditorTargetId(null)
    setEditorInitialText('')
    setEditorSize(undefined)
    setEditorAlign('left')
    setEditorFontSize(14)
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
    setCanvasPrompt(null)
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
    store.reset(next.document)
    setStarted(true)
    setView('canvas')
  }

  const doNewCanvas = () => {
    const session = createCanvasSession(`未命名画布 ${sessions.length + 1}`)
    const currentDocument = store.getDocument()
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
    setCanvasPrompt(null)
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
    setCanvasPrompt(null)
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
    setCanvasPrompt({ id: Date.now(), text, ...(images.length === 0 ? {} : { images }) })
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

  return (
    <div ref={appRef} className={`app-shell ${started ? 'is-workspace' : 'is-landing'}`}>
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
              <button type="button" className="topbar-text-btn" disabled title="导出（M2）">
                <DownloadIcon size={16} />
                导出
              </button>
              <button type="button" className="topbar-text-btn" disabled title="分享（M2）">
                <ShareIcon size={16} />
                分享
              </button>
              <div className="avatar" title="成员 B">
                B
              </div>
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
                deps={panelDeps}
                initialPrompt={initialPrompt}
                initialImages={initialImages}
                variant="feed"
                onPromptConsumed={() => {
                  setInitialPrompt(undefined)
                  setInitialImages([])
                }}
                externalPrompt={canvasPrompt}
                onExternalPromptConsumed={() => setCanvasPrompt(null)}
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
              <div className="canvas-stage" ref={stageRef}>
                <div className="canvas-reveal">
                  <div
                    className="canvas-frame"
                    style={{
                      width: CANVAS_WIDTH,
                      height: CANVAS_HEIGHT,
                      transform: `scale(${canvasScale})`,
                    }}
                  >
                    <CanvasView
                      store={store}
                      width={CANVAS_WIDTH}
                      height={CANVAS_HEIGHT}
                      onCanvasDoubleClick={(point) => setEditorPoint(point)}
                      onElementSelect={(id) => {
                        store.setSelection(id === null ? [] : [id])
                        store.setHighlight(id === null ? [] : [id])
                        store.setFocus(id)
                      }}
                      onElementMove={(id, position) => commitUpdate(id, { position })}
                      onElementResize={(id, geometry) =>
                        commitUpdate(id, {
                          position: geometry.position,
                          size: geometry.size,
                        })
                      }
                      onConnect={({ fromId, toId, fromAnchor, toAnchor }) => {
                        const elements = store.getDocument().elements
                        const from = elements[fromId]
                        const to = elements[toId]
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
                        const duplicate = Object.values(elements).some(
                          (element) =>
                            element.type === 'connector' &&
                            element.fromId === fromId &&
                            element.toId === toId,
                        )
                        if (duplicate) return
                        commitCreate([buildConnectorElement(from, to, fromAnchor, toAnchor)])
                      }}
                      onElementDoubleClick={(id) => {
                        const element = store.getDocument().elements[id]
                        if (
                          element === undefined ||
                          element.type === 'connector' ||
                          element.type === 'image' ||
                          element.type === 'scene'
                        )
                          return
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

                <div className="zoom-pill">
                  <GridIcon size={14} />
                  {Math.round(canvasScale * 100)}%
                </div>

                <CanvasComposer onSubmit={handleCanvasPrompt} />
              </div>

              <Inspector
                modeLabel={runtimeLabel}
                elements={elements}
                highlightedIds={snapshot.highlightedIds}
                onReflowScene={handleReflowScene}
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
        onAmbientToggle={(enabled) => {
          setAmbientEnabled(enabled)
          saveAmbientEnabled(enabled)
        }}
        onClearAllCanvas={() => {
          setSettingsOpen(false)
          setConfirmClearAllOpen(true)
        }}
        canvasCount={sessions.length}
      />
    </div>
  )
}
