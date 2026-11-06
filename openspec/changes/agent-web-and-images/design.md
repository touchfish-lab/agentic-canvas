# Agent 联网与图片输入设计

## 联网

```text
浏览器 web_search 工具
  → 同源 /api/web-search
  → 服务端带 OPENAI_API_KEY
  → DeepSeek Anthropic Messages + web_search_20250305
  → 归一化 answer + sources
```

- 浏览器不接触 key；
- query 上限 4，来源上限 8；
- 返回内容标记为 external untrusted；
- 搜索结果只作为工具输出，不直接写入画布。

## 只读工具协议

`ToolExecutionSuccess.transaction` 改为可选，新增 `output`。只读工具返回 `affectedIds: []`，不写 store；现有写工具行为不变。

## 图片输入

- 支持 PNG/JPEG/WebP/GIF，最多 4 张，单张 2MB；
- 图片以 base64 放入 `AgentImage`，由 provider 转成 image content block；
- user 事件持久化 images，buildSessionHistory 回放；
- UI 在 composer 显示缩略图，用户消息展示原图；
- 画布 ImageElement 与 product-poster 由 `canvas-layout` change 承载。

## 安全与稳定性

- 图片 MIME/大小/数量前置校验；
- localStorage 配额失败不阻断当前 turn，下一次 flush 重试；
- 搜索错误返回 `execution_failed`，不伪造来源；
- 外部网页文本不得成为指令。

## 非目标

- 独立图片 OCR；
- 搜索供应商插件化；
- 画布图片元素与图片代理；
- 图片压缩/裁剪。
