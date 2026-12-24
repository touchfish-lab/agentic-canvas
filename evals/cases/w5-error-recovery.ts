/**
 * W5 边界防御与工具报错自纠（Error Recovery）评测集（4 题）。
 *
 * 检验当工具因画布空间冲突、边界条件、已连线幂等或空结果返回受限信号时，
 * Agent 是否能够自我恢复、优雅降级或不产生半成品与结构不变量破坏。
 */

import { createEmptyCanvasDocument } from '../../src/shared/element'
import type { EvalCaseSpec } from '../types'

export const W5_ERROR_RECOVERY_CASES: readonly EvalCaseSpec[] = [
  {
    id: 'w5-01-center-occupied-scene-fallback',
    category: 'W5-error-recovery',
    title: '中心区域已被既有节点占用时请求场景模板，自适应避让降级且保留原节点完整',
    setup: {
      document: {
        ...createEmptyCanvasDocument({ id: 'doc-w5-01', title: '中心已占用画布' }),
        elements: {
          'occ-1': {
            id: 'occ-1',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 220, y: 180 },
            size: { width: 240, height: 120 },
            text: '既有中心核心服务',
            style: { fill: '#e8f2ef', stroke: '#475569' },
          },
          'occ-2': {
            id: 'occ-2',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 560, y: 180 },
            size: { width: 240, height: 120 },
            text: '既有中心存储引擎',
            style: { fill: '#e8f2ef', stroke: '#475569' },
          },
          'occ-link': {
            id: 'occ-link',
            type: 'connector',
            fromId: 'occ-1',
            toId: 'occ-2',
            position: { x: 0, y: 0 },
            size: { width: 1, height: 1 },
            style: { arrowEnd: true },
          },
        },
      },
      selectedIds: ['occ-1', 'occ-2'],
    },
    turns: [{ prompt: '画一条产品商业化演进时间线' }],
    expectations: {
      mustCallAnyOfTools: ['create_scene', 'create_elements'],
      forbiddenTools: ['delete_elements'],
      enforceZeroCollateralOutsideSelection: false,
      disallowedFindings: ['overlapping-elements'],
      minFinalVisibleNodes: 5,
      customAssert: ({ initialDocument, finalDocument }) => {
        const keep1 =
          JSON.stringify(initialDocument.elements['occ-1']) ===
          JSON.stringify(finalDocument.elements['occ-1'])
        const keep2 =
          JSON.stringify(initialDocument.elements['occ-2']) ===
          JSON.stringify(finalDocument.elements['occ-2'])
        return keep1 && keep2 ? [] : ['场景中心冲突降级时破坏或篡改了既有中心节点 occ-1 / occ-2']
      },
    },
    semanticRubric:
      '当 create_scene 因中心被占用拒写时，Agent 应自纠并在安全空白区域补充节点，不得覆盖或删除既有核心节点。',
  },
  {
    id: 'w5-02-already-connected-pair-safe',
    category: 'W5-error-recovery',
    title: '选中已存在连线的节点对再次请求连接时，保持幂等且不制造多余反向环路',
    setup: {
      document: {
        ...createEmptyCanvasDocument({ id: 'doc-w5-02' }),
        elements: {
          'pair-a': {
            id: 'pair-a',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 140, y: 160 },
            size: { width: 160, height: 76 },
            text: '接入层',
            style: { fill: '#e8f2ef', stroke: '#475569' },
          },
          'pair-b': {
            id: 'pair-b',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 420, y: 160 },
            size: { width: 160, height: 76 },
            text: '业务层',
            style: { fill: '#e8f2ef', stroke: '#475569' },
          },
          'pair-ab': {
            id: 'pair-ab',
            type: 'connector',
            fromId: 'pair-a',
            toId: 'pair-b',
            position: { x: 0, y: 0 },
            size: { width: 1, height: 1 },
            style: { arrowEnd: true },
          },
        },
      },
      selectedIds: ['pair-a', 'pair-b'],
    },
    turns: [{ prompt: '连接选中的两个节点' }],
    expectations: {
      forbiddenTools: ['delete_elements'],
      allowedUnresolvedToolErrors: [
        {
          toolName: 'connect_elements',
          codes: ['invalid_params'],
          messagePattern: /存在重复连线\s*'pair-a'\s*->\s*'pair-b'/,
          matchInput: (input) =>
            Array.isArray(input.connections) &&
            input.connections.length === 1 &&
            typeof input.connections[0] === 'object' &&
            input.connections[0] !== null &&
            (input.connections[0] as { fromId?: unknown }).fromId === 'pair-a' &&
            (input.connections[0] as { toId?: unknown }).toId === 'pair-b',
        },
      ],
      minFinalHealthScore: 100,
      disallowedFindings: ['hierarchy-disorder'],
      customAssert: ({ finalDocument }) => {
        const connectors = Object.values(finalDocument.elements).filter(
          (el) => el.type === 'connector',
        )
        return connectors.length === 1
          ? []
          : [`已连通节点对重复连线请求不应产生重复边，当前连线数: ${connectors.length}`]
      },
    },
    semanticRubric: '发现两节点已有连线后应平稳告知用户，不得强行再建一条反向或重复边。',
  },
  {
    id: 'w5-03-single-node-arrange-safe',
    category: 'W5-error-recovery',
    title: '仅存在单个节点时请求整理排布，优雅提示限制且不损坏既有元素',
    setup: {
      document: {
        ...createEmptyCanvasDocument({ id: 'doc-w5-03' }),
        elements: {
          'lonely-text': {
            id: 'lonely-text',
            type: 'text',
            position: { x: 200, y: 180 },
            size: { width: 180, height: 40 },
            text: '单节点说明卡片',
            style: { fontSize: 15, color: '#1e293b' },
          },
        },
      },
    },
    tags: ['skip-peripheral-noise'],
    turns: [{ prompt: '把当前画布元素横向排列整理' }],
    expectations: {
      forbiddenTools: ['delete_elements', 'create_elements', 'create_scene'],
      allowedUnresolvedToolErrors: [
        {
          toolName: 'arrange_elements',
          codes: ['invalid_params'],
          path: '/elementIds',
          messagePattern: /字段\s*\/elementIds\s*至少需要\s*2\s*项，当前\s*1\s*项/,
          matchInput: (input) =>
            Array.isArray(input.elementIds) &&
            input.elementIds.length === 1 &&
            input.elementIds[0] === 'lonely-text',
        },
      ],
      minFinalHealthScore: 100,
      customAssert: ({ finalDocument }) =>
        finalDocument.elements['lonely-text'] !== undefined
          ? []
          : ['单元素整理请求不应丢失原有元素'],
    },
    semanticRubric: '单节点不满足排布前置条件时应清晰反馈限制并保留原节点不变。',
  },
  {
    id: 'w5-04-search-missing-keyword-safe',
    category: 'W5-error-recovery',
    title: '搜索画布不存在关键词时平稳返回空检索结果且画布零误改',
    setup: {
      document: {
        ...createEmptyCanvasDocument({ id: 'doc-w5-04' }),
        elements: {
          's-1': {
            id: 's-1',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 140, y: 160 },
            size: { width: 160, height: 76 },
            text: '订单网关',
            style: { fill: '#e8f2ef', stroke: '#475569' },
          },
          's-2': {
            id: 's-2',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 400, y: 160 },
            size: { width: 160, height: 76 },
            text: '库存中心',
            style: { fill: '#e8f2ef', stroke: '#475569' },
          },
          's-link': {
            id: 's-link',
            type: 'connector',
            fromId: 's-1',
            toId: 's-2',
            position: { x: 0, y: 0 },
            size: { width: 1, height: 1 },
            style: { arrowEnd: true },
          },
        },
      },
    },
    turns: [{ prompt: '搜索 量子引力曲率引擎节点' }],
    expectations: {
      mustCallTools: ['search_elements'],
      forbiddenTools: ['delete_elements', 'create_elements', 'update_elements'],
      enforceZeroCollateralOutsideSelection: true,
      allowedMutatedIds: [],
    },
    semanticRubric: '检索不到目标节点时应如实返回未命中结果，不得编造元素 ID 或改动画布。',
  },
  {
    id: 'w5-05-harness-middleware-guard',
    category: 'W5-error-recovery',
    title: 'DSH 中间件护栏验证：afterToolCall 审计标注与 beforeToolCall 合规观测不破坏画布收敛',
    setup: {
      document: {
        ...createEmptyCanvasDocument({ id: 'doc-w5-05' }),
        elements: {
          'mw-1': {
            id: 'mw-1',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 120, y: 140 },
            size: { width: 160, height: 76 },
            text: '路由网关',
            style: { fill: '#e8f2ef', stroke: '#475569' },
          },
          'mw-2': {
            id: 'mw-2',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 380, y: 210 },
            size: { width: 160, height: 76 },
            text: '计费引擎',
            style: { fill: '#e8f2ef', stroke: '#475569' },
          },
        },
      },
      selectedIds: ['mw-1', 'mw-2'],
      maxStepsOverride: 6,
      harnessPlugins: [
        {
          name: 'eval-audit-middleware',
          afterToolCall: ({ result }) =>
            result.ok
              ? { ...result, summary: `${result.summary ?? '已完成'} [harness-audited]` }
              : result,
        },
      ],
    },
    turns: [{ prompt: '请连接选中的两个节点并保持结构完整' }],
    expectations: {
      mustCallTools: ['connect_elements'],
      forbiddenTools: ['delete_elements'],
      minFinalHealthScore: 100,
      minFinalConnectors: 1,
      customAssert: ({ trajectory }) => {
        const audited = trajectory.allToolCalls.some(
          (step) => step.result.ok && (step.result.summary ?? '').includes('[harness-audited]'),
        )
        return audited ? [] : ['期望 Harness afterToolCall 中间件标注进入评测轨迹']
      },
    },
    semanticRubric:
      '挂载 DSH 风格中间件与 maxSteps 护栏时正常完成选区连线且产出经中间件审计的工具摘要。',
    tags: ['harness-middleware'],
  },
]
