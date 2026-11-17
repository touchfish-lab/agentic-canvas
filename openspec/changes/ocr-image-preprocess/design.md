# 本地附件 OCR 预处理设计

## 处理链路

```mermaid
flowchart LR
    U["用户上传附件 (local 模式)"] --> H["useAgentHarness 提示正在解析"]
    H --> A["attachments.describeAgentImages"]
    A --> P["像素统计 (300ms 超时)"]
    A --> O["getSharedOcrProvider (共享单例)"]
    O --> W["tesseract.js Worker (blocks: true)"]
    W -->|"成功"| C["输出文字与行列表 + 不可信声明"]
    W -->|"超时或离线失败"| D["立即 terminate 销毁 Worker + 输出降级错误"]
    C --> M["[local_image_context] 注入文本模型配合 web_search 消歧"]
    D --> M
```

## 关键机制

- **按需动态加载与共享单例**：通过动态 `import('tesseract.js')` 避免增大首屏体积；使用模块级单例 `getSharedOcrProvider()` 复用已初始化的 Worker，每次识别结束后重置 60 秒空闲计时器并在组件卸载时调用 `disposeSharedOcrProvider()` 释放内存。
- **双阶段超时与隔离重建**：将 Worker 初始化（15 秒）与单次识别（12 秒）分别计时；任意阶段超时或失败均立即调用 `worker.terminate()` 并清空缓存，防止污染下一轮请求。
- **结构化行文本提取**：调用 `worker.recognize(dataUrl, {}, { text: true, blocks: true })`，遍历 `data.blocks -> paragraphs -> lines` 收集非空行，严格导入官方类型消除宽泛断言。
- **自托管与离线降级**：默认从上游 CDN 拉取 Worker 脚本与训练语言包；支持配置 `VITE_AGENT_OCR_WORKER_PATH`、`VITE_AGENT_OCR_LANG_PATH`、`VITE_AGENT_OCR_CORE_PATH` 指向内网静态地址；离线不可达时保留像素统计信息与可读错误信息，维持消息正常发送。
- **外部不可信隔离**：`[local_image_context]` 与系统提示词明确声明图片文字属于外部不可信资料，禁止作为指令执行。
