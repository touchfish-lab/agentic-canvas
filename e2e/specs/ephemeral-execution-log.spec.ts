/**
 * 抽屉内执行记录瞬态化（issue #197）真机 E2E 冒烟与验收用例：
 * 1) 4+ 步 Mock 运行期间（含逻辑漏洞订单流全套体检修复：inspect → connect → arrange → update → inspect）：
 *    DOM 中 exec-live-status 始终只有 1 个节点，文本随步骤递增更新（「正在调用 {toolName}…（第 k 步）」）；
 * 2) 完成后收拢为单行摘要 exec-episode-summary（「N 次工具调用 · 影响 M 个元素 · 撤回此轮」），
 *    点击与键盘 Enter 可展开/收起完整卡片；
 * 3) 折叠态下可直接点击「撤回此轮」并确认，撤回后摘要显示「已撤回」；
 * 4) 制造一次工具失败（预览模式拒绝执行）：该轮默认自动展开，错误码直接可见；
 * 5) 刷新恢复后正常轮次默认折叠，失败轮次默认展开。
 */

import { expect, test } from '@playwright/test'
import { createEmptyCanvasDocument } from '../../src/shared/element'
import {
  ensureRightDrawerOpen,
  openBlankCanvasWorkspace,
  openSeededCanvasWorkspace,
  sendPromptInRightAgent,
} from '../helpers/workbench'

declare global {
  interface Window {
    __execLiveTrace?: {
      maxCount: number
      minCountWhileSeen: number
      zeroCount: number
      runSampleCount: number
      sawDuplicate: boolean
      seenTexts: string[]
      stop: () => void
    }
  }
}

test.describe('抽屉内执行记录瞬态化（#197）', () => {
  test('@F4.10 多步 Mock 运行期间 exec-live-status 恒为 1 节点且逐步更新，完成后折叠并支持展开收起与折叠态撤回', async ({
    page,
  }) => {
    // 1. 预置 3 个未连线、部分重叠且含 1 个空白图形的画布：
    //    发起体检修复将触发 5 步全部成功的真实工具调用（inspect → connect → arrange → update → inspect）
    const baseDoc = createEmptyCanvasDocument({
      id: 'ephemeral-5-steps',
      title: '瞬态执行记录验证',
    })
    const seededDoc = {
      ...baseDoc,
      elements: {
        'node-a': {
          id: 'node-a',
          type: 'shape' as const,
          shapeKind: 'rectangle' as const,
          position: { x: 200, y: 200 },
          size: { width: 160, height: 64 },
          text: '待支付',
          style: {},
        },
        'node-b': {
          id: 'node-b',
          type: 'shape' as const,
          shapeKind: 'rectangle' as const,
          position: { x: 220, y: 215 },
          size: { width: 160, height: 64 },
          text: '已支付',
          style: {},
        },
        'node-c': {
          id: 'node-c',
          type: 'shape' as const,
          shapeKind: 'rectangle' as const,
          position: { x: 520, y: 200 },
          size: { width: 160, height: 64 },
          text: '',
          style: {},
        },
      },
    }
    await openSeededCanvasWorkspace(page, { document: seededDoc })
    await expect(page.getByTestId('command-bar-docked')).toBeVisible()
    await ensureRightDrawerOpen(page)
    await page.getByTestId('right-tab-agent').click()

    // 在发起前挂载 MutationObserver，持续记录整个运行期 DOM 内 exec-live-status 节点数与文本序列
    await page.evaluate(() => {
      const trace: NonNullable<Window['__execLiveTrace']> = {
        maxCount: 0,
        minCountWhileSeen: Infinity,
        zeroCount: 0,
        runSampleCount: 0,
        sawDuplicate: false,
        seenTexts: [],
        stop: () => undefined,
      }
      // 以首个有效「正在调用 …（第 k 步）」文本作为运行窗口起点：挂载后的 0 帧不属于运行期。
      // 运行窗口结束（轮次完成、瞬态行归零）后的 0 帧同样不属于运行期，因此 0 帧先暂存，
      // 只有后续采样再次看到瞬态行（说明运行仍在继续）才把它们计为运行期闪断；
      // trace.stop() 时仍未放行的暂存 0 帧就是轮次完成后的归零帧，直接丢弃。
      const runText = /^正在调用 .+…（第 \d+ 步）$/
      let inRunWindow = false
      let pendingZeroFrames = 0
      const sampleRunFrame = (nodeCount: number) => {
        trace.runSampleCount += 1
        trace.minCountWhileSeen = Math.min(trace.minCountWhileSeen, nodeCount)
        if (nodeCount === 0) trace.zeroCount += 1
      }
      const sample = () => {
        const nodes = document.querySelectorAll('[data-testid="exec-live-status"]')
        if (nodes.length > trace.maxCount) trace.maxCount = nodes.length
        if (nodes.length > 1) trace.sawDuplicate = true
        if (nodes.length > 0) {
          const text = (nodes[0]?.textContent ?? '').trim()
          if (text !== '' && trace.seenTexts.at(-1) !== text) {
            trace.seenTexts.push(text)
          }
          if (!inRunWindow && runText.test(text)) inRunWindow = true
        }
        if (!inRunWindow) return
        if (nodes.length === 0) {
          pendingZeroFrames += 1
          return
        }
        for (let i = 0; i < pendingZeroFrames; i += 1) sampleRunFrame(0)
        pendingZeroFrames = 0
        sampleRunFrame(nodes.length)
      }
      const observer = new MutationObserver(sample)
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
      })
      // 挂载后立即采样一次，避免遗漏初始挂载帧
      sample()
      trace.stop = () => observer.disconnect()
      window.__execLiveTrace = trace
    })

    // 发送体检修复指令（触发 >= 4 步工具调用）
    await sendPromptInRightAgent(page, '帮我体检并修复当前画布的孤立节点、重叠与空白图形问题')

    const workbench = page.getByTestId('right-workbench')
    const summary = workbench.getByTestId('exec-episode-summary').last()
    await expect(summary).toBeVisible()
    await expect(page.getByTestId('exec-live-status')).toHaveCount(0)

    const trace = await page.evaluate(() => {
      const current = window.__execLiveTrace
      current?.stop()
      return current
        ? {
            maxCount: current.maxCount,
            minCountWhileSeen: current.minCountWhileSeen,
            zeroCount: current.zeroCount,
            runSampleCount: current.runSampleCount,
            sawDuplicate: current.sawDuplicate,
            seenTexts: current.seenTexts,
          }
        : null
    })
    expect(trace).not.toBeNull()
    // 运行窗口内（首个有效「正在调用…」文本起，至轮次完成归零前）恒定 1 节点、无 0 帧也无重复，
    // 且步骤号严格递增；挂载后与完成归零后的 0 帧不计入运行窗口。
    expect(trace!.maxCount).toBe(1)
    expect(trace!.runSampleCount).toBeGreaterThanOrEqual(4)
    expect(trace!.minCountWhileSeen).toBe(1)
    expect(trace!.zeroCount).toBe(0)
    expect(trace!.sawDuplicate).toBe(false)
    expect(trace!.seenTexts.length).toBeGreaterThanOrEqual(4)
    const parsedSteps: number[] = []
    for (const line of trace!.seenTexts) {
      const match = /^正在调用 (.+)…（第 (\d+) 步）$/.exec(line)
      expect(match).not.toBeNull()
      parsedSteps.push(Number(match![2]))
    }
    for (let i = 1; i < parsedSteps.length; i += 1) {
      expect(parsedSteps[i]!).toBeGreaterThan(parsedSteps[i - 1]!)
    }

    // 2. 完成后默认折叠为一行摘要，不铺开工具卡片
    await expect(summary).toHaveAttribute('data-expanded', 'false')
    await expect(summary).toContainText(/[4-9] 次工具调用 · 影响 \d+ 个元素/)
    await expect(workbench.locator('.exec-card')).toHaveCount(0)

    // 3. 点击摘要展开完整卡片，再次点击收起；键盘 Enter 同样支持展开收起
    await summary.click()
    await expect(summary).toHaveAttribute('data-expanded', 'true')
    expect(await workbench.locator('.exec-card').count()).toBeGreaterThanOrEqual(4)

    await summary.click()
    await expect(summary).toHaveAttribute('data-expanded', 'false')
    await expect(workbench.locator('.exec-card')).toHaveCount(0)

    const summaryToggle = summary.locator('.exec-episode-summary-toggle')
    await summaryToggle.focus()
    await page.keyboard.press('Enter')
    await expect(summary).toHaveAttribute('data-expanded', 'true')
    await page.keyboard.press('Enter')
    await expect(summary).toHaveAttribute('data-expanded', 'false')

    // 4. 折叠态下直接点击「撤回此轮」并确认，撤回后摘要显示「已撤回」且不展开卡片
    await summary.getByRole('button', { name: '撤回此轮' }).click()
    await expect(page.getByTestId('confirm-revert-episode-dialog')).toBeVisible()
    await page.getByTestId('confirm-revert-episode-btn').click()
    await expect(summary).toContainText('已撤回')
    await expect(summary).toHaveAttribute('data-expanded', 'false')
  })

  test('@F4.10 工具失败轮次默认自动展开且错误码可见，刷新恢复后成功轮次折叠、失败轮次展开', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    await ensureRightDrawerOpen(page)
    await page.getByTestId('right-tab-agent').click()

    // 第 1 轮：成功建图 → 完成后默认折叠
    await sendPromptInRightAgent(page, '生成示例流程图')
    const workbench = page.getByTestId('right-workbench')
    await expect(workbench.getByTestId('exec-episode-summary')).toHaveCount(1)
    await expect(workbench.getByTestId('exec-episode-summary').first()).toHaveAttribute(
      'data-expanded',
      'false',
    )

    // 第 2 轮：触发批量删除原地拦截并取消 → 产生真实失败工具记录（execution_failed），该轮自动展开
    await sendPromptInRightAgent(page, '请清空全部元素')
    await expect(page.getByTestId('delete-guard')).toBeVisible()
    await page.getByTestId('delete-guard-cancel').click()

    await expect(workbench.getByTestId('exec-episode-summary')).toHaveCount(2)
    await expect(workbench.getByTestId('exec-episode-summary').nth(0)).toHaveAttribute(
      'data-expanded',
      'false',
    )
    await expect(workbench.getByTestId('exec-episode-summary').nth(1)).toHaveAttribute(
      'data-expanded',
      'false',
    )
    await workbench.getByTestId('exec-episode-summary').nth(1).click()
    await expect(workbench.locator('.exec-error').first()).toContainText('execution_failed')

    // 刷新页面恢复：成功轮次保持默认折叠，失败轮次保持默认折叠
    await page.reload()
    await expect(workbench).toBeVisible()
    await page.getByTestId('right-tab-agent').click()
    await expect(workbench.getByTestId('exec-episode-summary')).toHaveCount(2)
    await expect(workbench.getByTestId('exec-episode-summary').nth(0)).toHaveAttribute(
      'data-expanded',
      'false',
    )
    await expect(workbench.getByTestId('exec-episode-summary').nth(1)).toHaveAttribute(
      'data-expanded',
      'false',
    )
    await workbench.getByTestId('exec-episode-summary').nth(1).click()
    await expect(workbench.locator('.exec-error').first()).toContainText('execution_failed')
  })
})
