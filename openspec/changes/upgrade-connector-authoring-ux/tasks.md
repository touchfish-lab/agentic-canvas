## 1. OpenSpec 规格与连线几何交互辅助

- [x] 1.1 创建并严格校验 `upgrade-connector-authoring-ux` OpenSpec 变更工件
- [x] 1.2 实现 `src/canvas/interactions/connectorEditing.ts`（目标节点四向锚点磁吸判定、折线点距几何命中、连线端点重连与反向补丁计算）

## 2. 画布悬停引线、拖拽重连与浮动样式工具条

- [x] 2.1 升级 `CanvasView.tsx` 支持 `hover-connection-port`、目标四向磁吸预览、`connector-reconnect-handle` 端点拖拽重连、空连线 `+ 标签` 胶囊与折线双击几何兜底
- [x] 2.2 新增 `ConnectorToolbarSection.tsx` 与 `connector-craft.css`，并在 `SelectionToolbar.tsx` 与 `App.tsx` 打通连线实虚线、箭头模式、线条配色、一键反向与标签编辑闭环

## 3. 测试验证与前后对照截图

- [x] 3.1 新增 `src/canvas/__tests__/connector-craft.test.tsx` 覆盖悬停引线、四向磁吸、端点重连、折线双击、工具条精修与导出净化，通过全量本地门禁并采集浅色/深色前后对照截图
