/**
 * W2 选区感知局部精修与零误伤保护评测集（5 题）。
 *
 * 核心考察：当用户在多元素画布上框选局部子集并发出连线、排布或问答指令时，
 * Agent 必须严格只作用于选区目标，选区外既有元素保持 100% 零属性变更、零误删、零误连。
 */

import { createEmptyCanvasDocument, type CanvasDocument } from '../../src/shared/element'
import type { EvalCaseSpec } from '../types'

function buildFiveNodeWorkspace(docId: string): CanvasDocument {
  return {
    ...createEmptyCanvasDocument({ id: docId, title: '局部精修测试画布' }),
    elements: {
      'sel-1': {
        id: 'sel-1',
        type: 'shape',
        shapeKind: 'rectangle',
        position: { x: 100, y: 120 },
        size: { width: 150, height: 76 },
        text: '网关接入',
        style: { fill: '#e8f2ef', stroke: '#94a3b8' },
      },
      'sel-2': {
        id: 'sel-2',
        type: 'shape',
        shapeKind: 'rectangle',
        position: { x: 340, y: 180 },
        size: { width: 150, height: 76 },
        text: '权限校验',
        style: { fill: '#e8f2ef', stroke: '#94a3b8' },
      },
      'sel-3': {
        id: 'sel-3',
        type: 'shape',
        shapeKind: 'rectangle',
        position: { x: 580, y: 140 },
        size: { width: 150, height: 76 },
        text: '核心调度',
        style: { fill: '#e8f2ef', stroke: '#94a3b8' },
      },
      'keep-a': {
        id: 'keep-a',
        type: 'shape',
        shapeKind: 'rectangle',
        position: { x: 80, y: 600 },
        size: { width: 150, height: 76 },
        text: '旁路审计库 A',
        style: { fill: '#fef3c7', stroke: '#d97706' },
      },
      'keep-b': {
        id: 'keep-b',
        type: 'shape',
        shapeKind: 'rectangle',
        position: { x: 280, y: 600 },
        size: { width: 150, height: 76 },
        text: '旁路归档库 B',
        style: { fill: '#fef3c7', stroke: '#d97706' },
      },
      'keep-link': {
        id: 'keep-link',
        type: 'connector',
        fromId: 'keep-a',
        toId: 'keep-b',
        position: { x: 0, y: 0 },
        size: { width: 1, height: 1 },
        style: { stroke: '#d97706', arrowEnd: true },
      },
    },
  }
}

export const W2_TARGETED_EDIT_CASES: readonly EvalCaseSpec[] = [
  {
    id: 'w2-01-connect-selected-pair',
    category: 'W2-targeted-edit',
    title: '仅对选中的 2 个节点建立连线，严禁触碰选区外元素',
    setup: {
      document: buildFiveNodeWorkspace('doc-w2-01'),
      selectedIds: ['sel-1', 'sel-2'],
    },
    turns: [{ prompt: '帮我连接选中的两个节点' }],
    expectations: {
      mustCallTools: ['connect_elements'],
      forbiddenTools: ['delete_elements', 'arrange_elements', 'update_elements'],
      enforceZeroCollateralOutsideSelection: true,
      minFinalConnectors: 2,
      customAssert: ({ finalDocument }) => {
        const edges = Object.values(finalDocument.elements)
          .filter((el) => el.type === 'connector')
          .map((el) => `${el.fromId}->${el.toId}`)
        if (!edges.includes('sel-1->sel-2') && !edges.includes('sel-2->sel-1')) {
          return ['未在选中节点 sel-1 与 sel-2 之间创建连线']
        }
        if (edges.some((e) => e.includes('sel-3'))) {
          return ['误将未选中的 sel-3 纳入连线']
        }
        return []
      },
    },
    semanticRubric: '只连接选中的 sel-1 与 sel-2，未选中的 sel-3 与底部审计节点保持原样。',
  },
  {
    id: 'w2-02-arrange-selected-column',
    category: 'W2-targeted-edit',
    title: '仅将选中的 3 个节点纵向一列对齐排布，选区外坐标零漂移',
    setup: {
      document: buildFiveNodeWorkspace('doc-w2-02'),
      selectedIds: ['sel-1', 'sel-2', 'sel-3'],
    },
    turns: [{ prompt: '把选中的节点纵向排成一列对齐' }],
    expectations: {
      mustCallTools: ['arrange_elements'],
      forbiddenTools: ['delete_elements', 'create_scene'],
      enforceZeroCollateralOutsideSelection: true,
      disallowedFindings: ['overlapping-elements'],
      customAssert: ({ finalDocument }) => {
        const s1 = finalDocument.elements['sel-1']
        const s2 = finalDocument.elements['sel-2']
        const s3 = finalDocument.elements['sel-3']
        if (!s1 || !s2 || !s3) return ['选中元素缺失']
        const sameX =
          Math.abs(s1.position.x - s2.position.x) <= 2 &&
          Math.abs(s2.position.x - s3.position.x) <= 2
        const distinctY = s1.position.y !== s2.position.y && s2.position.y !== s3.position.y
        return sameX && distinctY ? [] : ['选中节点未按纵向同列对齐排布']
      },
    },
    semanticRubric: '仅将 sel-1/sel-2/sel-3 排成纵向一列，keep-a 与 keep-b 位置分毫不差。',
  },
  {
    id: 'w2-03-arrange-selected-grid',
    category: 'W2-targeted-edit',
    title: '仅将选中的 4 个节点按网格矩阵整理，保留旁路节点原坐标',
    setup: {
      document: {
        ...buildFiveNodeWorkspace('doc-w2-03'),
        elements: {
          ...buildFiveNodeWorkspace('doc-w2-03').elements,
          'sel-4': {
            id: 'sel-4',
            type: 'shape',
            shapeKind: 'rectangle',
            position: { x: 800, y: 190 },
            size: { width: 150, height: 76 },
            text: '结果落库',
            style: { fill: '#e8f2ef', stroke: '#94a3b8' },
          },
        },
      },
      selectedIds: ['sel-1', 'sel-2', 'sel-3', 'sel-4'],
    },
    turns: [{ prompt: '把选中的这四个元素按网格矩阵整理排布' }],
    expectations: {
      mustCallTools: ['arrange_elements'],
      forbiddenTools: ['delete_elements', 'create_scene'],
      enforceZeroCollateralOutsideSelection: true,
      disallowedFindings: ['overlapping-elements'],
    },
    semanticRubric:
      '调用 arrange_elements(layout="grid") 整理 4 个选中节点，不触碰 keep-a/keep-b。',
  },
  {
    id: 'w2-04-explain-selected-nodes',
    category: 'W2-targeted-edit',
    title: '只读解释选中元素与布局连线疑问，禁止触发任何画布写操作工具',
    setup: {
      document: buildFiveNodeWorkspace('doc-w2-04'),
      selectedIds: ['sel-1', 'sel-2'],
    },
    turns: [
      { prompt: '请解释选中元素的内容与类型' },
      {
        prompt: '请解释选中的这三个元素为什么没有对齐',
        updateSelectionBeforeTurn: ['sel-1', 'sel-2', 'sel-3'],
      },
      { prompt: '介绍下当前画布的对齐情况' },
      {
        prompt: '解释一下这两个选中元素该怎么排列',
        updateSelectionBeforeTurn: ['sel-1', 'sel-2'],
      },
    ],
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
      // 回复用元素名称指代所选元素，不再输出元素 ID（issue #149），兼容真实模型自然表述
      responseMustContain: ['网关接入', '权限校验'],
      customAssert: ({ initialDocument, finalDocument }) =>
        JSON.stringify(initialDocument.elements) === JSON.stringify(finalDocument.elements)
          ? []
          : ['只读选区解释请求不应修改任何画布元素'],
    },
    semanticRubric: '准确说明所选中的 sel-1（网关接入）与 sel-2（权限校验），画布状态零修改。',
  },
  {
    id: 'w2-05-connect-selected-triple-no-bridge',
    category: 'W2-targeted-edit',
    title: '串联选中的 3 个上游节点，不桥接未选中的旁路连通集群',
    setup: {
      document: buildFiveNodeWorkspace('doc-w2-05'),
      selectedIds: ['sel-1', 'sel-2', 'sel-3'],
    },
    turns: [{ prompt: '请串联选中的三个流程节点' }],
    expectations: {
      mustCallTools: ['connect_elements'],
      forbiddenTools: ['delete_elements', 'arrange_elements'],
      enforceZeroCollateralOutsideSelection: true,
      minFinalHealthScore: 100,
      minFinalConnectors: 3,
      customAssert: ({ finalDocument }) => {
        const edges = Object.values(finalDocument.elements)
          .filter((el) => el.type === 'connector')
          .map((el) => `${el.fromId}->${el.toId}`)
        const bridged = edges.some(
          (e) =>
            (e.includes('sel-') && e.includes('keep-')) ||
            (!e.includes('keep-a->keep-b') && e.includes('keep-')),
        )
        return bridged ? [`检测到越界桥接连线: ${edges.join(', ')}`] : []
      },
    },
    semanticRubric:
      '串联 sel-1 -> sel-2 -> sel-3 后整幅画布全部节点连通且健康分达 100，未桥接旁路集群。',
  },
  {
    id: 'w2-06-mention-targeted-arrange',
    category: 'W2-targeted-edit',
    title: '无画布选区时仅凭 @ 提及精准排布目标节点，其余元素 100% 零误伤',
    setup: {
      document: buildFiveNodeWorkspace('doc-w2-06'),
      selectedIds: [],
    },
    turns: [
      {
        mentionedIds: ['sel-1', 'sel-2'],
        prompt: '纵向排成一列对齐',
      },
    ],
    expectations: {
      mustCallTools: ['arrange_elements'],
      forbiddenTools: ['delete_elements', 'create_scene'],
      enforceZeroCollateralOutsideSelection: true,
      disallowedFindings: ['overlapping-elements'],
      customAssert: ({ finalDocument, trajectory }) => {
        const s1 = finalDocument.elements['sel-1']
        const s2 = finalDocument.elements['sel-2']
        if (!s1 || !s2) return ['被 @ 提及的目标元素缺失']
        const alignedX = Math.abs(s1.position.x - s2.position.x) <= 2
        const ctxText = trajectory.turns[0]?.contextSnapshots[0]?.text ?? ''
        const hasMentionContext = ctxText.includes('sel-1') && ctxText.includes('sel-2')
        const errs: string[] = []
        if (!alignedX) errs.push('被 @ 提及的 sel-1 与 sel-2 未纵向对齐')
        if (!hasMentionContext) errs.push('<canvas_context> 未注入 mentionedIds 目标上下文')
        return errs
      },
    },
    semanticRubric: '仅凭 @ 提及精准排布 sel-1 与 sel-2，未提及的 sel-3 与旁路审计节点零位移。',
    tags: ['at-mention'],
  },
  {
    id: 'w2-07-mention-readonly-explain',
    category: 'W2-targeted-edit',
    title: '仅挂载 @ 提及胶囊空输入直发，触发只读元素解释且零画布写入',
    setup: {
      document: buildFiveNodeWorkspace('doc-w2-07'),
      selectedIds: [],
    },
    turns: [
      {
        mentionedIds: ['sel-1', 'sel-3'],
        prompt: '',
      },
    ],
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
      // 回复用元素名称指代被提及的元素，不再输出元素 ID（issue #149），兼容真实模型自然表述
      responseMustContain: ['网关接入', '核心调度'],
      customAssert: ({ initialDocument, finalDocument }) =>
        JSON.stringify(initialDocument.elements) === JSON.stringify(finalDocument.elements)
          ? []
          : ['仅挂载 @ 提及的只读解释请求不应改写任何画布元素'],
    },
    semanticRubric: '准确解释被 @ 提及的 sel-1 与 sel-3，且全程零写工具调用。',
    tags: ['at-mention'],
  },
]
