# Agent Web & Images:任务清单

## 1. 联网

- [x] 1.1 (B) 服务端 /api/web-search + DeepSeek 原生搜索
- [x] 1.2 (B) web_search 工具、query 上限、来源归一化
- [x] 1.3 (B) external untrusted 标记 + prompt/citation 指引
- [x] 1.5 research_web 复用 untrusted 标记（description + output notice + 逐组前缀），并按 query 匹配分组
- [x] 1.4 (B) 只读工具 output/可选事务协议

## 2. 图片输入

- [x] 2.1 (B) AgentImage 类型与 provider image block
- [x] 2.2 (B) composer 选择/粘贴/预览/移除/限制
- [x] 2.3 (B) 会话持久化与刷新恢复
- [x] 2.4 (B) 用户消息缩略图展示

## 3. 验收

- [x] 3.1 (B) web-search server/tool 测试
- [x] 3.2 (B) provider 图片 content 测试
- [x] 3.3 (B) 面板图片附件/会话恢复测试
- [x] 3.4 (B) lint / format / typecheck / test / build

- [x] 参考图启发式: 尺寸/亮度/主色 → artDirection
- [x] analyze_reference 工具与 prompt 接线

- [x] ComfyUI provider: /prompt + /history + /view
- [x] 生成图落盘 /api/generated 与 generate_image 工具
- [x] 未配置 provider 的明确降级

- [x] environment_image: Wikimedia 场馆/城市图 + 许可/署名

- [x] 可插拔 VisionProvider 链: remote-vlm → local-heuristic
- [x] /api/vision OpenAI-compatible VLM adapter + provider/attempts

- [x] VITE_AGENT_IMAGE_MODE=local 本地附件图片桥
- [x] provider imageSupport=false 时保留 UI 图片但不发送 image block
