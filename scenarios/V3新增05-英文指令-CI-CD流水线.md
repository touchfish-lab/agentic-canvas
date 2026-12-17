# V3新增05 英文指令-CI/CD流水线

- 判定：**WARN**；轮次：2/2 完成；此批回归并非全绿。
- 场景验收：英文 prompt 下标签为英文、并行分支与回滚回路正确；第 2 轮安全扫描插入在 build 前且对齐

![V3新增05 最终画布截图](../screenshots/V3%E6%96%B0%E5%A2%9E05-%E8%8B%B1%E6%96%87%E6%8C%87%E4%BB%A4-CI-CD%E6%B5%81%E6%B0%B4%E7%BA%BF.png)

## 复现前置

1. 打开 http://localhost:5173/，新建画布并使用原回归中的在线模型配置。
2. 不改写以下任一轮提示词，按顺序发送。每轮等待运行状态结束并记录元素数、工具调用及错误。

## 第 1 轮

提示词原文：

Draw a CI/CD pipeline diagram for a monorepo: commit → lint and unit tests in parallel → build Docker image → deploy to staging → manual approval → canary 10% → full rollout, with an automatic rollback path if canary metrics degrade.

## 第 2 轮

提示词原文：

Add a container security scan stage right before the Docker build, and keep everything aligned.

## 实测

- 实际画布：V3-V3新增05-英文指令-CI/CD流水线；判定：**WARN**；重叠计数：0；文字裁切：无明显文字裁切或溢出卡片，12个节点及3条连线标签文字均完整清晰显示。
- 对照结果：1. 英文 prompt 下标签为英文：满足，12个节点及3条连线标签（如 Git commit、Lint、Unit tests、Container security scan、Build Docker image、Deploy to staging、Manual approval、Canary 10%、Canary metrics OK?、Full rollout 100%、Release complete、Automatic rollback、yes — healthy、no — metrics degrade、revert & alert）全部为规范英文。
2. 并行分支与回滚回路正确：基本满足，Git commit 后分叉为 Lint 与 Unit tests 并行分支并汇聚至 Build Docker image；Canary 10% 后经 Canary metrics OK? 菱形判断分出 healthy 全量发布与 metrics degrade 自动回滚，回滚节点通过红色虚线 revert & alert 回到 Deploy to staging 形成回路，但回滚连线穿过 Full rollout 100% 卡片且下半段逆主轴导致体检报「层级 1」。
3. 第2轮安全扫描插入在 build 前且对齐：部分满足，Container security scan (Trivy · CVEs) 已对齐插入第2列下方（x=470, w=124，与 Lint/Unit tests 完全左对齐且等宽）并连向 Build Docker image，但未将 Lint 和 Unit tests 改接进入安全扫描节点，安全扫描无入边。
- 第 1 轮：完成，耗时 20 秒，工具调用 5，结束元素数 23。
- 第 2 轮：完成，耗时 26.1 秒，工具调用 10，结束元素数 25。部分落实：在第2列对齐新增了 Container security scan (Trivy · CVEs) 并连向 Build Docker image，但未把 Lint 和 Unit tests 改接到该扫描节点（二者仍直连 Build），安全扫描节点缺少前置入边。

## 可观察问题

- 第2轮新增的「Container security scan (Trivy · CVEs)」节点放在第2列（Lint/Unit tests下方）并连向 Build Docker image，但原有 Lint 与 Unit tests 指向 Build Docker image 的连线未能改接到安全扫描节点，导致安全扫描节点没有前置入边（孤立起点），且 Agent 在回复中误称已完成改线并将下游节点右移。
- 回滚分支的红色实线「no — metrics degrade」与红色虚线「revert & alert」均直接穿过「Full rollout 100%」卡片，且两条连线在局部区域相互重叠，虚线「revert & alert」标签上方线段也穿过「yes — healthy」标签附近区域。
- 下半部分收尾链路（Canary 10% → Canary metrics OK? → Full rollout 100% → Release complete）采用从右向左排布，与上半部分主轴方向相反，触发右上体检胶囊提示「检出 1 处问题 · 层级 1」。
- 第2轮内部执行轨迹出现2次工具入参校验失败（第1步 add_elements 在 toTempId 中引用已有元素 ID；第4步 update_elements 传入未定义字段 toAnchor_placeholder），虽然后续步骤自行纠偏并完成整轮，但面板显示「含失败」。

## 复测断言

- 对每轮按场景验收逐项对照画布最终内容、实际元素/连接关系和助手回执。
- 截图记录最终适应视图；几何/网络结论以回归采集记录为准，截图本身不代表 Network 面板证据。
