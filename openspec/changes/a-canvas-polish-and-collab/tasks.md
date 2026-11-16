# A 线 · 画布交互打磨、归因着色与协同通道:任务清单

## 1. Store 补丁白名单与归因推导引擎(负责人:A)

- [x] 1.1 (A) `src/canvas/store.ts` 为 `update` 操作补齐按元素类型的补丁顶层字段白名单校验(闭合审查项 5.4)
- [x] 1.2 (A) 新增 `src/canvas/attribution.ts`:从事务流(含 `reverts` 撤销/重做回退链)推导元素有效归因(`user` / `agent` / `remote`)与来源统计
- [x] 1.3 (A) vitest 覆盖:未知 patch 字段拒绝与回滚、三类归因识别、撤销与重做后的归因恢复

## 2. 画布完整手势与视觉细节修复(负责人:A)

- [x] 2.1 (A) `CanvasView` 支持空白拖拽橡皮筋框选、`Shift+点击` 加减选、`Ctrl/Cmd+A` 全选、`Escape` 取消选择与方向键微调
- [x] 2.2 (A) `CanvasView` 支持多选节点整体拖拽预览、单条批量事务提交与智能中心/边缘吸附参考线
- [x] 2.3 (A) `ElementView` 与 `CanvasView` 补齐连线 `14px` 透明点击热区、连线选中态视觉轮廓、双击连线就地编辑标签、独立着色箭头 marker(闭合审查项 5.6)、单次连线路径计算(闭合审查项 5.7)及四角缩放手柄光标方向修正
- [x] 2.4 (A) `ElementView`、画布浮动图例与 `Inspector` 接入可开关的归因着色标识与按来源点击高亮筛选
- [x] 2.5 (A) 工作区接入可交互视口缩放平移控制条(`-` / `100%` / `+` / `适应屏幕` / `Ctrl+滚轮` / `Space+拖拽`)与画布导出(SVG / JSON)
- [x] 2.6 (A) vitest 覆盖:框选、Shift 多选、多选批量移动、方向键微调、连线热区与选中、手柄光标、视口缩放控件与导出

## 3. 协同通道与轻量 WebSocket 中继(负责人:A)

- [x] 3.1 (A) 新增 `src/server/ws-codec.ts` 与 `src/server/collab-relay.ts`:零外部依赖 RFC 6455 WebSocket 编解码、房间管理、在线列表广播与纯中继事务转发(D17)
- [x] 3.2 (A) 挂载 `/ws/collab` 至 `vite.config.ts`(开发/预览同进程且不干扰 Vite HMR)并实现 `src/server/index.ts` 独立宿主进程(D5/D7)
- [x] 3.3 (A) 新增 `src/canvas/collab/`:客户端房间连接、初连同步、`nextHlcRemote` 时钟推进、元素级 `(HLC, actorId)` LWW 仲裁(D14/D15)与单机降级开关(D18)
- [x] 3.4 (A) 工作区顶栏与设置抽屉接入协同状态胶囊(单机/在线人数/降级提示、房间复制与模式切换)
- [x] 3.5 (A) vitest 覆盖:RFC 6455 帧编解码、真实 HTTP Upgrade 双客户端房间同步与在线列表、并发 LWW 收敛、断线降级单机可用

## 4. 全量门禁与浏览器实测验收(负责人:A)

- [x] 4.1 (A) `npx openspec validate a-canvas-polish-and-collab` 通过
- [x] 4.2 (A) `npm run lint`、`npm run format:check`、`npm run typecheck`、`npm test`、`npm run build` 全部零错误通过
- [x] 4.3 (A) 启动开发服务器进行真实浏览器交互与双会话协同验证
