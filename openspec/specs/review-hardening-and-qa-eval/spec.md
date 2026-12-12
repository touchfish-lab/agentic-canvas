# review-hardening-and-qa-eval Specification

## Purpose
沉淀对抗性自审加固后的质量保障能力基线：以 69 项 100% 追踪的功能矩阵 E2E、35 题无头 AI 评测（含 105 题扰动压测）与 8 项定向变异探针构成三层质量底座，约束统一上下文输入键盘导航、安全画布导入、批量删除保护等关键交互与守卫行为，防止回归。

## Requirements

### Requirement: 统一上下文输入键盘导航、关闭控制与安全画布导入
系统 SHALL 保证 `@` 提及与 `/` 画布技能浮层支持完整的键盘选择与关闭控制，且画布 JSON 导入具备严格结构校验与无阻塞状态反馈。

#### Scenario: 中文紧邻触发与浮层键盘选择及关闭
- **WHEN** 用户在工作台输入框中输入 `"请优化@网关"` 且未输入前置空格
- **THEN** 系统自动识别 `@` 触发词并展示匹配的画布节点列表
- **AND** 用户可通过 `ArrowDown` / `ArrowUp` 切换候选项、按 `Enter` 或 `Tab` 选中挂载胶囊而不误提交原文，按 `Escape` 或点击外部区域可立即关闭浮层。

#### Scenario: 提及元素删除自动清理与安全画布导入
- **WHEN** 已挂载 `@` 提及胶囊的元素在画布上被删除，或用户导入不含 `schemaVersion` 的合法画布 JSON / 含结构不变量错误的复现包
- **THEN** 失效提及胶囊自动从输入条清理；合法画布 JSON 自动补全标准版本字段以保证刷新持久化；非法 JSON 或结构错误通过非阻塞 toast 精准提示而不污染当前会话。

### Requirement: 供应商配置接口防 CSRF、防跨源密钥泄漏与防 SSRF 护栏
服务端 `/api/settings/providers` 及 `/api/settings/providers/test` SHALL 强制防跨站写保护、禁止跨供应商静默复用密钥并阻断云元数据 SSRF。

#### Scenario: 跨源简单请求与跨预设切换密钥隔离
- **WHEN** 浏览器发出非 `application/json` 或携带 `x-forwarded-for` / 跨源 `Origin` 的写/测试请求，或用户在已保存 DeepSeek Key 后切换至 OpenAI/自定义源且留空 Key 提交保存或测试
- **THEN** 服务端拒绝跨源/代理转发请求返回 `403` 或 `415`，且跨预设或修改 `Base URL` origin 时绝不复用旧供应商 API Key。

#### Scenario: 云元数据 SSRF 拦截与配置热生效零页面卸载
- **WHEN** 用户提交指向云元数据地址（如 `http://169.254.169.254/...`）或携带 URL 凭据的 `Base URL`，或保存有效配置触发热生效
- **THEN** 服务端拒绝该地址并返回可读校验错误；有效配置保存后在空闲时平滑刷新 Harness，不卸载工作台组件树。

### Requirement: Harness 协议兼容、级联删除无绕过保护与并发熔断配对
`AgentHarness` 与 `AnthropicAdapter` SHALL 在实时 Steering、级联批量删除与并行工具熔断场景下保持协议合法性与状态一致性。

#### Scenario: Anthropic 协议下工具返回后注入实时 Steering
- **WHEN** 使用 Anthropic 协议在工具结果返回后注入一条或多条实时 Steering 指令
- **THEN** 序列化后的 `messages` 严格保持 `user` / `assistant` 角色交替，将相邻 `tool_result` 与 Steering 文本块合并至同一条 `user` 消息，不触发上游 HTTP 400。

#### Scenario: 级联删除达到阈值触发自动确认保护与并行熔断配对
- **WHEN** Agent 发起 `delete_elements` 删除 1 个场景（含多个子元素）或 1 个连接 3 条以上连线的枢纽节点，或同 step 并行多个工具调用中途触发 `loop_detected`
- **THEN** 前端先执行含场景子元素与连线级联统计的 `dryRunTool`，当实际删除元素数 `>= 3` 时强制弹出「批量删除保护」确认卡片；并行熔断时为剩余未执行工具补齐 `resume` 配对后再结束本轮。

### Requirement: 8 套主题、炫彩展示页、专注无界模式与就地 AI 微调的真机 E2E 回归覆盖

真机 Playwright E2E 功能追踪矩阵（`e2e/helpers/feature-matrix.ts`）SHALL 覆盖 69 项用户可见核心能力，并通过 `npm run test:matrix` 强制校验 69/69（100%）映射绑定。

#### Scenario: 真机校验 8 套主题切换与导出保真、Showcase 往返与专注无界模式恢复

- **WHEN** 在独立生产宿主上运行 Playwright Chromium E2E（`@F2.8`、`@F2.9`、`@F2.10`）
- **THEN** 8 套主题预设切换同步更新根节点 `data-preset`、画布 SVG 背景色、真实导出 SVG 内容与跨刷新持久化；`?view=showcase` 与顶栏入口往返保留既有画布元素；专注无界模式支持按钮及快捷键切换并在退出时无损恢复右侧协作舱原有折叠态。

#### Scenario: 真机校验选中节点就地 AI 微调气泡闭环

- **WHEN** 在工作台选中画布图形节点并展开浮动工具条的就地 AI 微调气泡提交局部指令（`@F4.8`）
- **THEN** 微调气泡自动关闭，局部指令附带当前选中上下文送达右侧 Agent 面板并获得完整的 AI 响应。

### Requirement: 供应商配置中心与 Harness 中间件核心安全分支须具备高覆盖率单元验证
`src/server/provider-config.ts` 的 SSRF/CSRF/配置恢复/上游诊断/子服务隔离分支与 `src/agent/harness/middleware.ts` 的插件瀑布流及批量删除过滤分支 MUST 由确定性离线单元测试覆盖，`middleware.ts` 分支覆盖率达到 `100%`，`provider-config.ts` 分支覆盖率不低于 `85%`。

#### Scenario: 运行 test:gaps 验证覆盖率与 8 项定向变异探针
- **WHEN** 在本地或 CI 运行 `npm run test:gaps`
- **THEN** `src/agent/harness/middleware.ts` 分支覆盖率为 `100.0%`，`src/server/provider-config.ts` 分支覆盖率不低于 `85.0%`，且 8/8 定向变异探针全部击杀

### Requirement: 真机 E2E 断言必须与按轮折叠交互契约一致

真机 Playwright E2E 用例 MUST 先按目标轮次自身可辨识内容等待其摘要出现与展开状态稳定（不得假设每条指令都产生工具记录摘要）、再按产品交互展开轮次与结果/入参折叠区，然后 MUST 用结构化断言核对工具名、受影响元素数量与结果原文；不得（MUST NOT）对整个抽屉使用宽泛英文子串断言、不得（MUST NOT）以 `waitForTimeout` 等固定睡眠替代状态等待、不得（MUST NOT）通过删除断言降低验收强度。

#### Scenario: @F4.1/@F4.2/@F4.4 纵向排列断言在折叠交互下稳定通过

- **WHEN** 在独立生产宿主上运行 Playwright Chromium E2E 的 `@F4.1 @F4.2 @F4.4` 用例，第四轮指令为「把元素纵向排列整理」
- **THEN** 用例按「`1 次工具调用 · 影响 4 个元素`」等待整理轮次 `exec-episode-summary` 出现并确认 `data-expanded` 稳定，显式展开该轮后断言 `arrange_elements` 卡片与 4 个引用 Chip 可见，展开 `exec-result` / `exec-params` 后断言 `已按 column 整理 4 个元素` 或 `"layout":"column"`，并核对画布坐标同 x 不同 y
- **AND** `npm run test:matrix` 与 `npx tsx scripts/verify-feature-matrix.ts` 保持 100% 覆盖，真机门禁由同 sha 的 `pull_request` CI SUCCESS 证明

#### Scenario: 折叠态宽泛子串断言不得回归

- **WHEN** 检查 `e2e/specs/f4-f5-agent-preview-audit-undo.spec.ts` 中 `@F4.1 @F4.2 @F4.4` 用例的纵向排列步骤
- **THEN** 不存在对整个 `right-workbench` 的 `toContainText('column')` 断言，也不存在 `waitForTimeout`；断言定位到具体卡片、折叠区与画布坐标

### Requirement: 统一画布指令栏架构下的 E2E 轮次收敛等待

真机 Playwright E2E 用例在画布视图发送指令并等待本轮结束时，MUST 等待 `.canvas-command-bar` 中的「停止」状态归零及助手回复正文（`.agent-text`）实际渲染就绪，不得（MUST NOT）仅等待 `right-workbench` 内不存在的「停止」按钮或依赖固定 `waitForTimeout` 掩盖渲染时序。

#### Scenario: @F9.6 全屏对话页字号检查稳定采到助手正文

- **WHEN** 在画布工作台发送「生成示例流程图」后切换到全屏「AI 协作」视图并执行 `expectBodyTextAtLeast14(page, '.agent-feed')`
- **THEN** 用例先确认 `right-workbench` 内 `.agent-text` 数量大于 0 且 `.canvas-command-bar` 无「停止」按钮，切换视图后 `.agent-feed` 稳定存在至少一段正文文字并通过 14px 字号下限断言

### Requirement: E2E 功能追踪矩阵、无头评测与变异探针闭环
项目测试与评测基建 SHALL 全量覆盖 PR-A / PR-B / PR-C 新增能力并验证核心安全守卫可被测试断言击杀。

#### Scenario: 全量矩阵核验、无头评测与变异探针通过
- **WHEN** 运行 `npm run test:matrix`、`npm run test:e2e`、`npm run eval:mock`、`npm run eval:perturb` 与 `npx tsx scripts/audit-test-gaps.ts --mutate`
- **THEN** 功能矩阵覆盖达到 69/69（100%）、Chromium E2E 全部通过、35 题 Golden 与扰动评测全绿且零误伤率 100%、8 个变异探针 100% 击杀。
