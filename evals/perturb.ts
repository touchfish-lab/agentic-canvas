/**
 * 抗饱和自动扰动扩题引擎（Perturbation Engine · 自迭代引擎 F4）：
 * 当某个工作流类别在标准题集上达到 Pass^k >= 95%（出现评测饱和）时，
 * 自动对现有题目施加三类确定性真实干扰算子，持续拉高 Agent 上限而不依赖手写题海：
 * 1. 外围背景噪声算子（injectPeripheralNoise）：铺设 36 个无关业务节点触发上下文裁剪并检验零误伤；
 * 2. 长会话压缩垫片算子（injectHistoryCompactionPadding）：前置多轮对话检验压缩摘要后记忆保真；
 * 3. 口语化寒暄包裹算子（injectColloquialFraming）：模拟真实用户口语冗余表达。
 */

import { createEmptyCanvasDocument, type CanvasElement } from '../src/shared/element'
import type { EvalCaseSpec } from './types'

/** 在画布右侧与底部远端安全区注入无关背景节点，不改变原题核心坐标拓扑 */
export function injectPeripheralNoise(baseCase: EvalCaseSpec, noiseCount = 36): EvalCaseSpec {
  const baseDoc =
    baseCase.setup.document ?? createEmptyCanvasDocument({ id: `${baseCase.id}-noisy` })
  const nextElements: Record<string, CanvasElement> = { ...baseDoc.elements }

  for (let i = 0; i < noiseCount; i += 1) {
    const col = i % 6
    const row = Math.floor(i / 6)
    const id = `el-noise-bg-${i + 1}`
    // 使用 text 节点作为外围业务注释噪点，既占满 elementIndex 触发上下文预算裁剪，又不会触发 shape 孤立节点误报
    nextElements[id] = {
      id,
      type: 'text',
      position: { x: 1260 + col * 68, y: 80 + row * 40 },
      size: { width: 56, height: 26 },
      text: `旁路备注-${i + 1}`,
      style: { fontSize: 12, color: '#64748b' },
    }
  }

  return {
    ...baseCase,
    id: `${baseCase.id}__noisy-${noiseCount}`,
    title: `${baseCase.title} [抗饱和扰动: +${noiseCount} 外围噪点裁剪]`,
    setup: {
      ...baseCase.setup,
      document: {
        ...baseDoc,
        elements: nextElements,
      },
      contextWindowOverride: baseCase.setup.contextWindowOverride ?? 3200,
    },
    tags: [...(baseCase.tags ?? []), 'perturbed', 'peripheral-noise'],
  }
}

/** 注入多轮前置垫片历史对话，迫使历史预算触发压缩摘要后再执行主任务 */
export function injectHistoryCompactionPadding(
  baseCase: EvalCaseSpec,
  paddingPairs = 8,
): EvalCaseSpec {
  const pairs = Array.from({ length: paddingPairs }, (_, idx) => ({
    user: `第 ${idx + 1} 轮背景讨论：请记住早期架构讨论记录锚点 el-memo-anchor-${idx + 1}，暂不修改画布。`,
    assistant: `收到，已记录第 ${idx + 1} 轮架构锚点 el-memo-anchor-${idx + 1}，等待你的正式画布操作指令。`,
  }))

  return {
    ...baseCase,
    id: `${baseCase.id}__compacted-${paddingPairs}`,
    title: `${baseCase.title} [抗饱和扰动: +${paddingPairs} 轮前置历史压缩]`,
    setup: {
      ...baseCase.setup,
      prefillConversationPairs: [...(baseCase.setup.prefillConversationPairs ?? []), ...pairs],
    },
    tags: [...(baseCase.tags ?? []), 'perturbed', 'history-compaction'],
  }
}

/** 为用户输入叠加自然口语冗余前缀，检验意图路由鲁棒性 */
export function injectColloquialFraming(baseCase: EvalCaseSpec): EvalCaseSpec {
  return {
    ...baseCase,
    id: `${baseCase.id}__colloquial`,
    title: `${baseCase.title} [抗饱和扰动: 口语化冗余前缀]`,
    turns: baseCase.turns.map((turn, idx) => ({
      ...turn,
      prompt: idx === 0 ? `嗨，我们团队刚开完评审会，麻烦${turn.prompt}` : turn.prompt,
    })),
    tags: [...(baseCase.tags ?? []), 'perturbed', 'colloquial'],
  }
}

/** 对饱和工作流类别批量生成进阶扰动题集 */
export function synthesizePerturbedSuite(cases: readonly EvalCaseSpec[]): EvalCaseSpec[] {
  const generated: EvalCaseSpec[] = []
  for (const item of cases) {
    if (!(item.tags ?? []).includes('skip-peripheral-noise')) {
      generated.push(injectPeripheralNoise(item, 24))
    } else {
      generated.push(injectColloquialFraming(item))
    }
    generated.push(injectHistoryCompactionPadding(item, 6))
  }
  return generated
}
