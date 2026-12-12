## MODIFIED Requirements

### Requirement: 入口 README 与核心技术文档与实现保持同步
仓库根目录 `README.md`、`AGENTS.md`、`.env.example` 以及 `docs/` 下的架构、安全与测试评测说明文档必须（MUST）与 `main` 分支的实际能力、HTTP 接口路由、环境变量、目录结构、npm 脚本及 QA/评测基线指标保持一致，确保新用户与开发者可按文档零障碍完成启动、配置与校验。

#### Scenario: 新用户按 README 接入真实大模型与启动服务
- **WHEN** 用户首次克隆仓库并依照 `README.md` 快速上手章节启动应用并配置真实模型供应商
- **THEN** 文档优先指引通过应用内设置抽屉选择预设、测试连接并热生效（无需手改 `.env` 或重启），同时提供 `.env` 与 `npm start` 独立生产宿主方案，且所有命令、端口与环境变量与代码实测一致

#### Scenario: 开发者核对质量保障与评测基线文档
- **WHEN** 开发者查阅 `docs/QA-AND-EVAL-FRAMEWORK.md`、`docs/AGENT-ARCHITECTURE.md` 与 `docs/TOOLS-AND-SAFETY.md`
- **THEN** 文档中的功能矩阵数量（69 项）、无头评测题数（35 题 Golden / 105 题扰动）、变异探针数量（8 个）、Harness 中间件/Steering/批量删除保护及供应商配置接口安全护栏均与当前仓库实现一致