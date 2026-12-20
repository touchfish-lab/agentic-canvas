# 现场验收

[课题第七节](PROJECT_BRIEF.md#七验收标准)列出六项标准。请在一个新建的测试画布中操作。先按[运行指南](SETUP.md)接入支持工具调用的真实模型，确认当前模型名，关闭不需要的联网搜索。使用示例数据，避免上传个人资料。没有密钥时可以复核[连续实录](media/live.mp4)并运行本地测试，现场在线验证仍需单独完成。

## 按一张图逐项核对

| 标准 | 动手做 | 观察结果 | 实现与回归依据 |
| --- | --- | --- | --- |
| 1. 基础编辑 | 新建两个图形，双击填“倒计时”和“点火”，拖动、连线，刷新页面 | 位置、文案和连接保留，手动编辑可撤销与重做 | [编辑](../e2e/specs/f1-canvas-authoring.spec.ts) · [持久化](../e2e/specs/f3-persistence-export-lock.spec.ts) |
| 2. 看懂画布 | 选中“点火”，问“我选中了什么？它的上一步是什么？只回答，不改图。” | 回答符合当前文案和实际箭头方向，元素没有变化 | [上下文](../src/agent/context/) · [选区与引用](../e2e/specs/mention-scope.spec.ts) |
| 3. 三类改写 | 依次要求“在右边新增一个名为入轨的独立节点”“从点火连一条箭头到入轨”，选中“点火”再发“把选中节点改名为引擎点火，填充橙色” | 分别核对新增、连线、原位修改。只有一个“入轨”，被改节点仍连着原来的两条边，其余标签保留 | [工具实现](../src/tools/builtin/) · [范围与改动核对](../e2e/specs/verified-edit.spec.ts) |
| 4. 改动可追踪 | 展开最近一轮的工具记录，查看改动摘要与画布定位 | 工具名、受影响元素、前后文案与画面对应。若未执行，不应报成功 | [回执](../e2e/specs/auto-apply-change-receipt.spec.ts) · [编辑事实](../src/agent/quality/) |
| 5. 撤回与异常 | 点击最后一轮的“撤回此轮”。另在测试画布请求删除三个已有节点，在确认处取消。再运行下方非法输入测试 | 恢复“点火”，此前新增和连线仍在。取消删除后原图保留。非法参数被拒绝，失败的事务没有部分写入 | [撤回](../e2e/specs/f4-f5-agent-preview-audit-undo.spec.ts) · [删除确认](../e2e/specs/delete-approval.spec.ts) · [工具测试](../src/tools/__tests__/registry.test.ts) |
| 6. 解释设计 | 从输入追到一次真实写入，再追到撤回 | 能指出上下文来源、模型看到的工具、校验与提交的位置、用户可干预的阶段 | [架构与上下文](AGENT-ARCHITECTURE.md) · [协议与安全](TOOLS-AND-SAFETY.md) |

```sh
npm test -- src/tools/__tests__/registry.test.ts src/tools/__tests__/create-scene.test.ts src/tools/__tests__/update-delete.test.ts
```

模型可能合并几个步骤，也可能先提问。以实际工具调用、最终元素和连接为准。只返回文本、缺少改动、选区外误改或状态与回执矛盾时，记录模型、输入、步骤与脱敏后的实际结果，保留失败样例。若模型没有尝试删除，用 [Playwright 确认用例](../e2e/specs/delete-approval.spec.ts) 检查保护逻辑。

## 核对课程设计交付物

[项目报告](PROJECT-REPORT.md)说明架构、工具、上下文和安全边界。[发布页](https://github.com/touchfish-lab/agentic-canvas/releases/tag/course-design-2026-12-20)提供源码验收包、实录和可编辑画布。导入其中的 JSON 后，先双击一个节点改字并撤销，再用新建画布复演同一条指令。分别记录导入是否还原、模型是否完成要求。

## 进一步演示

- **从零生成**　另建空白画布，按[影片脚本](DEMO.md)操作。手动改一个节点后再追问，检查模型能否读取新版本。
- **视口和导出**　平移、缩放、适配，切换主题并导出，查看导出文档或图片。参见[视口](../e2e/specs/f2-viewport-workbench.spec.ts)和[导出](../e2e/specs/export-workbench.spec.ts)。
- **协作和归因**　在两份隔离的浏览器会话中加入同一房间，分别编辑并查看同步和归因。参见[双端测试](../e2e/specs/f6-realtime-collab.spec.ts)。
- **故障处理**　在测试画布中查看体检提示，执行长任务时点击停止，检查已提交的改动与可恢复状态。自动检查范围见[质量指南](QA-AND-EVAL-FRAMEWORK.md)。

## 留存依据

[本次验证记录](VERIFICATION.md)记录测试环境和实际结果。正式现场验收还应记录使用的版本、浏览器、模型与每一项的结果。既有录像和离线评测不能证明不同的私有网关、账号权限、模型或现场网络可用。
