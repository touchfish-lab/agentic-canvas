## 1. OpenSpec 规格与双向转换核心引擎

- [x] 1.1 创建并严格校验 `add-mermaid-bidirectional-workbench` OpenSpec 变更工件
- [x] 1.2 实现 `src/canvas/mermaid/parser.ts`、`layout.ts`、`serializer.ts` 与 `index.ts`（支持 `flowchart`/`graph` 多方向、6 种形状语义、实虚线/双向箭头/边标签、`subgraph` 分组标题、自环过滤与零 ID 逆向序列化）

## 2. 分栏实时预览工作台弹窗与多入口集成

- [x] 2.1 实现 `MermaidStudioModal.tsx` 与 `mermaid-studio.css`（模态隔离、整幅画布/当前选区实时同步、精选架构模板、SVG 拓扑实时预览、复制/下载 `.mmd` 与单步原子导入）
- [x] 2.2 在 `App.tsx`、`ContextComposerBar.tsx`、`CanvasCommandBar.tsx`、`AgentPanel.tsx` 接入顶栏更多菜单、指令栏 `+` 菜单、命令面板及 `.mmd` 文件导入入口

## 3. 测试验证与前后对照截图

- [x] 3.1 新增 `src/canvas/__tests__/mermaid-workbench.test.tsx` 覆盖双向往返、选区导出、自环容错、原子撤销与模态入口集成测试，通过全量本地门禁并采集浅色/深色前后对照截图
