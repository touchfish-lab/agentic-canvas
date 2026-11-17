# 任务清单：本地附件 OCR 文字提取预处理

## 1. OpenSpec 与核心 OCR 能力

- [x] 1.1 创建 `ocr-image-preprocess` change 工件并通过 `openspec validate`
- [x] 1.2 重写 `src/canvas/visual/ocr.ts`：导入官方 `tesseract.js` 类型、分离初始化与识别超时、开启 `blocks: true` 提取 `lines`、实现共享单例与 `dispose()` 销毁重建、支持自托管路径变量
- [x] 1.3 更新 `src/canvas/visual/attachments.ts`：默认接入 `getSharedOcrProvider()`，移除外层矛盾超时包裹

## 2. 面板交互与上下文隔离

- [x] 2.1 更新 `src/agent/panel/useAgentHarness.ts`：解析期提示进度、重复发送提示、卸载调用 `disposeSharedOcrProvider()`
- [x] 2.2 核验 `src/agent/context/render.ts` 与 `src/agent/context/__tests__/build.test.ts` 不可信声明及字符预算

## 3. 测试、文档与门禁验证

- [x] 3.1 新建 `src/canvas/visual/__tests__/ocr.test.ts`，更新 `attachments.test.ts` 与 `useAgentHarness.test.tsx`
- [x] 3.2 更新 `.env.example` 与 `docs/AGENT-ARCHITECTURE.md`，运行 `openspec validate --all` 与全部本地门禁命令
