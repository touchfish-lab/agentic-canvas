## Why

软件工程、系统架构与文档协作场景中，开发者与产品经理广泛使用 Mermaid（`flowchart` / `graph`）沉淀架构流程图与链路图。此前工作台仅支持私有 JSON / SVG / PNG 导出与 JSON 导入：既无法将 Markdown/文档中的 Mermaid 代码一键还原为可编辑、可由 AI 继续改写的原生画布节点与连线，也无法将画布上的流程图一键导出为干净可读的 `.mmd` 代码嵌入 README、设计文档或评审材料（issue `#238`）。

## What Changes

- 新增零外部重依赖的原生 Mermaid 双向转换引擎（`src/canvas/mermaid/`）：
  - **Mermaid → 原生画布元素（Parser + Auto-Layout）**：支持 `flowchart` / `graph`（`TD`/`TB`/`LR`/`RL`/`BT`）、五类节点形状（方角矩形、圆角矩形、胶囊形、圆形、菱形判定、六边形）、实线/虚线/双向箭头与边标签、`&` 多端链式连线、`subgraph ... end` 分组标题与分层自动排布（自动避让现有画布内容包围盒，过滤自环并给出清晰诊断提示）。
  - **画布 / 当前选区 → Mermaid 代码（Serializer）**：将整幅画布或当前选中子图逆向生成带语义节点代号（`N1, N2...`，绝不泄漏内部 `el-id-`）、形状语法与连线标签的标准 Mermaid `flowchart` 源码。
- 新增分栏交互式 **Mermaid 架构图双向工作台弹窗**（`MermaidStudioModal.tsx`）：支持「从画布生成 Mermaid（整幅画布 / 仅当前选区）」与「从 Mermaid 生成到画布（追加到空白区 / 新建画布承载）」双向切换、内置精选架构模板片段、实时解析拓扑图预览与统计诊断、一键复制/下载 `.mmd` 以及**单步原子事务写入**（一次 `Ctrl/Cmd+Z` 即可完整撤销）。
- 在顶栏「更多画布操作」菜单（`canvas-more-mermaid-item`）、统一指令栏 `+` 上下文菜单（`ctx-action-mermaid`）、命令面板（`Ctrl/Cmd+K`）及 `.mmd` / `.mermaid` 文件导入链路中无缝打通入口。

## Capabilities

### New Capabilities

- `mermaid-workbench`: Mermaid `flowchart`/`graph` 语法解析、分层自动布局、画布/选区逆向序列化与分栏实时预览双向转换工作台。

### Modified Capabilities

- `workbench-ui`: 在顶栏更多菜单、统一指令栏 `+` 菜单、命令面板及文件导入入口接入 Mermaid 双向转换工作台。

## Impact

- `src/canvas/mermaid/parser.ts`、`src/canvas/mermaid/layout.ts`、`src/canvas/mermaid/serializer.ts`、`src/canvas/mermaid/index.ts`
- `src/app/ui/MermaidStudioModal.tsx`、`src/app/styles/mermaid-studio.css`、`src/app/main.tsx`
- `src/agent/panel/ContextComposerBar.tsx`、`src/agent/panel/CanvasCommandBar.tsx`、`src/agent/panel/AgentPanel.tsx`
- `src/app/App.tsx`
- `src/canvas/__tests__/mermaid-workbench.test.tsx`
