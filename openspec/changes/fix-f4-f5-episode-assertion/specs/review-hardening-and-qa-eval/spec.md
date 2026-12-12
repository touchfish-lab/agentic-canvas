# Spec Delta

## ADDED Requirements

### Requirement: 真机 E2E 断言必须与按轮折叠交互契约一致

真机 Playwright E2E 用例 MUST 先按目标轮次自身可辨识内容等待其摘要出现与展开状态稳定（不得假设每条指令都产生工具记录摘要）、再按产品交互展开轮次与结果/入参折叠区，然后 MUST 用结构化断言核对工具名、受影响元素数量与结果原文；不得（MUST NOT）对整个抽屉使用宽泛英文子串断言、不得（MUST NOT）以 `waitForTimeout` 等固定睡眠替代状态等待、不得（MUST NOT）通过删除断言降低验收强度。

#### Scenario: @F4.1/@F4.2/@F4.4 纵向排列断言在折叠交互下稳定通过

- **WHEN** 在独立生产宿主上运行 Playwright Chromium E2E 的 `@F4.1 @F4.2 @F4.4` 用例，第四轮指令为「把元素纵向排列整理」
- **THEN** 用例按「`1 次工具调用 · 影响 4 个元素`」等待整理轮次 `exec-episode-summary` 出现并确认 `data-expanded` 稳定，显式展开该轮后断言 `arrange_elements` 卡片与 4 个引用 Chip 可见，展开 `exec-result` / `exec-params` 后断言 `已按 column 整理 4 个元素` 或 `"layout":"column"`，并核对画布坐标同 x 不同 y
- **AND** `npm run test:matrix` 与 `npx tsx scripts/verify-feature-matrix.ts` 保持 100% 覆盖，真机门禁由同 sha 的 `pull_request` CI SUCCESS 证明

#### Scenario: 折叠态宽泛子串断言不得回归

- **WHEN** 检查 `e2e/specs/f4-f5-agent-preview-audit-undo.spec.ts` 中 `@F4.1 @F4.2 @F4.4` 用例的纵向排列步骤
- **THEN** 不存在对整个 `right-workbench` 的 `toContainText('column')` 断言，也不存在 `waitForTimeout`；断言定位到具体卡片、折叠区与画布坐标
