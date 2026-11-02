// src/app —— 组装层:页面布局、Store 与持久化装配(M1 任务 5.3/6.3 联动)。
// M1 装配内容:画布 store + 刷新恢复/自动保存 + 工具栏与双击创建 + SVG 渲染;
// Agent 对话面板(B 线 Mock)经 assembly.ts 装配后挂载,并与画布共享同一 store。

import { useEffect, useState } from 'react'
import { createCanvasStore } from '../canvas/store'
import { attachPersistenceSaver, restoreCanvasFromStorage } from '../canvas/persistence'
import { CanvasView } from '../canvas/renderer/CanvasView'
import { useCanvasSnapshot } from '../canvas/renderer/useCanvasSnapshot'
import { Toolbar } from '../canvas/interactions/Toolbar'
import { InlineTextEditor } from '../canvas/interactions/InlineTextEditor'
import { AgentPanel } from '../agent/panel'
import { createAppAssembly as createPanelAssembly } from './assembly'
import {
  buildShapeElement,
  buildTextElement,
  buildUserCreateTransaction,
} from '../canvas/interactions/userTransactions'
import { LocalStorageNamespaceAdapter } from '../shared/persistence'
import type { CanvasStore } from '../shared/store'
import type { CanvasElement, Point, ShapeKind } from '../shared/element'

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

export function App() {
  const [{ store, storage, restoreWarning, panelDeps }] = useState(createAppAssembly)
  const [editorPoint, setEditorPoint] = useState<Point | null>(null)

  // 挂接自动保存(刷新恢复链路的写入侧)
  useEffect(() => attachPersistenceSaver(store, storage), [store, storage])

  const snapshot = useCanvasSnapshot(store)
  const elementCount = Object.keys(snapshot.document.elements).length

  /** 工具栏新建位置: 按元素数量阶梯错开, 避免完全堆叠 */
  const nextToolbarPoint = (): Point => {
    const step = (elementCount % 6) * 48
    return { x: 80 + step, y: 80 + step }
  }

  const commitCreate = (elements: readonly CanvasElement[]) => {
    store.applyTransaction(buildUserCreateTransaction(elements))
  }

  const handleCreateText = () => {
    commitCreate([buildTextElement(nextToolbarPoint(), '文本')])
  }

  const handleCreateShape = (kind: ShapeKind) => {
    commitCreate([buildShapeElement(nextToolbarPoint(), kind)])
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

  return (
    <div style={{ minHeight: '100vh', background: '#f1f5f9', fontFamily: 'sans-serif' }}>
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 16,
          padding: '10px 20px',
          background: '#ffffff',
          borderBottom: '1px solid #e2e8f0',
        }}
      >
        <h1 style={{ fontSize: 18, margin: 0 }}>智能画布</h1>
        <span style={{ fontSize: 13, color: '#64748b' }}>元素 {elementCount}</span>
        {restoreWarning && (
          <span
            role="alert"
            data-testid="restore-warning"
            style={{ fontSize: 13, color: '#b45309' }}
          >
            本地画布数据已损坏或版本不兼容, 已恢复为空画布
          </span>
        )}
      </header>
      <main style={{ padding: 16 }}>
        <Toolbar onCreateText={handleCreateText} onCreateShape={handleCreateShape} />
        <div style={{ marginTop: 12 }}>
          <CanvasView store={store} onCanvasDoubleClick={(point) => setEditorPoint(point)}>
            {editorPoint && (
              <InlineTextEditor
                point={editorPoint}
                onCommit={handleEditorCommit}
                onCancel={handleEditorCancel}
              />
            )}
          </CanvasView>
        </div>
        <p style={{ fontSize: 12, color: '#94a3b8', marginTop: 8 }}>
          双击画布空白处输入文本创建元素;工具栏可新增文本与图形;刷新页面自动恢复画布。
        </p>
        <section aria-label="Agent 对话面板" style={{ marginTop: '1.5rem' }}>
          <h2 style={{ fontSize: 15, margin: '0 0 8px' }}>Agent 对话(M1 Mock)</h2>
          <AgentPanel deps={panelDeps} />
        </section>
      </main>
    </div>
  )
}
