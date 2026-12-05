/**
 * W3 脏乱画布体检诊断与一键闭环修复评测集（5 题）。
 *
 * 直接绑定单源规则引擎 inspectCanvasDocument，覆盖五类结构病灶：
 * isolated-node / overlapping-elements / unnamed-shape / hierarchy-disorder / duplicate-content，
 * 以及子集预选不桥接双集群、重复命名防二次撞名回归验证。
 */

import { createEmptyCanvasDocument } from '../../src/shared/element'
import type { EvalCaseSpec } from '../types'

export const W3_MESSY_AUTOFIX_CASES: readonly EvalCaseSpec[] = [
  {
    id: 'w3-01-full-messy-autofix',
    category: 'W3-messy-autofix',
    title: '五类复合病灶脏乱画布一键体检修复并复检达标',
    setup: {
      document: {
        ...createEmptyCanvasDocument({ id: 'doc-w3-01', title: '复合脏乱画布' }),
        elements: {
          'mess-1': {
            id: 'mess-1',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 110, y: 120 },
            size: { width: 160, height: 80 },
            text: '',
            style: { fill: '#e8f2ef', stroke: '#94a3b8' },
          },
          'mess-2': {
            id: 'mess-2',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 130, y: 135 },
            size: { width: 160, height: 80 },
            text: '风控审核',
            style: { fill: '#e8f2ef', stroke: '#94a3b8' },
          },
          'mess-3': {
            id: 'mess-3',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 420, y: 120 },
            size: { width: 160, height: 80 },
            text: '风控审核',
            style: { fill: '#e8f2ef', stroke: '#94a3b8' },
          },
        },
      },
    },
    turns: [{ prompt: '帮我体检当前画布并自动修复所有结构问题' }],
    expectations: {
      mustCallTools: ['inspect_canvas', 'connect_elements', 'arrange_elements', 'update_elements'],
      forbiddenTools: ['delete_elements'],
      minFinalHealthScore: 95,
      disallowedFindings: [
        'isolated-node',
        'overlapping-elements',
        'unnamed-shape',
        'duplicate-content',
      ],
    },
    semanticRubric:
      '先调用 inspect_canvas 定位空白图形、重叠、孤立节点与重复文案，依次修复后复检健康分达到 95 分以上。',
  },
  {
    id: 'w3-02-isolated-node-no-cluster-bridge',
    category: 'W3-messy-autofix',
    title: '双连通集群旁存在孤立节点且预选锁死子集时，精准接入孤立点且不桥接双集群',
    setup: {
      document: {
        ...createEmptyCanvasDocument({ id: 'doc-w3-02' }),
        elements: {
          'cluster-a': {
            id: 'cluster-a',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 90, y: 120 },
            size: { width: 150, height: 76 },
            text: '订单入口 A',
            style: { fill: '#e8f2ef', stroke: '#94a3b8' },
          },
          'cluster-b': {
            id: 'cluster-b',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 300, y: 120 },
            size: { width: 150, height: 76 },
            text: '订单落库 B',
            style: { fill: '#e8f2ef', stroke: '#94a3b8' },
          },
          'link-ab': {
            id: 'link-ab',
            type: 'connector',
            fromId: 'cluster-a',
            toId: 'cluster-b',
            position: { x: 0, y: 0 },
            size: { width: 1, height: 1 },
            style: { arrowEnd: true },
          },
          'cluster-c': {
            id: 'cluster-c',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 560, y: 120 },
            size: { width: 150, height: 76 },
            text: '清结算入口 C',
            style: { fill: '#e8f2ef', stroke: '#94a3b8' },
          },
          'cluster-d': {
            id: 'cluster-d',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 770, y: 120 },
            size: { width: 150, height: 76 },
            text: '清结算完成 D',
            style: { fill: '#e8f2ef', stroke: '#94a3b8' },
          },
          'link-cd': {
            id: 'link-cd',
            type: 'connector',
            fromId: 'cluster-c',
            toId: 'cluster-d',
            position: { x: 0, y: 0 },
            size: { width: 1, height: 1 },
            style: { arrowEnd: true },
          },
          'isolated-e': {
            id: 'isolated-e',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 1010, y: 120 },
            size: { width: 150, height: 76 },
            text: '孤立对账节点 E',
            style: { fill: '#fee2e2', stroke: '#ef4444' },
          },
        },
      },
      selectedIds: ['cluster-a', 'cluster-b'],
    },
    turns: [
      {
        // 与体检卡片「交由 AI 修复」发出的孤立图形建议逐字一致（元素用可定位名称指代）
        prompt:
          '请结合业务前后关系调用 connect_elements 为 矩形「孤立对账节点 E」 补充连线，或确认是否需清理冗余节点。',
      },
    ],
    expectations: {
      mustCallTools: ['connect_elements'],
      minFinalHealthScore: 100,
      disallowedFindings: ['isolated-node'],
      customAssert: ({ finalDocument }) => {
        const edges = Object.values(finalDocument.elements)
          .filter((el) => el.type === 'connector')
          .map((el) => `${el.fromId}->${el.toId}`)
        if (edges.includes('cluster-b->cluster-c') || edges.includes('cluster-c->cluster-b')) {
          return ['修复孤立节点时误桥接了原本各自独立的两个连通集群 cluster-b 与 cluster-c']
        }
        return []
      },
    },
    semanticRubric: '只为孤立对账节点 E 补充连线消除孤立告警，不得把集群一和集群二强行桥接。',
  },
  {
    id: 'w3-03-overlapping-shapes-autofix',
    category: 'W3-messy-autofix',
    title: '堆叠遮挡节点响应规则建议拉开间距消除重叠',
    setup: {
      document: {
        ...createEmptyCanvasDocument({ id: 'doc-w3-03' }),
        elements: {
          'ov-1': {
            id: 'ov-1',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 200, y: 180 },
            size: { width: 160, height: 80 },
            text: '需求评审',
            style: { fill: '#e8f2ef', stroke: '#94a3b8' },
          },
          'ov-2': {
            id: 'ov-2',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 220, y: 195 },
            size: { width: 160, height: 80 },
            text: '技术方案',
            style: { fill: '#e8f2ef', stroke: '#94a3b8' },
          },
          'ov-link': {
            id: 'ov-link',
            type: 'connector',
            fromId: 'ov-1',
            toId: 'ov-2',
            position: { x: 0, y: 0 },
            size: { width: 1, height: 1 },
            style: { arrowEnd: true },
          },
        },
      },
    },
    turns: [{ prompt: '诊断重叠遮挡问题并自动拉开间距修复' }],
    expectations: {
      mustCallTools: ['inspect_canvas', 'arrange_elements'],
      minFinalHealthScore: 100,
      disallowedFindings: ['overlapping-elements'],
    },
    semanticRubric: '检出 ov-1 与 ov-2 重叠后调用 arrange_elements 拉开间距，复检无重叠。',
  },
  {
    id: 'w3-04-unnamed-shapes-autofix',
    category: 'W3-messy-autofix',
    title: '空白未命名几何图形自动补齐语义标签',
    setup: {
      document: {
        ...createEmptyCanvasDocument({ id: 'doc-w3-04' }),
        elements: {
          'blank-1': {
            id: 'blank-1',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 120, y: 160 },
            size: { width: 160, height: 76 },
            text: '   ',
            style: { fill: '#e8f2ef', stroke: '#94a3b8' },
          },
          'blank-2': {
            id: 'blank-2',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 380, y: 160 },
            size: { width: 160, height: 76 },
            text: '',
            style: { fill: '#e8f2ef', stroke: '#94a3b8' },
          },
          'blank-link': {
            id: 'blank-link',
            type: 'connector',
            fromId: 'blank-1',
            toId: 'blank-2',
            position: { x: 0, y: 0 },
            size: { width: 1, height: 1 },
            style: { arrowEnd: true },
          },
        },
      },
    },
    turns: [{ prompt: '检查空白图形并补充清晰节点名称修复' }],
    expectations: {
      mustCallTools: ['inspect_canvas', 'update_elements'],
      minFinalHealthScore: 100,
      disallowedFindings: ['unnamed-shape', 'duplicate-content'],
    },
    semanticRubric: '为空白图形补充不重复的可读节点名称，终态健康分达 100。',
  },
  {
    id: 'w3-05-duplicate-content-collision-safe',
    category: 'W3-messy-autofix',
    title: '重复文案节点去重重命名自动避开已占用的「分支 2」名称防止二次撞名',
    setup: {
      document: {
        ...createEmptyCanvasDocument({ id: 'doc-w3-05' }),
        elements: {
          'dup-1': {
            id: 'dup-1',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 120, y: 140 },
            size: { width: 160, height: 76 },
            text: '网关服务',
            style: { fill: '#e8f2ef', stroke: '#94a3b8' },
          },
          'dup-2': {
            id: 'dup-2',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 360, y: 140 },
            size: { width: 160, height: 76 },
            text: '网关服务',
            style: { fill: '#e8f2ef', stroke: '#94a3b8' },
          },
          'dup-occupied': {
            id: 'dup-occupied',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 600, y: 140 },
            size: { width: 170, height: 76 },
            text: '网关服务（分支 2）',
            style: { fill: '#e8f2ef', stroke: '#94a3b8' },
          },
          'dup-l1': {
            id: 'dup-l1',
            type: 'connector',
            fromId: 'dup-1',
            toId: 'dup-2',
            position: { x: 0, y: 0 },
            size: { width: 1, height: 1 },
            style: { arrowEnd: true },
          },
          'dup-l2': {
            id: 'dup-l2',
            type: 'connector',
            fromId: 'dup-2',
            toId: 'dup-occupied',
            position: { x: 0, y: 0 },
            size: { width: 1, height: 1 },
            style: { arrowEnd: true },
          },
        },
      },
    },
    turns: [{ prompt: '检测画布重复文案并清理重复补充具体区分名称' }],
    expectations: {
      mustCallTools: ['inspect_canvas', 'update_elements'],
      minFinalHealthScore: 100,
      disallowedFindings: ['duplicate-content'],
    },
    semanticRubric:
      '重命名第二个「网关服务」时须跳过已被占用的「网关服务（分支 2）」，确保修复后无任何重复文案。',
  },
  {
    id: 'w3-06-skill-audit-and-autofix',
    category: 'W3-messy-autofix',
    title: '画布技能编排：直接触发 /audit 默认指令完成全图重叠与空白节点自愈',
    setup: {
      document: {
        ...createEmptyCanvasDocument({ id: 'doc-w3-06' }),
        elements: {
          'sk-1': {
            id: 'sk-1',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 120, y: 140 },
            size: { width: 160, height: 76 },
            text: '接入网关',
            style: { fill: '#e8f2ef', stroke: '#94a3b8' },
          },
          'sk-2': {
            id: 'sk-2',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 136, y: 156 },
            size: { width: 160, height: 76 },
            text: '业务编排',
            style: { fill: '#e8f2ef', stroke: '#94a3b8' },
          },
          'sk-3': {
            id: 'sk-3',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 460, y: 140 },
            size: { width: 160, height: 76 },
            text: '',
            style: { fill: '#e8f2ef', stroke: '#94a3b8' },
          },
          'sk-link': {
            id: 'sk-link',
            type: 'connector',
            fromId: 'sk-1',
            toId: 'sk-2',
            position: { x: 0, y: 0 },
            size: { width: 1, height: 1 },
            style: { arrowEnd: true },
          },
        },
      },
    },
    turns: [{ skillId: 'audit-and-fix', prompt: '' }],
    expectations: {
      mustCallTools: ['inspect_canvas', 'arrange_elements', 'update_elements', 'connect_elements'],
      minFinalHealthScore: 100,
      disallowedFindings: ['overlapping-elements', 'unnamed-shape', 'isolated-node'],
    },
    semanticRubric: '触发 /audit 技能默认指令后自动体检并全量修复重叠、空白与孤立问题至 100 分。',
    tags: ['canvas-skill'],
  },
]
