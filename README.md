# Agentic Canvas

在同一张可编辑画布上和 AI 一起画图。输入“画一张火箭发射流程图”，再选中其中一步让 AI 改名、上色。每轮改动都能查到对应的工具记录，也能单独撤回。

[![观看 90 秒产品演示，包含真实模型实录、鱼骨图、思维导图与八套主题](docs/media/cover.jpg)](docs/media/showcase.mp4)

[《连笔》· 90 秒](docs/media/showcase.mp4) · [连续实录 · 25 秒](docs/media/live.mp4) · [演示说明](docs/DEMO.md) · [六项验收](docs/ACCEPTANCE.md) · [全部文档](docs/README.md)

[课程设计项目报告](docs/PROJECT-REPORT.md) · [下载验收包、1080p 原片和可编辑画布](https://github.com/touchfish-lab/agentic-canvas/releases/tag/course-design-2026-12-20)

## 本地运行

推荐使用与 CI 一致的 Node.js 24 和 npm。其他支持版本见 [package.json](package.json)。

```sh
git clone https://github.com/touchfish-lab/agentic-canvas.git
cd agentic-canvas
npm ci
npm run dev
```

打开终端给出的地址，通常是 [localhost:5173](http://localhost:5173)。无需密钥即可编辑画布。在 Mock 模式输入“生成示例流程图”能离线体验工具调用。

正式验收请在本机侧栏打开 **设置 → 模型**，选择服务商预设，填写接口地址、模型名与密钥。点击 **测试连接** 和 **保存并启用**，确认输入区显示在线模型。选择支持工具调用的模型，按[验收步骤](docs/ACCEPTANCE.md)实际生成、追问和修改。调用会把提示词及所需画布上下文发送给选定的服务商。

## 从问题找到实现

| 想了解什么                     | 从这里开始                                                             |
| ------------------------------ | ---------------------------------------------------------------------- |
| 怎样部署、切换模型、备份数据   | [运行与配置](docs/SETUP.md)                                            |
| AI 怎么看见画布、处理多轮对话  | [架构与上下文](docs/AGENT-ARCHITECTURE.md)                             |
| 谁能改哪些元素，失败如何处理   | [工具协议与安全边界](docs/TOOLS-AND-SAFETY.md)                         |
| 怎么复查功能、评测和回归证据   | [测试与评测](docs/QA-AND-EVAL-FRAMEWORK.md)                            |
| 从哪里读源码，哪些资料仍在维护 | [仓库导览](docs/README.md)                                             |
| 课程设计要求与项目说明         | [原始课题](docs/PROJECT_BRIEF.md) · [项目报告](docs/PROJECT-REPORT.md) |
| 《软件工程》实验材料           | [实验报告、建模与汇报](docs/course/README.md)                          |

## 生产构建与验证

```sh
npm start
```

独立 Node 服务默认在 [localhost:8787](http://localhost:8787) 同源提供网页、API 和协作中继。默认监听所有网卡，仅供可信环境使用。只在本机演示时可用 `HOST=127.0.0.1 npm start`。

```sh
npx playwright install chromium
npm run verify
```

`verify` 依次运行静态检查、文档检查、单测、离线评测、两端构建、功能矩阵、回执复验和 Chromium 测试。独立可选的联网验证和 OpenSpec 校验见[测试指南](docs/QA-AND-EVAL-FRAMEWORK.md)。参与开发前请读 [AGENTS.md](AGENTS.md)。
