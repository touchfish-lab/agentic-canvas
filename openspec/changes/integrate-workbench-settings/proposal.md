## Why
#236 / #234 从旧首页分支引入多服务商、搜索与新设置，需要兼容现有画布工作台。
## What Changes
以统一指令栏和抽屉为入口，接入模型及搜索设置、字体、Markdown 与画布手势。移除独立展示页，保留当前自动应用、体检胶囊、场景和语义缩放。
## Capabilities
### New Capabilities
- `workbench-settings`: 工作台的分组模型与独立设置。
## Impact
影响前端、服务端和 Vite 配置路由、字体资源与 E2E。无 shared 变更。
