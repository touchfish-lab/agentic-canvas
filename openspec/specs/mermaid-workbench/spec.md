# mermaid-workbench Specification

## Purpose
支持在流程图代码和可编辑画布间往返，导入前校验语法和布局，导出时保护内部标识符。用户可以在转换后继续编辑节点和连线，遇到无法解析的输入时保留原画布。

## Requirements

### Requirement: Mermaid 流程图解析、自动布局与原子导入

系统必须（MUST）支持将 Mermaid `flowchart` / `graph`（方向 `TD`、`TB`、`BT`、`LR`、`RL`）代码解析并自动布局为符合画布不变量的原生 `ShapeElement`、`TextElement` 与 `ConnectorElement`，支持方角矩形、圆角矩形、胶囊形、圆形、菱形、六边形节点，支持实线/虚线/单双向箭头及边标签，支持 `&` 多端连线与 `subgraph` 分组标题；自环连线必须（MUST）自动过滤并给出非阻塞提示；写入当前画布时必须（MUST）通过单条 `AttributedTransaction`（节点创建在前、连线创建在后）原子落库并支持单步撤销，且自动避让画布既有元素包围盒。

#### Scenario: 解析含分支判定与虚线回退的 Mermaid 架构图并单步原子写入画布

- **WHEN** 用户在 Mermaid 工作台输入或选择一段含菱形判定节点、实线/虚线带标签连线及 `subgraph` 的 `flowchart` 代码并点击「生成到当前画布」
- **THEN** 画布一次性新增对应的原生形状、分组标题与连线元素且无重叠压盖，视口平滑适配新内容；用户执行一次撤销（`Ctrl/Cmd+Z`）即可将整组新增元素原子撤回

### Requirement: 画布与选区逆向生成零内部 ID 的 Mermaid 代码

系统必须（MUST）支持将整幅画布或当前选中节点子图逆向序列化为标准 Mermaid `flowchart` 代码，自动按节点几何排布推断主方向（横向 `LR` 或纵向 `TD`），保留形状语义、连线标签、虚线与箭头方向，并使用语义代号（`N1`、`N2`…）指代节点，严禁在生成的 Mermaid 源码或界面中暴露内部元素 ID（`el-id-...`）。

#### Scenario: 将画布流程图逆向导出为干净 Mermaid 源码并支持一键复制与下载

- **WHEN** 画布中存在带标签连线的流程图节点，用户打开 Mermaid 工作台查看「从画布提取」或切换「仅当前选区」
- **THEN** 编辑器与实时预览同步展示标准 `flowchart` 代码与结构拓扑，节点代号为 `N1`、`N2`… 且不含任何 `el-id-`，用户可一键复制源码或下载 `.mmd` 文件
