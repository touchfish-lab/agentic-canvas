# V2拓展12 SaaS多租户数据库ER实体关系图

- 判定：**WARN**；轮次：2/2 完成；此批回归并非全绿。
- 场景验收：6 张表字段行完整不溢出，1:N / N:M 关系连线；第 2 轮新增 audit_logs 与分库分表说明卡，连线不穿表

![V2拓展12 最终画布截图](../screenshots/V2%E6%8B%93%E5%B1%9512-SaaS%E5%A4%9A%E7%A7%9F%E6%88%B7%E6%95%B0%E6%8D%AE%E5%BA%93ER%E5%AE%9E%E4%BD%93%E5%85%B3%E7%B3%BB%E5%9B%BE.png)

## 复现前置

1. 打开 http://localhost:5173/，新建画布并使用原回归中的在线模型配置。
2. 不改写以下任一轮提示词，按顺序发送。每轮等待运行状态结束并记录元素数、工具调用及错误。

## 第 1 轮

提示词原文：

绘制多租户 SaaS 协作平台的核心数据库 ER 实体关系图，包含 6 张表（tenants、users、workspaces、documents、permissions、subscriptions），每张表列出 4~5 个关键字段及类型（如 id UUID PK、tenant_id UUID FK、role VARCHAR、created_at TIMESTAMPTZ），并标明 1:N / N:M 关系连线

## 第 2 轮

提示词原文：

新增一张 audit_logs 审计日志表关联 tenants 与 users，并在旁边补一张按 tenant_id 分库分表的路由说明卡片，确保字段行不溢出、连线不穿表

## 实测

- 实际画布：V3-V2拓展12-SaaS多租户数据库ER实体关系图；判定：**WARN**；重叠计数：0；文字裁切：无明显文字裁切或溢出：适应视角（53%）下全部 7 张表卡片、路由说明卡及注释文本的每一行字段/说明均完整呈现且留白充足（32% 低缩放时触发画布正常 LOD 折叠至前 3 行）。
- 对照结果：1. 第 1 轮 6 张表（tenants、users、workspaces、documents、permissions、subscriptions）全部生成，每张表均包含 5 个关键字段及类型，字段行完整不溢出；2. 1:N（8 条）及 N:M（users↔documents 虚线「N:M via permissions」）关系连线清晰且不穿表；3. 第 2 轮新增 audit_logs 表（含 tenant_id、actor_id 外键）与右侧「按 tenant_id 分库分表路由说明」卡片，字段完整不溢出、连线不穿表、DOM 节点部分重叠 partial_overlaps=0；4. 第 2 轮缺失 users → audit_logs 连线（仅完成 tenants → audit_logs），因此整体判定为 WARN。
- 第 1 轮：完成，耗时 27 秒，工具调用 2，结束元素数 15。
- 第 2 轮：完成，耗时 38 秒，工具调用 11，结束元素数 19。部分落实：已新增 audit_logs 审计日志表（含 tenant_id 与 actor_id 外键）、右侧「按 tenant_id 分库分表路由说明」卡片及 tenants → audit_logs（1:N）连线，且字段无溢出、连线不穿表；但第 5 步删除触发流向告警的连线后未补回 users → audit_logs 连线（画布缺失该连线，回复文本却误称已连两条）。 错误：第 6 步创建元素失败：invalid_params:第 2 个元素 缺少 size 对象(/elements/1/size)（面板显示「含失败」，Agent 后续步骤自恢复）

## 可观察问题

- 第 2 轮要求 audit_logs 关联 tenants 与 users，但画布实际仅保留 tenants → audit_logs（1:N）1 条连线（总元素从 15 增至 19：audit_logs 表 + 路由说明卡 + 注释文本 + 1 条连线），users → audit_logs 连线在第 5 步因流向告警被删除后未重新创建，但 Agent 文本回复仍声称已新增两条连线。
- 第 2 轮执行轨迹出现 1 次工具报错（第 6 步创建元素：invalid_params:第 2 个元素 缺少 size 对象(/elements/1/size)，面板标记「含失败」），Agent 通过后续更新步骤自恢复，未触发整轮重试按钮。
- 静置 4 秒后右上体检胶囊提示「检出 1 处问题 孤立 1」，因按 tenant_id 分库分表路由说明卡片作为纯注释未连线所致。
- workspaces 上方存在多条连线局部路径贴近/交叠（如 users→documents 的 1:N created_by、users→permissions 的 1:N、tenants→workspaces 的 1:N 以及 N:M via permissions 虚线在 workspaces 上沿附近并行穿插），但均未穿过任何表卡片。

## 复测断言

- 对每轮按场景验收逐项对照画布最终内容、实际元素/连接关系和助手回执。
- 截图记录最终适应视图；几何/网络结论以回归采集记录为准，截图本身不代表 Network 面板证据。
