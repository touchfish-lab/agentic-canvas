import type { PlannedChanges, ToolCall } from '../../shared/tool-protocol'
import { shouldRequireDestructiveDeleteConfirm } from '../harness/middleware'
import type { HarnessEvent, HarnessPlugin } from '../harness/types'
import type { AgentPanelDeps } from './types'

/** 记录当前指令真实提交的创建草稿；支持在重试轮显式恢复前次尝试的现存草稿。 */
export class TurnDrafts implements HarnessPlugin {
  readonly name = 'turn-drafts'
  private scope?: {
    episode: string
    executeTool: AgentPanelDeps['executeTool']
    ids: Set<string>
  }
  private seededIds: Set<string> = new Set()

  onEvent(event: HarnessEvent) {
    if (event.kind === 'turn-started') {
      delete this.scope
      this.seededIds = new Set()
    }
  }

  /** 在重试轮开始时注入当前指令历次尝试中仍存活的草稿 ID，避免误触发存量批量删除保护。 */
  seedDrafts(ids: readonly string[]) {
    this.seededIds = new Set(ids.filter((id) => id.trim() !== ''))
  }

  requiresApproval(deps: AgentPanelDeps, call: ToolCall, episode: string, plan: PlannedChanges) {
    if (!deps.dryRunTool) {
      return shouldRequireDestructiveDeleteConfirm(call, plan.deletes.length)
    }
    const scope = this.scope
    const hasActiveScope = scope?.episode === episode && scope.executeTool === deps.executeTool
    if (!hasActiveScope && this.seededIds.size === 0) {
      return shouldRequireDestructiveDeleteConfirm(call, plan.deletes.length)
    }
    const historical = plan.deletes.filter(
      ({ id }) => !(hasActiveScope && scope.ids.has(id)) && !this.seededIds.has(id),
    )
    return shouldRequireDestructiveDeleteConfirm(call, historical.length)
  }

  async execute(
    deps: AgentPanelDeps,
    call: ToolCall,
    episode: string,
    plan: PlannedChanges | null,
    signal?: AbortSignal,
  ) {
    if (this.scope?.episode !== episode || this.scope.executeTool !== deps.executeTool) {
      this.scope = {
        episode,
        executeTool: deps.executeTool,
        ids: new Set(this.seededIds),
      }
      this.seededIds = new Set()
    }
    // 保留调用时的记录引用，跨轮返回的事务不能写入新一轮。
    const { ids } = this.scope
    const result = await deps.executeTool(call, episode, signal)
    if (!result.ok) return result
    const tx = result.transaction
    if (tx?.origin !== 'agent' || tx.episode !== episode || tx.reverts) return result

    for (const deletion of plan?.deletes ?? []) ids.delete(deletion.id)
    // 重排会重建场景子元素，历史场景的子元素继续受保护。
    const sceneId = call.input.sceneId
    const historicalReflow =
      call.toolName === 'reflow_scene' && (typeof sceneId !== 'string' || !ids.has(sceneId.trim()))
    for (const op of tx.operations) {
      if (op.kind === 'delete') ids.delete(op.elementId)
      if (op.kind === 'create' && !historicalReflow && typeof op.element.id === 'string') {
        ids.add(op.element.id)
      }
    }
    return result
  }
}
