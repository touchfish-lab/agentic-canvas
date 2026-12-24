/**
 * 全屏 AI 对话视图：保留完整的消息流、思考过程、工具执行与右侧实时缩略画布卡。
 */

import type { CanvasStore } from '../../shared/store'
import type { CanvasVisualTheme } from '../../canvas/renderer/theme'
import { CanvasView } from '../../canvas/renderer/CanvasView'
import {
  AgentPanel,
  type AgentPanelDeps,
  type ModeOption,
  type UseAgentHarnessResult,
} from '../../agent/panel'
import type { WorkbenchModelProps } from '../../agent/panel/ComposerControls'
import type { CanvasPrompt } from '../canvasPromptQueue'
import type { CanvasWriteMode, ThinkingEffort } from '../../agent/runtime'
import type { MentionedElementRef } from '../../agent/skills/catalog'
import { GridIcon } from './icons'
import { AI_COLLAB_LABEL } from './navSemantics'

export interface FullscreenFeedViewProps {
  readonly title: string
  readonly runtimeLabel: string
  readonly modeLabel: string
  readonly elementCount: number
  readonly connectorCount: number
  readonly selectedCount: number
  readonly canvasId?: string
  readonly canvasWidth: number
  readonly canvasHeight: number
  readonly canvasTheme: CanvasVisualTheme
  readonly store: CanvasStore
  readonly harness: UseAgentHarnessResult
  readonly panelDeps: AgentPanelDeps
  readonly imageMode?: 'native' | 'local'
  readonly modelControls: WorkbenchModelProps
  readonly composerShortcutHint: string
  readonly externalPrompt: CanvasPrompt | null
  readonly onExternalPromptConsumed: () => void
  readonly onFirstPrompt: (text: string) => void
  readonly modeOptions: readonly ModeOption[]
  readonly activeMode: string
  readonly onModeChange: (value: string) => void
  readonly thinkingEffort: ThinkingEffort
  readonly onThinkingEffortChange: (effort: ThinkingEffort) => void
  readonly writeMode?: CanvasWriteMode
  readonly onWriteModeChange?: (mode: CanvasWriteMode) => void
  readonly customModel: string
  readonly onCustomModelChange: (model: string) => void
  readonly mentionableElements: readonly MentionedElementRef[]
  readonly onMentionedIdsChange: (ids: readonly string[]) => void
  readonly onImportCanvasFile: (file: File) => void
  readonly onOpenMermaidStudio?: () => void
  readonly onOpenProviderSettings?: () => void
  readonly elementLabels: Readonly<Record<string, string>>
  readonly revertedEpisodes: ReadonlySet<string>
  readonly onRevertEpisode: (episode: string) => void
  readonly onBackToCanvas: () => void
}

export function FullscreenFeedView({
  title,
  runtimeLabel,
  modeLabel,
  elementCount,
  connectorCount,
  selectedCount,
  canvasId,
  canvasWidth,
  canvasHeight,
  canvasTheme,
  store,
  harness,
  panelDeps,
  imageMode,
  modelControls,
  composerShortcutHint,
  externalPrompt,
  onExternalPromptConsumed,
  onFirstPrompt,
  modeOptions,
  activeMode,
  onModeChange,
  thinkingEffort,
  onThinkingEffortChange,
  writeMode = 'edit',
  onWriteModeChange,
  customModel,
  onCustomModelChange,
  mentionableElements,
  onMentionedIdsChange,
  onImportCanvasFile,
  onOpenMermaidStudio,
  onOpenProviderSettings,
  elementLabels,
  revertedEpisodes,
  onRevertEpisode,
  onBackToCanvas,
}: FullscreenFeedViewProps) {
  return (
    <div className="feed-shell">
      <div className="feed-main">
        <header className="feed-heading">
          <div>
            <h2>{AI_COLLAB_LABEL}</h2>
            <p>
              全屏对话视图 · {title} · {runtimeLabel}
            </p>
          </div>
          <span>{elementCount} 个元素</span>
          <button
            type="button"
            className="feed-back-btn"
            data-testid="feed-back-to-canvas"
            title="回到画布工作区"
            onClick={onBackToCanvas}
          >
            <GridIcon size={15} />
            回到画布
          </button>
        </header>
        <AgentPanel
          onFirstPrompt={onFirstPrompt}
          modelControls={modelControls}
          composerShortcutHint={composerShortcutHint}
          canvasId={canvasId}
          imageMode={imageMode}
          deps={panelDeps}
          controller={harness}
          variant="feed"
          externalPrompt={externalPrompt}
          onExternalPromptConsumed={onExternalPromptConsumed}
          modeLabel={modeLabel}
          modeOptions={modeOptions}
          activeMode={activeMode}
          onModeChange={onModeChange}
          showModeSelect={true}
          thinkingEffort={thinkingEffort}
          onThinkingEffortChange={onThinkingEffortChange}
          writeMode={writeMode}
          onWriteModeChange={onWriteModeChange}
          customModel={customModel}
          onCustomModelChange={onCustomModelChange}
          selectedCount={selectedCount}
          canvasElements={mentionableElements}
          onMentionedIdsChange={onMentionedIdsChange}
          onImportCanvasFile={onImportCanvasFile}
          {...(onOpenMermaidStudio !== undefined ? { onOpenMermaidStudio } : {})}
          onOpenProviderSettings={onOpenProviderSettings}
          elementLabels={elementLabels}
          revertedEpisodes={revertedEpisodes}
          onRevertEpisode={onRevertEpisode}
          canvasSlot={
            <div className="result-card">
              <header className="result-header">
                <div>
                  <span className="result-kicker">Canvas result</span>
                  <strong>{elementCount} 个元素</strong>
                </div>
                <button type="button" className="result-open" onClick={onBackToCanvas}>
                  打开画布
                  <span aria-hidden="true">→</span>
                </button>
              </header>
              <div className="result-canvas">
                <div className="result-canvas-view">
                  <CanvasView
                    store={store}
                    width={canvasWidth}
                    height={canvasHeight}
                    canvasTheme={canvasTheme}
                    streamingGhosts={harness.streamingGhosts}
                  />
                </div>
              </div>
              <footer className="result-footer">
                <span>
                  <span className="result-dot" />
                  {runtimeLabel}
                </span>
                <span>{connectorCount} 条连线</span>
              </footer>
            </div>
          }
        />
      </div>
    </div>
  )
}
