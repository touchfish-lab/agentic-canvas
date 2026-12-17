# V2回归04 AgentHarness代码剖析

- 判定：**WARN**；轮次：2/2 完成；此批回归并非全绿。
- 场景验收：代码结构图（Harness 流程/中间件/护栏）清晰；第 2 轮补齐 before/after waterfall 失败分支，长英文标识符卡片不被生硬劈断或溢出

![V2回归04 最终画布截图](../screenshots/V2%E5%9B%9E%E5%BD%9204-AgentHarness%E4%BB%A3%E7%A0%81%E5%89%96%E6%9E%90.png)

## 复现前置

1. 打开 http://localhost:5173/，新建画布并使用原回归中的在线模型配置。
2. 不改写以下任一轮提示词，按顺序发送。每轮等待运行状态结束并记录元素数、工具调用及错误。

## 第 1 轮

提示词原文：

import { normalizeUserInput } from '../userInput'
import { turnConvergence } from './middleware'
/**
 * AgentHarness(M2 任务 1.1~1.4 + PR-C DSH 架构升级)。
 *
 * 职责边界:
 * - 拥有一次 turn 的完整 Runtime 消费与 tool-call/resume 循环;
 * - 支持 DSH 风格 beforeToolCall / afterToolCall 插件中间件瀑布流;
 * - 内置单轮默认 10 分钟运行时长上限（maxTurnDurationMs）、可选 maxSteps 步数上限与连续相同工具报错死循环熔断器，明确产出 stopReason;
 * - 支持运行中实时 Steering（harness.steer），无需强行中止即可在下一步注入纠偏指令;
 * - UI 只消费 HarnessEvent,不直接 for-await Runtime;
 * - session/记忆由插件观察事件后写入,harness 本身不持有 UI 状态。
 */

import type { AgentError, AgentHistoryMessage, AgentImage } from '../../shared/agent-runtime'
import type { ToolCall, ToolExecutionResult } from '../../shared/tool-protocol'
import type { ContextSnapshot } from '../context/types'
import { planStep, type StepPlanner } from '../runtime/step-planner'
import type { SteppableRuntime } from '../runtime/step-runtime'
import {
  DEFAULT_MAX_CONSECUTIVE_TOOL_ERRORS,
  DEFAULT_MAX_TURN_DURATION_MS,
  formatTurnDurationLabel,
  runAfterToolCallWaterfall,
  runBeforeToolCallWaterfall,
  toolErrorSignature,
} from './middleware'
import type { AgentHarnessDeps, HarnessEvent, HarnessPlugin, HarnessState } from './types'

async function* emptyEvents(): AsyncIterable<HarnessEvent> {
  // 空输入不产生任何事件
}

let turnSeq = 0

function createTurnId(): string {
  turnSeq += 1
  return `turn-${Date.now()}-${turnSeq}`
}

function isSteppableRuntime(
  runtime: AgentHarnessDeps['runtime'],
): runtime is AgentHarnessDeps['runtime'] & SteppableRuntime {
  const candidate = runtime as unknown as Partial<SteppableRuntime>
  return (
    typeof candidate.beginTurn === 'function' &&
    typeof candidate.prepareStep === 'function' &&
    typeof candidate.streamStep === 'function' &&
    typeof candidate.resume === 'function' &&
    typeof candidate.endTurn === 'function'
  )
}

function normalizeToolFailure(call: ToolCall, error: unknown): ToolExecutionResult {
  return {
    ok: false,
    toolName: call.toolName,
    callId: call.callId,
    code: 'execution_failed',
    message: `工具桥接执行异常:${error instanceof Error ? error.message : String(error)}`,
  }
}

/**
 * 已被取消的 tool-call:返回失败结果而不是静默丢弃,
 * 保证 session 里 tool-call 与 tool-result 仍然配对(否则后续 turn 会被 provider 拒收)。
 */
function abortedToolResult(call: ToolCall): ToolExecutionResult {
  return {
    ok: false,
    toolName: call.toolName,
    callId: call.callId,
    code: 'execution_failed',
    message: '已取消本轮生成,工具未执行',
  }
}

interface ActiveTurn {
  readonly id: string
  readonly controller: AbortController
  readonly startedAt: number
  timedOut: boolean
}

export class AgentHarness {
  private readonly runtime: AgentHarnessDeps['runtime']
  private readonly executeTool: AgentHarnessDeps['executeTool']
  private readonly guardToolCall: AgentHarnessDeps['guardToolCall']
  private readonly plugins: readonly HarnessPlugin[]
  private readonly history?: () => readonly AgentHistoryMessage[]
  private readonly context?: () => ContextSnapshot | undefined
  private readonly stepPlanner: StepPlanner
  private readonly maxSteps: number | null
  private readonly maxTurnDurationMs: number | null
  private readonly maxConsecutiveToolErrors: number
  /** Runtime 若支持注入取消信号,stop() 才能中断卡住的上游请求。 */
  private readonly abortable:
    | {
        setAbortSignal(signal: AbortSignal | undefined): void
        clearAbortSignal?(signal: AbortSignal | undefined): void
      }
    | undefined
  private activeTurn: ActiveTurn | null = null
  private lastInput: { readonly text: string; readonly images?: readonly AgentImage[] } | null =
    null
  /** 本轮 create_elements 已尝试创建的散元素数(含被门禁拒绝的调用)。 */
  private createdElementsInTurn = 0
  /** 当前 turn 内的第几次模型 step;用于执行记录与 DSH 风格追踪。 */
  private currentStep = 0
  /** 运行中实时 Steering 队列：按入队顺序在下一步模型请求前注入。 */
  private steerQueue: string[] = []

  constructor(deps: AgentHarnessDeps) {
    this.runtime = deps.runtime
    this.executeTool = deps.executeTool

分析这段 AgentHarness 代码的状态流转、工具调用拦截瀑布流与超时熔断机制，画出清晰的模块调用与状态流转图

## 第 2 轮

提示词原文：

补全 runBeforeToolCallWaterfall 和 runAfterToolCallWaterfall 拦截失败时的分支走向，并优化包含长英文函数名与常量名（如 DEFAULT_MAX_TURN_DURATION_MS）的卡片宽度与换行

## 实测

- 实际画布：V3-V2回归04-AgentHarness代码剖析；判定：**WARN**；重叠计数：0；文字裁切：无文字裁切或溢出卡片边界现象，但④模块菱形内两个全大写长常量名存在单词中间生硬劈断（DEFAULT_MAX_TURN_DURATIO / N_MS、CONSECUTIVE_TOOL_ERR / ORS?）。
- 对照结果：1. 代码结构图清晰度：完整拆分为①职责边界与外部依赖、②turn生命周期与实时Steering、③工具拦截瀑布流、④超时/步数/错循环熔断4个分层模块，状态流转与拦截逻辑准确且忠实于截断代码边界（未编造 stop/steer/middleware 内部源码）。2. 第2轮瀑布流失败分支：已补齐 runBeforeToolCallWaterfall 与 runAfterToolCallWaterfall 抛异常时的短路/保留结果分支及 ok:false 汇合节点，但新节点落位在全图最底端（④之下）而非③正下方，连线跨区过长。3. 长英文标识符排版：runBeforeToolCallWaterfall/runAfterToolCallWaterfall 已按驼峰合理断行且矩形卡片无溢出，但菱形内的 DEFAULT_MAX_TURN_DURATION_MS 与 DEFAULT_MAX_CONSECUTIVE_TOOL_ERRORS 仍存在单词中间生硬折行。
- 第 1 轮：完成，耗时 82 秒，工具调用 11，结束元素数 92。 错误：第2步工具调用失败（已自动纠偏完成，无整体重试按钮）：invalid_params:第 1 个元素 的 tempId 't-h1' 缺少 'tmp-' 前缀:请以 'tmp-' 开头命名调用内临时引用(/elements/0/tempId)
- 第 2 轮：完成，耗时 115.3 秒，工具调用 54，结束元素数 99。第2轮已补齐 runBeforeToolCallWaterfall 与 runAfterToolCallWaterfall 的异常失败分支及 ok:false 汇合节点，并按驼峰断行优化了矩形函数名卡片，但新增失败分支节点被追加到全图最底部（④之下），且菱形内长英文常量名仍被生硬劈断。 错误：第13/35/36步工具调用失败（均已自动纠偏完成，无整体重试按钮）：第13步 invalid_params:终点元素 'tmp-f-before' 不存在；第35步 invalid_params:存在未知字段 highlights；第36步 invalid_params:每个 update 至少提供一个要修改的字段

## 可观察问题

- 第1轮与第2轮执行记录均显示「含失败」（第1轮第2步 tempId 't-h1' 缺少 'tmp-' 前缀；第2轮第13步引用不存在的 'tmp-f-before'、第35步传未知字段 highlights、第36步传空 update），虽均由模型自动纠偏完成且无整体重试按钮，但导致第2轮工具调用达54次、耗时115.3秒。
- 第2轮调整宽度后，④模块两张菱形卡片中的长英文常量名依然被生硬劈断换行：DEFAULT_MAX_TURN_DURATION_MS 被拆为「DEFAULT_MAX_TURN_DURATIO / N_MS」，DEFAULT_MAX_CONSECUTIVE_TOOL_ERRORS 被拆为「CONSECUTIVE_TOOL_ERR / ORS?」。
- 第2轮补全的3个瀑布流失败分支节点（「beforeToolCall 瀑布抛异常…」「afterToolCall 瀑布抛异常…」「两路均落为 ok:false 工具结果…」）未置于③模块瀑布流节点正下方，而是被追加到全图最底端（④熔断模块之下），且③模块两个瀑布流节点偏右布局，导致多条「插件抛异常」长连线跨块纵穿至画布底部并伴随多处连线交叉。
- 体检胶囊提示「检出 1 处问题 · 层级 1」（健康度 82），详情显示存在 5 条连线纵向层级逆序（含 step++ → prepareStep 循环回线及 ToolCall → runBeforeToolCallWaterfall 跨块连线）。

## 复测断言

- 对每轮按场景验收逐项对照画布最终内容、实际元素/连接关系和助手回执。
- 截图记录最终适应视图；几何/网络结论以回归采集记录为准，截图本身不代表 Network 面板证据。
