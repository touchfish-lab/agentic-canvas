// src/app —— 组装层:页面布局、Store 与持久化装配。
// M1:首页命令行 → 画布工作区(左栏 + 中央画布 + 底部 Agent dock)。

import { useEffect, useRef, useState, type RefObject } from 'react'
import { createCanvasStore } from '../canvas/store'
import { attachPersistenceSaver, restoreCanvasFromStorage } from '../canvas/persistence'
import { CanvasView } from '../canvas/renderer/CanvasView'
import { useCanvasSnapshot } from '../canvas/renderer/useCanvasSnapshot'
import { InlineTextEditor } from '../canvas/interactions/InlineTextEditor'
import { AgentPanel } from '../agent/panel'
import { AGENT_THREAD_STORAGE_KEY } from '../agent/panel/storage'
import { createAppAssembly as createPanelAssembly } from './assembly'
import {
  buildShapeElement,
  buildTextElement,
  buildUserCreateTransaction,
} from '../canvas/interactions/userTransactions'
import { LocalStorageNamespaceAdapter } from '../shared/persistence'
import type { CanvasStore } from '../shared/store'
import type { CanvasElement, Point, ShapeKind } from '../shared/element'
import { Sidebar } from './ui/Sidebar'
import { useAmbientPalette } from './ui/ambient'
import { LandingHero } from './ui/LandingHero'
import { TEMPLATES, createTemplateElements, type TemplateId } from './templates'
import { TemplatePreview } from './ui/TemplatePreview'
import { Inspector } from './ui/Inspector'
import {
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

interface AppAssembly {
  readonly store: CanvasStore
  readonly storage: LocalStorageNamespaceAdapter
  readonly restoreWarning: string | undefined
  readonly panelDeps: ReturnType<typeof createPanelAssembly>['panelDeps']
}

/** 创建 store 并在首次渲染前完成启动恢复(任务 5.3);面板装配复用同一 store */
function createAppAssembly(): AppAssembly {
  const storage = new LocalStorageNamespaceAdapter()
  const store = createCanvasStore()
  const { warning } = restoreCanvasFromStorage(store, storage)
  const { panelDeps } = createPanelAssembly(store)
  return { store, storage, restoreWarning: warning, panelDeps }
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
      setScale(Math.min(availableWidth / width, availableHeight / height, 1))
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
  const [{ store, storage, restoreWarning, panelDeps }] = useState(createAppAssembly)
  const [editorPoint, setEditorPoint] = useState<Point | null>(null)
  /** 首页命令行 → 工作区的切换;有恢复内容时直接进入编辑器,避免刷新后“藏起画布” */
  const [started, setStarted] = useState(() => Object.keys(store.getDocument().elements).length > 0)
  /** feed:提交后的单列对话流;canvas:完整编辑器 */
  const [view, setView] = useState<'feed' | 'canvas'>(() =>
    Object.keys(store.getDocument().elements).length > 0 ? 'canvas' : 'feed',
  )
  const [initialPrompt, setInitialPrompt] = useState<string | undefined>(undefined)
  const [conversationKey, setConversationKey] = useState(0)
  const stageRef = useRef<HTMLDivElement>(null)
  const appRef = useRef<HTMLDivElement>(null)
  useAmbientPalette(appRef)
  const canvasScale = useCanvasScale(
    stageRef,
    CANVAS_WIDTH,
    CANVAS_HEIGHT,
    started && view === 'canvas',
  )

  // 挂接自动保存(刷新恢复链路的写入侧)
  useEffect(() => attachPersistenceSaver(store, storage), [store, storage])

  const snapshot = useCanvasSnapshot(store)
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
    setEditorPoint(null)
    if (point) {
      commitCreate([buildTextElement(point, text)])
    }
  }

  const handleEditorCancel = () => {
    setEditorPoint(null)
  }

  /** 首页命令行或侧栏入口进入画布;prompt 会由 AgentPanel 挂载后自动执行 */
  const startWorkspace = (prompt?: string) => {
    setInitialPrompt(prompt)
    setView(prompt === undefined ? 'canvas' : 'feed')
    setStarted(true)
  }

  /** 清空画布并重置对话线程,开始一张真正的新画布 */
  const handleNewCanvas = () => {
    if (elementCount > 0 && !window.confirm('新建画布会清空当前画布和对话记录，确定继续吗？')) {
      return
    }
    window.localStorage.removeItem(AGENT_THREAD_STORAGE_KEY)
    store.reset()
    setConversationKey((key) => key + 1)
    setInitialPrompt(undefined)
    setEditorPoint(null)
    setView('canvas')
    setStarted(true)
  }

  const showCanvas = () => {
    setStarted(true)
    setView('canvas')
  }

  /** 回到对话流,并把执行记录滚到可视区 */
  const showHistory = () => {
    setStarted(true)
    setView('feed')
    window.setTimeout(() => {
      document.querySelector('.execution-log')?.scrollIntoView?.({ block: 'start' })
    }, 0)
  }

  /** 侧栏的 “Agent / 新建画布 / 执行历史” 统一回到对话流并聚焦输入 */
  const focusAgent = () => {
    if (view === 'canvas') {
      setView('feed')
      window.setTimeout(() => {
        document
          .querySelector<HTMLInputElement | HTMLTextAreaElement>('[data-agent-input]')
          ?.focus()
      }, 0)
      return
    }
    document.querySelector<HTMLInputElement | HTMLTextAreaElement>('[data-agent-input]')?.focus()
  }

  return (
    <div ref={appRef} className={`app-shell ${started ? 'is-workspace' : 'is-landing'}`}>
      <Sidebar
        onCreateText={handleCreateText}
        onCreateShape={handleCreateShape}
        onFocusAgent={focusAgent}
        onNewCanvas={handleNewCanvas}
        onShowCanvas={showCanvas}
        onShowHistory={showHistory}
        activeView={started ? view : null}
      />

      {!started ? (
        <LandingHero onSubmit={startWorkspace} onStartBlank={() => startWorkspace()} />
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
                <h1>未命名画布</h1>
                <span className="autosave">
                  <span className="autosave-dot" />
                  已自动保存
                </span>
              </div>
            </div>

            <div className="topbar-actions">
              {restoreWarning && (
                <span role="alert" data-testid="restore-warning" className="restore-warning">
                  本地数据已损坏, 已恢复为空画布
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
              <span className="count-pill">元素 {elementCount}</span>
              <span className="mode-pill">
                <span className="mode-dot" />
                Mock
              </span>
              <div className="icon-group">
                <button type="button" className="icon-btn" disabled title="撤销（M2）">
                  <UndoIcon size={17} />
                </button>
                <button type="button" className="icon-btn" disabled title="重做（M2）">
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

          <div className={`feed-shell${view === 'feed' ? '' : ' view-hidden'}`}>
            <div className="feed-main">
              <header className="feed-heading">
                <div>
                  <h2>Today</h2>
                  <p>未命名画布 · Mock 模式</p>
                </div>
                <span>{elements.length} 个元素</span>
              </header>
              <AgentPanel
                key={conversationKey}
                deps={panelDeps}
                initialPrompt={initialPrompt}
                variant="feed"
                onPromptConsumed={() => setInitialPrompt(undefined)}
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
                          Mock 模式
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
                    >
                      {editorPoint && (
                        <InlineTextEditor
                          point={editorPoint}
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
                    <p>选择一个模板快速开始，或返回对话让 Agent 生成。</p>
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

                <button type="button" className="canvas-agent-cta" onClick={focusAgent}>
                  <SparklesIcon size={15} />让 Agent 修改
                </button>
              </div>

              <Inspector
                elements={elements}
                highlightedIds={snapshot.highlightedIds}
                onSelect={(id) => {
                  store.setHighlight([id])
                  store.setFocus(id)
                }}
              />
            </div>
          )}
        </section>
      )}
    </div>
  )
}
