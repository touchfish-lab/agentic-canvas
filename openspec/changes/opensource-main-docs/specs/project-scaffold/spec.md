## MODIFIED Requirements

### Requirement: 入口 README 与核心技术文档与实现保持同步

根目录 `README.md`、`AGENTS.md`、`.env.example` 和 `docs/` 下的现行产品与技术指南必须（MUST）与 `main` 分支的实际能力、HTTP 接口路由、环境变量、目录结构、npm 脚本及测试评测命令保持一致，并作为独立开源项目文档维护，不混入课程作业或答辩交付目录。

#### Scenario: 新用户按 README 接入真实大模型与启动服务

- **WHEN** 首次检出仓库的用户按说明安装并启动
- **THEN** 可以在应用内设置供应商并验证真实改写，也可定位环境变量、独立 Node 宿主、Docker 部署、离线体验和存储边界

#### Scenario: 开发者核对质量保障与评测基线文档

- **WHEN** 开发者从文档导航查看架构、工具和测试说明
- **THEN** 能找到实际实现、可运行的验证命令、功能矩阵、无头评测及变异探针的来源，清楚区分离线检查与在线模型测试

#### Scenario: 文档链接与命令校验

- **WHEN** 当前文档引用不存在的本地文件或不存在的 npm 脚本
- **THEN** `npm run test:docs` 与 CI 报出文件和失效引用，并以非零状态退出

#### Scenario: 产品演示与真实能力说明

- **WHEN** 读者通过 `README.md` 或 `docs/DEMO.md` 观看产品演示与效果图
- **THEN** 文档清楚说明真实模型操作、可编辑画布能力与后期剪辑范围，并提供无剪辑连续实录与复现提示词

## REMOVED Requirements

### Requirement: 课题验收入口与交付材料

**Reason**: 仓库已按三分支彻底隔离，`main` 仅作为独立开源项目主线维护，课程设计全部验收与答辩资料已完整迁移至独立分支 `course-design`，《软件工程》课程资料已迁移至独立分支 `software-engineering`。

**Migration**: 查阅或复核课程设计验收清单、原始课题、项目报告与汇报方案时切换至 `course-design` 分支；查阅《软件工程》课程实验材料时切换至 `software-engineering` 分支。
