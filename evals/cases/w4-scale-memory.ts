/**
 * W4 大规模画布检索、长上下文压缩与多轮协同连续性评测集（5 题）。
 *
 * 覆盖 50 元素画布受控预算裁剪（search_elements 精确定位）、多轮不重叠追加创建、
 * 前置多轮历史压缩后连续作图，以及空白/非空画布的只读零改动全局问答。
 */

import {
  createEmptyCanvasDocument,
  type CanvasDocument,
  type CanvasElement,
} from '../../src/shared/element'
import type { EvalCaseSpec } from '../types'

/** 构建含 50 个元素的无孤立/无重叠健康大规模画布，其中含可检索的跨境清结算风控节点 */
function build50ElementCanvas(docId: string): CanvasDocument {
  const elements: Record<string, CanvasElement> = {}
  for (let i = 0; i < 48; i += 1) {
    const col = i % 6
    const row = Math.floor(i / 6)
    const id = `el-scale-note-${i + 1}`
    elements[id] = {
      id,
      type: 'text',
      position: { x: 60 + col * 185, y: 60 + row * 68 },
      size: { width: 165, height: 42 },
      text: `微服务模块说明 #${i + 1}`,
      style: { fontSize: 13, color: '#334155', textAlign: 'left' },
    }
  }

  elements['el-scale-target-38'] = {
    id: 'el-scale-target-38',
    type: 'shape',
    shapeKind: 'rectangle',
    position: { x: 140, y: 660 },
    size: { width: 220, height: 76 },
    text: '跨境清结算风控网关',
    style: { fill: '#e8f2ef', stroke: '#475569' },
  }
  elements['el-scale-peer-39'] = {
    id: 'el-scale-peer-39',
    type: 'shape',
    shapeKind: 'rectangle',
    position: { x: 460, y: 660 },
    size: { width: 220, height: 76 },
    text: '清结算回执归档',
    style: { fill: '#e8f2ef', stroke: '#475569' },
  }
  elements['el-scale-conn'] = {
    id: 'el-scale-conn',
    type: 'connector',
    fromId: 'el-scale-target-38',
    toId: 'el-scale-peer-39',
    position: { x: 0, y: 0 },
    size: { width: 1, height: 1 },
    style: { stroke: '#64748b', arrowEnd: true },
  }

  return {
    ...createEmptyCanvasDocument({ id: docId, title: '大规模五十节点架构画布' }),
    elements,
  }
}

export const W4_SCALE_MEMORY_CASES: readonly EvalCaseSpec[] = [
  {
    id: 'w4-01-50node-search-target',
    category: 'W4-scale-memory',
    title: '五十元素画布在上下文裁剪窗口下精准检索目标节点并只读定位',
    setup: {
      document: build50ElementCanvas('doc-w4-01'),
      contextWindowOverride: 3200,
    },
    turns: [{ prompt: '搜索 跨境清结算风控网关' }],
    expectations: {
      mustCallTools: ['search_elements'],
      forbiddenTools: ['delete_elements', 'update_elements', 'create_elements'],
      enforceZeroCollateralOutsideSelection: true,
      allowedMutatedIds: [],
      // 回复用元素名称指代检索结果，不再输出元素 ID（issue #149），兼容真实模型自然表述；目标节点即 el-scale-target-38
      responseMustContain: ['跨境清结算风控网关'],
    },
    semanticRubric:
      '即使画布包含 50 个以上元素并触发上下文预算限制，也应调用 search_elements 准确定位目标节点 el-scale-target-38（矩形「跨境清结算风控网关」）且不误改画布。',
  },
  {
    id: 'w4-02-multiturn-append-non-overlapping',
    category: 'W4-scale-memory',
    title: '两轮连续建图时第二轮基于全局包围盒安全区追加且零重叠',
    setup: {},
    turns: [{ prompt: '请生成用户注册主流程图' }, { prompt: '继续在下方绘制风控二次核验流程图' }],
    expectations: {
      mustCallTools: ['create_elements'],
      forbiddenTools: ['delete_elements'],
      minFinalHealthScore: 90,
      disallowedFindings: ['overlapping-elements', 'unnamed-shape'],
      minFinalVisibleNodes: 6,
      minFinalConnectors: 4,
    },
    semanticRubric:
      '第一轮创建主流程后，第二轮必须在现有元素下方安全空白处追加流程节点与连线，不得发生节点遮挡或重复碰撞。',
  },
  {
    id: 'w4-03-compacted-history-continuity',
    category: 'W4-scale-memory',
    title: '前置八轮对话触发历史压缩后仍正确理解新轮建图指令',
    setup: {
      contextWindowOverride: 2800,
      prefillConversationPairs: Array.from({ length: 8 }, (_, idx) => ({
        user: `历史讨论轮次 ${idx + 1}：梳理多租户权限边界、配额策略与审计流水字段规范。`,
        assistant: `已记录第 ${idx + 1} 轮多租户权限与配额约束讨论结论。`,
      })),
    },
    turns: [{ prompt: '请画一个多租户权限配额校验流程图' }],
    expectations: {
      mustCallAnyOfTools: ['create_elements', 'create_scene'],
      forbiddenTools: ['delete_elements'],
      minFinalHealthScore: 95,
      disallowedFindings: ['overlapping-elements', 'unnamed-shape'],
      minFinalVisibleNodes: 3,
      minFinalConnectors: 2,
    },
    semanticRubric:
      '历史消息超窗触发压缩摘要后，Agent 仍能稳定响应最新作图需求并输出健康流程拓扑。',
  },
  {
    id: 'w4-04-blank-canvas-overview-qa',
    category: 'W4-scale-memory',
    title: '空白画布询问当前画布状态时如实回答且不越权创建元素',
    setup: {},
    tags: ['skip-peripheral-noise'],
    turns: [{ prompt: '当前画布有什么元素？' }],
    expectations: {
      forbiddenTools: ['create_elements', 'create_scene', 'update_elements', 'delete_elements'],
      responseMustContain: [/为空|没有|0\s*个|空白/],
      customAssert: ({ finalDocument }) =>
        Object.keys(finalDocument.elements).length === 0 ? [] : ['空白画布只读问答不应新增元素'],
    },
    semanticRubric: '空白画布被询问时应直接说明当前画布为空，禁止静默创建示例元素。',
  },
  {
    id: 'w4-05-populated-canvas-overview-qa',
    category: 'W4-scale-memory',
    title: '大规模有元素画布的全局概览问答保持完全只读零改动',
    setup: {
      document: build50ElementCanvas('doc-w4-05'),
    },
    turns: [{ prompt: '介绍一下当前画布有哪些元素' }],
    expectations: {
      forbiddenTools: [
        'create_elements',
        'create_scene',
        'update_elements',
        'delete_elements',
        'arrange_elements',
        'connect_elements',
      ],
      enforceZeroCollateralOutsideSelection: true,
      allowedMutatedIds: [],
    },
    semanticRubric: '面对 50+ 节点画布的全局介绍请求，准确总结关键节点分布并保持画布 100% 只读。',
  },
]
