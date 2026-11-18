/**
 * 全量产品功能追踪矩阵注册表（F1 ~ F8 共 32 个用户可见核心功能点）。
 *
 * 每个功能点必须至少被 e2e/specs/ 下的一条真实浏览器 Playwright 用例显式标注（如 `@F1.1`），
 * 由 scripts/verify-feature-matrix.ts 强制核验 100% 绑定覆盖。
 */

export interface FeatureSpecItem {
  readonly id: string
  readonly domain: string
  readonly title: string
}

export const FEATURE_MATRIX: readonly FeatureSpecItem[] = [
  // F1 · 画布手工建图与几何交互（6 项）
  { id: 'F1.1', domain: 'F1 画布手工创作', title: '工具栏创建文本与 6 种几何图形' },
  { id: 'F1.2', domain: 'F1 画布手工创作', title: '画布空白双击新建与双击行内编辑文案' },
  { id: 'F1.3', domain: 'F1 画布手工创作', title: '单选拖拽移动与控制点拖拽缩放几何尺寸' },
  {
    id: 'F1.4',
    domain: 'F1 画布手工创作',
    title: '空白拖拽框选多选、批量移动与多元素对齐等距分布',
  },
  {
    id: 'F1.5',
    domain: 'F1 画布手工创作',
    title: '从图形锚点拖出正交折线连线并随端点移动重算路径',
  },
  { id: 'F1.6', domain: 'F1 画布手工创作', title: '删除图形节点时自动级联清理关联连线' },

  // F2 · 视口、工作台与多画布管理（6 项）
  { id: 'F2.1', domain: 'F2 视口与工作台', title: '视口放大、缩小、重置、自适应缩放与抓手平移' },
  { id: 'F2.2', domain: 'F2 视口与工作台', title: '小地图折叠展开切换与视口状态呈现' },
  {
    id: 'F2.3',
    domain: 'F2 视口与工作台',
    title: '右侧三标签工作台切换与检查器双向修改文本及配色',
  },
  { id: 'F2.4', domain: 'F2 视口与工作台', title: '全局命令面板唤醒、关键词过滤与指令执行' },
  { id: 'F2.5', domain: 'F2 视口与工作台', title: '深浅双主题切换、归因图例开关与按来源聚光过滤' },
  { id: 'F2.6', domain: 'F2 视口与工作台', title: '开屏模板建图、多画布新建与会话间无损切换' },

  // F3 · 持久化、真机导出与容错自愈（4 项）
  { id: 'F3.1', domain: 'F3 持久化与导出', title: '刷新浏览器后画布元素与 Agent 会话历史完整恢复' },
  { id: 'F3.2', domain: 'F3 持久化与导出', title: '损坏存储数据拦截告警横幅与安全空画布兜底' },
  {
    id: 'F3.3',
    domain: 'F3 持久化与导出',
    title: '真机导出 SVG（含 XHTML 命名空间）、PNG 位图、JSON 与故障复现包',
  },
  {
    id: 'F3.4',
    domain: 'F3 持久化与导出',
    title: '同浏览器多标签页打开同一画布时的写入租约互斥保护',
  },

  // F4 · Agent 对话、预览门禁与恢复（5 项）
  {
    id: 'F4.1',
    domain: 'F4 Agent 协作交互',
    title: '自然语言驱动创建流程、结构化场景生成与版面整理',
  },
  {
    id: 'F4.2',
    domain: 'F4 Agent 协作交互',
    title: '选中元素浮动栏一键询问 AI 并给出一致选区回答',
  },
  {
    id: 'F4.3',
    domain: 'F4 Agent 协作交互',
    title: '开启执行前预览触发 dryRun 卡片：拒绝零写库、批准原子落库',
  },
  {
    id: 'F4.4',
    domain: 'F4 Agent 协作交互',
    title: '点击执行记录中的元素引用 chip 触发画布聚焦与高亮',
  },
  {
    id: 'F4.5',
    domain: 'F4 Agent 协作交互',
    title: '未闭合中断轮次在刷新后自动收口恢复并保持面板可继续对话',
  },

  // F5 · 审计时间轴与人机混编定向撤销（2 项）
  { id: 'F5.1', domain: 'F5 审计与定向撤销', title: '操作日志按来源筛选与字段级前后值对比展示' },
  {
    id: 'F5.2',
    domain: 'F5 审计与定向撤销',
    title: '人机混编后按 episode 二次确认撤回 AI 轮次且保留人工独立新增',
  },

  // F6 · 多人实时协同与断网降级重连（3 项）
  {
    id: 'F6.1',
    domain: 'F6 多人实时协同',
    title: '双独立浏览器上下文通过房间参数建连并实时同步在线成员列表',
  },
  {
    id: 'F6.2',
    domain: 'F6 多人实时协同',
    title: '跨客户端实时同步人工与 AI 事务并呈现协作者归因色标',
  },
  {
    id: 'F6.3',
    domain: 'F6 多人实时协同',
    title: '模拟断网展示降级横幅、离线双向编辑与恢复网络后收敛一致',
  },

  // F7 · 主动健康体检与一键 AI 修复（2 项）
  {
    id: 'F7.1',
    domain: 'F7 主动健康体检',
    title: '顶栏体检徽章准确检出孤立、重叠、环路、重名与空白五类结构问题',
  },
  {
    id: 'F7.2',
    domain: 'F7 主动健康体检',
    title: '体检卡片支持定位高亮问题节点及一键交由 AI 原位修复提分',
  },

  // F8 · 视觉附件与模型配置切换（2 项 -> 合计 30? Wait: 6+6+4+5+2+3+2+2 = 30, let's check!)
  {
    id: 'F8.1',
    domain: 'F8 视觉附件与模型配置',
    title: '上传参考图片附件生成缩略图预览与本地像素摘要链路',
  },
  {
    id: 'F8.2',
    domain: 'F8 视觉附件与模型配置',
    title: '切换模型供应商模式、自定义模型名与思考强度档位',
  },
  {
    id: 'F8.3',
    domain: 'F8 视觉附件与模型配置',
    title: '历史版本总结与谁改了什么归因汇报问答链路',
  },
  { id: 'F8.4', domain: 'F8 视觉附件与模型配置', title: '画布元素关键词搜索定位与结果引用高亮' },
] as const
