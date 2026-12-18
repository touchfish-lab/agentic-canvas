import type { GanttSpec } from '../types'

export const ganttFixture: GanttSpec = {
  template: 'gantt',
  title: '移动端 App 改版 · 7 周交付计划',
  subtitle: '从范围确认到正式发布，按工作流追踪关键依赖与交付节点',
  weeks: 7,
  lanes: [
    {
      label: '产品与设计',
      tasks: [
        { label: '用户访谈与需求收敛', start: 1, end: 2 },
        { label: '信息架构与交互原型', start: 2, end: 3 },
        { label: '视觉系统与高保真稿', start: 3, end: 4 },
        { label: '设计验收', start: 4, end: 4, milestone: true },
      ],
    },
    {
      label: '客户端',
      tasks: [
        { label: '基础工程与导航框架', start: 1, end: 2 },
        { label: '首页与账户模块', start: 3, end: 4 },
        { label: '交互动效与无障碍优化', start: 4, end: 5 },
        { label: '联调完成', start: 6, end: 6, milestone: true },
      ],
    },
    {
      label: '服务端与数据',
      tasks: [
        { label: '接口方案与数据迁移评估', start: 1, end: 2 },
        { label: '新版本接口开发', start: 3, end: 5 },
        { label: '历史数据兼容与回填校验', start: 3, end: 4 },
        { label: '性能压测与容量复核', start: 5, end: 6 },
      ],
    },
    {
      label: '质量保障',
      tasks: [
        { label: '测试策略与核心用例准备', start: 2, end: 3 },
        { label: '主流程回归与跨设备验证', start: 4, end: 5 },
        { label: '缺陷修复复测与发布检查', start: 6, end: 7 },
      ],
    },
    {
      label: '发布与运营',
      tasks: [
        { label: '商店素材、公告与帮助文档', start: 4, end: 5 },
        { label: '灰度发布与关键指标观察', start: 6, end: 6 },
        { label: '全量发布', start: 7, end: 7, milestone: true },
      ],
    },
  ],
}
