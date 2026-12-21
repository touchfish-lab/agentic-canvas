# 文档导览与源码地图

[主页](../README.md) · [运行与配置](SETUP.md) · [演示与提示词](DEMO.md) · [架构与上下文](AGENT-ARCHITECTURE.md) · [工具协议与安全边界](TOOLS-AND-SAFETY.md) · [测试与评测](QA-AND-EVAL-FRAMEWORK.md)

## 按使用目的阅读

| 目的 | 资料 |
| --- | --- |
| 第一次运行、连接模型或部署 | [运行与配置](SETUP.md) · [变量模板](../.env.example) |
| 查看演示说明与常用建图提示词 | [演示与提示词](DEMO.md) |
| 从输入框追踪到一次画布写入 | [架构与上下文](AGENT-ARCHITECTURE.md) · [工具协议与安全边界](TOOLS-AND-SAFETY.md) |
| 复跑质量检查、离线评测或定位失败 | [测试与评测](QA-AND-EVAL-FRAMEWORK.md) · [CI](../.github/workflows/ci.yml) |
| 参与开发协作或查阅行为规格 | [开发协作指引](../AGENTS.md) · [现行规格](../openspec/specs/) · [规格变更](../openspec/changes/) |

## 源代码地图

项目采用单一 npm 包，浏览器端与独立 Node 服务端分别构建。下表中的入口均可直接打开。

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

## 文档维护说明

产品行为、配置或命令变化时同步更新当前指南与 OpenSpec 规格，并运行 `npm run test:docs` 校验所有本地路径与 npm 脚本。`dist/`、`build/`、`.data/`、评测输出与运行时密钥不要提交。
