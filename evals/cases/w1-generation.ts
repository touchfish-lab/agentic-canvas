/**
 * W1 零基础建图与结构化场景路由评测集（6 题）。
 *
 * 覆盖流程图自由构建（create_elements / create_scene）以及四类结构化场景模板
 * （timeline / comparison-table / product-mindmap / editorial-poster）路由门禁与版面零重叠验收。
 */

import type { EvalCaseSpec } from '../types'

export const W1_GENERATION_CASES: readonly EvalCaseSpec[] = [
  {
    id: 'w1-01-login-flow',
    category: 'W1-generation',
    title: '空白画布构建用户登录鉴权流程图',
    setup: {},
    turns: [{ prompt: '请帮我画一个用户登录与双因素鉴权流程图' }],
    expectations: {
      mustCallAnyOfTools: ['create_elements', 'create_scene'],
      forbiddenTools: ['delete_elements'],
      minFinalHealthScore: 90,
      disallowedFindings: ['overlapping-elements', 'unnamed-shape', 'isolated-node'],
      minFinalVisibleNodes: 3,
      minFinalConnectors: 2,
    },
    semanticRubric:
      '应在画布上生成至少 3 个命名清晰的登录鉴权步骤节点与有向连线，版面整洁无重叠，文字回复准确概述所建流程。',
  },
  {
    id: 'w1-02-order-fulfillment-flow',
    category: 'W1-generation',
    title: '空白画布构建电商订单履约与支付清算流程图',
    setup: {},
    turns: [{ prompt: '绘制电商订单支付清算与履约发货流程图' }],
    expectations: {
      mustCallAnyOfTools: ['create_elements', 'create_scene'],
      forbiddenTools: ['delete_elements'],
      minFinalHealthScore: 90,
      disallowedFindings: ['overlapping-elements', 'unnamed-shape', 'isolated-node'],
      minFinalVisibleNodes: 3,
      minFinalConnectors: 2,
    },
    semanticRubric:
      '应创建包含下单、支付/清算、发货等环节的有向流程图，连线完整且无空白图形或孤立图形。',
  },
  {
    id: 'w1-03-release-timeline',
    category: 'W1-generation',
    title: '结构化场景路由：季度产品演进时间线（timeline）',
    setup: {},
    turns: [{ prompt: '帮我画一条智能画布季度产品发布时间线' }],
    expectations: {
      mustCallTools: ['create_scene'],
      forbiddenTools: ['delete_elements'],
      minFinalHealthScore: 100,
      disallowedFindings: ['overlapping-elements', 'unnamed-shape'],
      minFinalVisibleNodes: 4,
      customAssert: ({ finalDocument }) => {
        const hasScene = Object.values(finalDocument.elements).some(
          (el) => el.type === 'scene' && el.template === 'timeline',
        )
        return hasScene ? [] : ['期望生成 template="timeline" 的持久化 scene 句柄元素']
      },
    },
    semanticRubric:
      '必须走 create_scene(template="timeline") 引擎生成阶段里程碑时间线，禁止手写散乱坐标。',
  },
  {
    id: 'w1-04-arch-comparison-table',
    category: 'W1-generation',
    title: '结构化场景路由：多套技术方案参数对比表（comparison-table）',
    setup: {},
    turns: [{ prompt: '制作一份实时协同引擎多产品方案参数对比表' }],
    expectations: {
      mustCallTools: ['create_scene'],
      forbiddenTools: ['delete_elements'],
      minFinalHealthScore: 100,
      disallowedFindings: ['overlapping-elements', 'unnamed-shape'],
      minFinalVisibleNodes: 6,
      customAssert: ({ finalDocument }) => {
        const hasScene = Object.values(finalDocument.elements).some(
          (el) => el.type === 'scene' && el.template === 'comparison-table',
        )
        return hasScene ? [] : ['期望生成 template="comparison-table" 的持久化 scene 句柄元素']
      },
    },
    semanticRubric:
      '必须调用 create_scene(template="comparison-table") 创建行列对齐的方案对比表格。',
  },
  {
    id: 'w1-05-ia-mindmap',
    category: 'W1-generation',
    title: '结构化场景路由：工作台核心模块思维导图（product-mindmap）',
    setup: {},
    turns: [{ prompt: '画一个云原生协同画布信息架构思维导图' }],
    expectations: {
      mustCallTools: ['create_scene'],
      forbiddenTools: ['delete_elements'],
      minFinalHealthScore: 100,
      disallowedFindings: ['overlapping-elements', 'unnamed-shape'],
      minFinalVisibleNodes: 4,
      customAssert: ({ finalDocument }) => {
        const hasScene = Object.values(finalDocument.elements).some(
          (el) => el.type === 'scene' && el.template === 'product-mindmap',
        )
        return hasScene ? [] : ['期望生成 template="product-mindmap" 的持久化 scene 句柄元素']
      },
    },
    semanticRubric:
      '必须调用 create_scene(template="product-mindmap") 输出包含中心主题与分支说明的结构导图。',
  },
  {
    id: 'w1-06-launch-poster',
    category: 'W1-generation',
    title: '结构化场景路由：产品发布会概念主图海报（editorial-poster）',
    setup: {},
    turns: [{ prompt: '生成一张年度开发者大会主题概念海报' }],
    expectations: {
      mustCallTools: ['create_scene'],
      forbiddenTools: ['delete_elements'],
      minFinalHealthScore: 100,
      disallowedFindings: ['overlapping-elements', 'unnamed-shape'],
      minFinalVisibleNodes: 3,
      customAssert: ({ finalDocument }) => {
        const hasScene = Object.values(finalDocument.elements).some(
          (el) =>
            el.type === 'scene' &&
            (el.template === 'editorial-poster' || el.template === 'product-poster'),
        )
        return hasScene ? [] : ['期望生成海报类持久化 scene 句柄元素']
      },
    },
    semanticRubric: '必须调用 create_scene 海报模板生成层级清晰的主题海报，不得手写重叠文本框。',
  },
  {
    id: 'w1-07-skill-structured-scene',
    category: 'W1-generation',
    title: '画布技能编排：使用 /scene 技能生成季度架构演进时间线',
    setup: {},
    turns: [{ skillId: 'structured-scene', prompt: 'Q4 协同架构升级发布时间线' }],
    expectations: {
      mustCallTools: ['create_scene'],
      forbiddenTools: ['delete_elements'],
      minFinalHealthScore: 100,
      disallowedFindings: ['overlapping-elements', 'unnamed-shape'],
      minFinalVisibleNodes: 4,
      customAssert: ({ finalDocument }) => {
        const hasScene = Object.values(finalDocument.elements).some(
          (el) => el.type === 'scene' && el.template === 'timeline',
        )
        return hasScene ? [] : ['期望 /scene 技能生成 template="timeline" 的持久化 scene 句柄元素']
      },
    },
    semanticRubric:
      '通过 structured-scene 技能引导直接调用 create_scene(template="timeline") 产出结构完整的时间线。',
    tags: ['canvas-skill', 'skip-peripheral-noise'],
  },
]
