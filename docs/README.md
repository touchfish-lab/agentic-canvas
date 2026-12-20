# 仓库导览

[主页](../README.md) · [课题原文](PROJECT_BRIEF.md) · [验收步骤](ACCEPTANCE.md) · [演示视频与脚本](DEMO.md)

## 按使用目的阅读

| 目的 | 资料 |
| --- | --- |
| 第一次运行、连接模型或部署 | [运行与配置](SETUP.md) · [变量模板](../.env.example) |
| 从输入框追踪到一次写入 | [架构与上下文](AGENT-ARCHITECTURE.md) · [工具协议与安全边界](TOOLS-AND-SAFETY.md) |
| 复跑质量检查或定位失败 | [测试与评测](QA-AND-EVAL-FRAMEWORK.md) · [CI](../.github/workflows/ci.yml) |
| 验收课程设计项目 | [项目报告](PROJECT-REPORT.md) · [复验记录](VERIFICATION.md) · [交付包](https://github.com/touchfish-lab/agentic-canvas/releases/tag/course-design-2026-12-20) |
| 查看《软件工程》实验报告、UML 和汇报 | [实验材料](course/README.md) · [原始分工记录](history/TEAM_PLAN.md) |
| 参与协作或查历史决策 | [协作要求](../AGENTS.md) · [现行规格](../openspec/specs/) · [变更](../openspec/changes/) · [历史记录与截图](history/README.md) |

## 源代码地图

项目采用一个 npm 包，浏览器和独立服务端分别构建。下表中的入口均可直接打开。

| 入口 | 负责的工作 |
| --- | --- |
| [main.tsx](../src/app/main.tsx) → [App.tsx](../src/app/App.tsx) → [assembly.ts](../src/app/assembly.ts) | 挂载工作台，组装画布、Runtime 和工具，连接回执与撤销 |
| [app/ui](../src/app/ui/) · [components](../src/components/) · [lib](../src/lib/) | 工作台、设置、共享界面组件与辅助函数 |
| [canvas/store.ts](../src/canvas/store.ts) · [invariants.ts](../src/canvas/invariants.ts) | 画布状态、事务应用、结构校验与历史 |
| [交互](../src/canvas/interactions/) · [布局](../src/canvas/layout/) · [渲染](../src/canvas/renderer/) | 手动编辑与视口、结构化排版、画面和选区 |
| [协同](../src/canvas/collab/) · [导出](../src/canvas/export.ts) · [Mermaid](../src/canvas/mermaid/) | 多端同步、文件导出、图文转换 |
| [agent/panel](../src/agent/panel/) · [session](../src/agent/session/) · [context](../src/agent/context/) | 对话界面、轮次与恢复、画布快照和预算 |
| [runtime](../src/agent/runtime/) · [harness](../src/agent/harness/) · [quality](../src/agent/quality/) | 模型适配、工具循环、范围检查与改动核对 |
| [search](../src/agent/search/) · [skills](../src/agent/skills/) | 元素检索与任务指引 |
| [tools](../src/tools/) · [内置工具](../src/tools/builtin/) · [诊断](../src/tools/insights/) | 参数协议、注册与执行、离线体检 |
| [shared](../src/shared/) | 跨模块的文档、元素和事务类型 |
| [server/index.ts](../src/server/index.ts) · [db](../src/server/db/) | 静态托管、供应商代理、SQLite、协作中继 |
| [测试初始化](../src/test/) · [e2e](../e2e/) · [evals](../evals/) · [scripts](../scripts/) | 同目录测试的运行环境、浏览器测试、无头评测和仓库检查 |

## 哪些内容需要维护

产品行为变化时同步当前指南和规格，新增入口时补链接。历史里程碑、早期接口草案和界面对照原件归入 [history](history/README.md)，保留当时的结论。`dist/`、`build/`、`.data/`、评测输出与运行时密钥不要提交。
