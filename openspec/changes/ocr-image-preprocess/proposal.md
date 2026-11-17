# Proposal

## Why

当系统运行在文本模式桥接状态（`VITE_AGENT_IMAGE_MODE=local`）时，仅靠像素统计无法获取图片中的文字内容（例如赛事名称、战队简称、日期或产品型号），用户上传截图或照片后无法触发准确检索与核实。

## What Changes

- 在 `src/canvas/visual/ocr.ts` 新增浏览器侧动态 `tesseract.js` 文字提取模块，仅提取文字与行列表，无额外视觉模型调用；
- 使用模块级共享单例复用 Worker，提供空闲自动释放与 `disposeSharedOcrProvider` 生命周期清理接口，分离初始化超时与单次识别超时并在异常后调用 `terminate()` 重建；
- 开启 `blocks: true` 输出选项并从 `blocks[].paragraphs[].lines[].text` 提取行级文本；
- 支持 `VITE_AGENT_OCR=off` 关闭、`VITE_AGENT_OCR_LANG` 语言设定，以及 `VITE_AGENT_OCR_WORKER_PATH`、`VITE_AGENT_OCR_LANG_PATH`、`VITE_AGENT_OCR_CORE_PATH` 自托管路径配置；
- 在 `src/canvas/visual/attachments.ts` 将提取到的文字与不可信声明写入 `[local_image_context]`，超时或失败时降级保留像素统计信息与可读错误信息；
- 在 `src/agent/context/render.ts` 与 `src/agent/panel/useAgentHarness.ts` 补齐不可信隔离指令、解析期间界面提示、重复发送提示与卸载回收；
- 补齐 `ocr.test.ts`、`attachments.test.ts`、`useAgentHarness.test.tsx` 单测与 `.env.example`、`docs/AGENT-ARCHITECTURE.md` 文档。

## Capabilities

### Modified Capabilities

- `image-input`: 在 `VITE_AGENT_IMAGE_MODE=local` 模式下增加本地附件 OCR 文字提取、外部不可信隔离、Worker 生命周期管理及超时离线平滑降级要求。

## Impact

- 关联 Issue：#86
- 代码：`src/canvas/visual/ocr.ts`、`src/canvas/visual/attachments.ts`、`src/agent/panel/useAgentHarness.ts`、`src/agent/context/render.ts`、`package.json`
- 文档与配置：`.env.example`、`docs/AGENT-ARCHITECTURE.md`
- 非目标：不修改 `src/shared/` 公共类型；不提供人物识别或通用视觉理解服务；不在构建产物内打包 OCR 语言训练文件。
