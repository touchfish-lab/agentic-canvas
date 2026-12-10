import { expect, type Page } from '@playwright/test'
import type { CanvasDocument } from '../../src/shared/element'
import type { AttributedTransaction } from '../../src/shared/transaction'

export const SESSIONS_STORAGE_KEY = 'ac::canvas::sessions::v1'
export const DOC_STORAGE_KEY = 'agentic_canvas_doc'
/** 归因透镜本地偏好键(#195 起默认关闭,旧用例经此键显式开启) */
export const ATTRIBUTION_PREF_KEY = 'ac::canvas::attribution::v1'

/** 1x1 合法透明 PNG Buffer，用于真实文件上传控件验证 */
export const TINY_PNG_BUFFER = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QwDADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)

/**
 * 等待工作区进入并就绪：画布即主界面（issue #191）直接渲染画布舞台，
 * 「对话与审计」抽屉默认收起，需要抽屉的用例调用 ensureRightDrawerOpen 展开。
 */
async function expectWorkspaceReady(page: Page): Promise<void> {
  await expect(page.locator('.canvas-stage')).toBeVisible()
}

/** 确保右侧「对话与审计」浮层抽屉处于展开状态 */
export async function ensureRightDrawerOpen(page: Page): Promise<void> {
  const drawer = page.getByTestId('right-workbench')
  if (!(await drawer.isVisible())) {
    await page.getByTestId('toggle-right-workbench-btn').click()
    await expect(drawer).toBeVisible()
  }
}

/** 经顶栏「更多画布操作」打开导出弹层 */
export async function openExportMenu(page: Page): Promise<void> {
  await page.getByTestId('canvas-more-btn').click()
  await page.getByTestId('canvas-more-export-item').click()
  await expect(page.getByTestId('export-popover')).toBeVisible()
}

/** 经顶栏「更多画布操作」打开主题选择器弹层 */
export async function openThemePicker(page: Page): Promise<void> {
  await page.getByTestId('canvas-more-btn').click()
  await page.getByTestId('canvas-more-theme-item').click()
  await expect(page.getByTestId('theme-picker-popover')).toBeVisible()
}

/** 打开应用并进入空白画布工作台（确保处于单机 Mock 确定性初始状态）。 */
export async function openBlankCanvasWorkspace(page: Page): Promise<void> {
  await page.goto('/')
  await expectWorkspaceReady(page)
}

/** 在进入页面前向 localStorage 预置指定画布文档与可选事务流，随后直接打开画布视图 */
export async function openSeededCanvasWorkspace(
  page: Page,
  seed: {
    readonly canvasId?: string
    readonly title?: string
    readonly document: CanvasDocument
    readonly transactions?: readonly AttributedTransaction[]
  },
): Promise<void> {
  const canvasId = seed.canvasId ?? seed.document.id ?? 'canvas-e2e-seed'
  const title = seed.title ?? seed.document.title ?? 'E2E 预置画布'
  const sessionPayload = {
    version: 1,
    activeId: canvasId,
    sessions: [
      {
        id: canvasId,
        title,
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_000_500,
        document: seed.document,
        transactions: seed.transactions ?? [],
      },
    ],
  }

  await page.addInitScript(
    ({ sessionsKey, docKey, sessionData, docData }) => {
      // 仅在首次初始化（未设置标记）时写入种子，避免测试中途 page.reload() 覆盖测试产生的新改动
      if (window.sessionStorage.getItem('__e2e_seeded__') === '1') return
      window.sessionStorage.setItem('__e2e_seeded__', '1')
      window.localStorage.setItem(sessionsKey, JSON.stringify(sessionData))
      window.localStorage.setItem(docKey, JSON.stringify(docData))
    },
    {
      sessionsKey: SESSIONS_STORAGE_KEY,
      docKey: DOC_STORAGE_KEY,
      sessionData: sessionPayload,
      docData: seed.document,
    },
  )

  await page.goto('/')
  await expectWorkspaceReady(page)
}

/** 显式开启默认关闭的归因透镜（issue #195 后旧染色用例需要） */
export async function enableAttributionLens(page: Page): Promise<void> {
  const toggle = page.getByTestId('attribution-toggle-btn')
  if ((await toggle.getAttribute('aria-pressed')) !== 'true') {
    await toggle.click()
  }
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
}

/** 首次导航前预置归因透镜为开启，供依赖默认染色的旧 E2E 套件使用 */
export async function seedAttributionLensEnabled(page: Page): Promise<void> {
  await page.addInitScript((key) => {
    window.localStorage.setItem(key, 'true')
  }, ATTRIBUTION_PREF_KEY)
}

/** 展开「对话与审计」抽屉、切换至「AI 协作」标签页并发送一条自然语言指令 */
export async function sendPromptInRightAgent(page: Page, prompt: string): Promise<void> {
  await ensureRightDrawerOpen(page)
  await page.getByTestId('right-tab-agent').click()
  const workbench = page.getByTestId('right-workbench')
  const input = workbench.locator('[data-agent-input]')
  await expect(input).toBeVisible()
  await input.fill(prompt)
  await input.press('Enter')
}
