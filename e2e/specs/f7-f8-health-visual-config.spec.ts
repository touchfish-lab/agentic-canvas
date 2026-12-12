import { expect, test } from '@playwright/test'
import { createEmptyCanvasDocument } from '../../src/shared/element'
import {
  TINY_PNG_BUFFER,
  ensureRightDrawerOpen,
  openBlankCanvasWorkspace,
  openSeededCanvasWorkspace,
  sendPromptInRightAgent,
} from '../helpers/workbench'

test.describe('F7 & F8 主动健康体检自愈、视觉图片附件、模型切换与检索总结', () => {
  test('@F7.1 @F7.2 静默体检胶囊检出全部五类结构病灶，支持定位高亮与一键交由 AI 原位修复', async ({
    page,
  }) => {
    const unhealthyDoc = {
      ...createEmptyCanvasDocument({ id: 'canvas-health-e2e' }),
      elements: {
        s1: {
          id: 's1',
          type: 'shape' as const,
          shapeKind: 'rectangle' as const,
          position: { x: 80, y: 120 },
          size: { width: 160, height: 80 },
          text: '网关服务',
          style: { fill: '#ffffff', stroke: '#334155', color: '#0f172a' },
        },
        s2: {
          id: 's2',
          type: 'shape' as const,
          shapeKind: 'rectangle' as const,
          position: { x: 340, y: 120 },
          size: { width: 160, height: 80 },
          text: '业务服务',
          style: { fill: '#ffffff', stroke: '#334155', color: '#0f172a' },
        },
        s3: {
          id: 's3',
          type: 'shape' as const,
          shapeKind: 'rectangle' as const,
          position: { x: 100, y: 130 },
          size: { width: 160, height: 80 },
          text: '网关服务',
          style: { fill: '#ffffff', stroke: '#334155', color: '#0f172a' },
        },
        s4: {
          id: 's4',
          type: 'shape' as const,
          shapeKind: 'rectangle' as const,
          position: { x: 680, y: 120 },
          size: { width: 160, height: 80 },
          text: '',
          style: { fill: '#ffffff', stroke: '#334155', color: '#0f172a' },
        },
        c1: {
          id: 'c1',
          type: 'connector' as const,
          fromId: 's1',
          toId: 's2',
          position: { x: 0, y: 0 },
          size: { width: 1, height: 1 },
          style: { stroke: '#475569', arrowEnd: true },
        },
        c2: {
          id: 'c2',
          type: 'connector' as const,
          fromId: 's2',
          toId: 's1',
          position: { x: 0, y: 0 },
          size: { width: 1, height: 1 },
          style: { stroke: '#475569', arrowEnd: true },
        },
      },
    }

    await openSeededCanvasWorkspace(page, { document: unhealthyDoc })

    // 1. 停手 2.5s 后右下角体检胶囊展示全部 5 类结构异常 (@F7.1)
    await expect(page.getByTestId('health-check-btn')).toHaveCount(0)
    const capsule = page.getByTestId('health-capsule')
    await expect(capsule).toBeVisible({ timeout: 5_000 })
    await expect(capsule).toContainText('检出 5 处问题')
    await expect(capsule).toContainText('孤立 1 · 重叠 1 · 重复 1 · 层级 1 · 空白 1')

    // 2. hover 胶囊高亮全部涉事问题元素 (@F7.2)
    await capsule.hover()
    for (const id of ['s1', 's2', 's3', 's4']) {
      await expect(
        page.locator(`.canvas-frame svg g[data-element-id="${id}"][data-highlighted="true"]`),
      ).toBeVisible()
    }

    // 3. 点击「交给 AI 修复」原位修复孤立、重叠、重名与空白节点并弹出改动回执 (@F7.2)
    await page.getByTestId('health-capsule-fix').click()
    await expect(page.getByTestId('change-receipt')).toBeVisible({ timeout: 8_000 })
    await page.getByTestId('change-receipt-details').click()
    await expect(page.getByTestId('right-workbench')).toContainText('已完成体检并执行自动修复')

    // 修复后s4已填充文本、s3去重改名、选区外孤立图形已自动补齐连线
    await expect(page.locator('.canvas-frame svg g[data-element-id="s4"]')).toContainText(
      '功能节点',
    )
    expect(await page.locator('.canvas-frame svg g[data-element-id]').count()).toBeGreaterThan(6)
  })

  test('@F8.1 @F8.2 @F8.3 @F8.4 参考图片附件上传、模型思考档位切换、元素检索与版本总结汇报', async ({
    page,
  }) => {
    await openBlankCanvasWorkspace(page)
    await ensureRightDrawerOpen(page)
    await page.getByTestId('right-tab-agent').click()

    // 1. 模型与思考强度档位配置弹层切换 (@F8.2，位于统一画布指令栏)
    const commandBar = page.getByTestId('command-bar-launcher')
    await commandBar.getByTestId('model-config-trigger').click()
    await expect(commandBar.getByTestId('model-config-popover')).toBeVisible()
    const highEffortBtn = commandBar.getByTestId('thinking-effort-high')
    if (await highEffortBtn.isVisible()) {
      await highEffortBtn.click()
    }
    await commandBar.getByTestId('model-config-trigger').click()

    // 2. 上传真实 PNG 图片附件并连同指令发送 (@F8.1)
    const fileInput = commandBar.getByTestId('agent-image-input')
    await fileInput.setInputFiles({
      name: 'reference-card.png',
      mimeType: 'image/png',
      buffer: TINY_PNG_BUFFER,
    })
    await sendPromptInRightAgent(page, '生成示例流程图')
    await expect(page.locator('.canvas-frame svg g[data-element-id]')).toHaveCount(6)

    // 3. 关键词检索画布元素 (@F8.4)
    await sendPromptInRightAgent(page, '搜索 Agent 推理')
    await expect(page.getByTestId('right-workbench')).toContainText('Agent 推理')

    // 4. 基于归因事务历史查询谁改了什么与版本汇报 (@F8.3)
    await sendPromptInRightAgent(page, '总结一下当前谁改了什么并生成汇报文案')
    await expect(page.getByTestId('right-workbench')).toContainText('Agent')
  })

  test('@F8.5 应用内设置配置供应商与 API Key：热生效、跨源密钥隔离、脱敏回显、零本地明文与一键清除回退', async ({
    page,
    request,
  }) => {
    const secretKey = 'sk-e2e-deepseek-never-in-browser-4321'

    // 仅拦截外部网络探测路由返回稳定响应，配置保存与脱敏查询全程命中真实 Node 服务端
    await page.route('**/api/settings/providers/test', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ok: true,
          status: 200,
          latencyMs: 96,
          model: 'deepseek-reasoner',
          message: '连接成功 · deepseek-reasoner（96ms）',
        }),
      })
    })

    try {
      await page.goto('/')
      await page.getByTestId('topbar-model-setup-btn').click()
      await expect(page.getByTestId('provider-config-card')).toBeVisible()

      await page.getByTestId('provider-preset-deepseek').click()
      await page.getByTestId('provider-quick-model-deepseek-reasoner').click()
      await page.getByTestId('provider-api-key-input').fill(secretKey)

      // 1. 测试连接展示耗时与成功状态
      await page.getByTestId('provider-test-btn').click()
      await expect(page.getByTestId('provider-test-result')).toContainText('连接成功')

      // 2. 保存并启用：真实服务端落盘 + 前端免刷新热切换到 DeepSeek
      await page.getByTestId('provider-save-btn').click()
      await expect(page.getByTestId('provider-save-status')).toContainText('已保存并热生效')
      await expect(page.getByTestId('provider-config-source')).toContainText('sk-e***4321')
      await expect(page.getByTestId('provider-api-key-input')).toHaveValue('')

      // 3. 核查 GET /api/settings/providers 与浏览器存储绝不含明文 API Key
      const apiRes = await request.get('/api/settings/providers')
      expect(apiRes.status()).toBe(200)
      const apiRaw = await apiRes.text()
      expect(apiRaw).not.toContain(secretKey)
      expect(apiRaw).toContain('sk-e***4321')

      const browserSecrets = await page.evaluate(
        (key) =>
          Object.values(window.localStorage).some((v) => v.includes(key)) ||
          Object.values(window.sessionStorage).some((v) => v.includes(key)),
        secretKey,
      )
      expect(browserSecrets).toBe(false)

      // 4. 刷新浏览器后首屏自动水合服务端已保存的 DeepSeek 配置（免重新填密钥）
      await page.reload()
      await expect(page.getByRole('combobox', { name: 'Agent 模式' })).toHaveValue('real')
      await page.getByRole('button', { name: '设置' }).click()
      await expect(page.getByTestId('provider-config-source')).toContainText('sk-e***4321')

      // 4.5 切换至 OpenAI 且留空 API Key 时，前端与服务端均拦截，绝不跨供应商复用 DeepSeek 密钥
      await page.getByTestId('provider-preset-openai').click()
      await page.getByTestId('provider-save-btn').click()
      await expect(page.getByTestId('provider-save-status')).toContainText('请填写新的 API Key')

      // 5. 清除本地密钥后平滑回退
      await page.getByTestId('provider-reset-btn').click()
      await expect(page.getByTestId('provider-save-status')).toContainText('已清除本地密钥')
    } finally {
      await request.delete('/api/settings/providers')
    }
  })
})
