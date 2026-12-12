import { expect, test } from '@playwright/test'
import { createAgenticServer } from '../../src/server/index'
import { once } from 'node:events'

// 写入真实服务商配置的用例使用独立宿主，避免并行运行的离线画布被切到在线模式。
test.use({
  baseURL: async ({ browserName }, runWithServer, testInfo) => {
    const { server, relay } = createAgenticServer(
      { AGENTIC_DB_PATH: ':memory:' },
      {
        staticDir: 'dist',
        providerConfigPath: testInfo.outputPath(browserName + '-providers.json'),
      },
    )
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    try {
      const address = server.address()
      if (!address || typeof address === 'string') throw new Error('未分配测试端口')
      await runWithServer('http://127.0.0.1:' + address.port)
    } finally {
      relay.closeAll()
      server.closeAllConnections()
      await new Promise<void>((done) => server.close(() => done()))
    }
  },
})
test.describe('独立配置宿主', () => {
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
      await page.getByRole('button', { name: 'deepseek-reasoner', exact: true }).click()
      await page.getByTestId('provider-api-key-input').fill(secretKey)

      // 1. 测试连接展示耗时与成功状态
      await page.getByTestId('provider-test-btn').click()
      await expect(page.getByTestId('provider-test-result')).toContainText('连接成功')

      // 2. 保存并启用：真实服务端落盘 + 前端免刷新热切换到 DeepSeek
      await page.getByTestId('provider-save-btn').click()
      await expect(page.getByTestId('provider-status-message')).toContainText('已保存并启用')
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
      await expect(page.getByTestId('provider-status-message')).toContainText('请填写 API Key')

      // 5. 清除本地密钥后平滑回退
      await page.getByTestId('provider-delete-btn').click()
      await expect(page.getByTestId('provider-status-message')).toContainText('已删除')
    } finally {
      await request.delete('/api/settings/providers')
    }
  })
})

test('@F8.6 跨服务商切换只列已启用模型，刷新后保留选择', async ({ page, request }) => {
  for (const [model, name] of [
    ['local-a', 'Alpha'],
    ['local-b', 'Beta'],
  ]) {
    const response = await request.put('/api/settings/providers', {
      data: {
        profileId: '__new__',
        activePreset: 'ollama',
        model,
        name,
        models: [model],
        baseURL: 'http://127.0.0.1:11434/v1',
      },
    })
    expect(response.ok(), await response.text()).toBe(true)
  }
  await page.goto('/')
  const trigger = page.getByTestId('model-config-trigger')
  await expect(trigger).toContainText('离线演示')
  await trigger.click()
  const menu = page.getByTestId('model-config-popover')
  await expect(menu.getByRole('option')).toHaveCount(3)
  await expect(menu.getByRole('option', { name: 'local-b' })).toBeVisible()
  await menu.getByRole('option', { name: 'local-a' }).click()
  await expect(trigger).toContainText('local-a')
  await page.reload()
  await expect(trigger).toContainText('local-a')
})
test('@F8.7 无密钥搜索开关保存后重新加载仍生效', async ({ page }) => {
  await page.goto('/')
  const openSearch = async () => {
    await page.getByRole('button', { name: '设置', exact: true }).click()
    await page.getByTestId('settings-nav-search').click()
  }
  await openSearch()
  await page.getByTestId('websearch-engine-bing').click()
  await expect(page.getByTestId('websearch-api-key-input')).toHaveCount(0)
  await page.getByTestId('websearch-enabled-switch').uncheck()
  await page.getByTestId('websearch-save-btn').click()
  await expect(page.getByTestId('websearch-status-message')).toContainText('已关闭')
  await page.reload()
  await openSearch()
  await expect(page.getByTestId('websearch-enabled-switch')).not.toBeChecked()
  await expect(page.getByTestId('websearch-engine-bing')).toHaveAttribute('aria-checked', 'true')
})
