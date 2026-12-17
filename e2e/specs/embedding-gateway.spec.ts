import { test, expect } from '@playwright/test'
import { createProviderConfigStore } from '../../src/server/provider-config'
import { handleEmbeddings } from '../../src/server/embeddings'

// V2回归01、V2日常30 直接验证代理响应，客户端退避由 search.test.ts 单独验证。
const prompts = [
  '帮我画一张思维导图：独立开发者做一款 AI 播客剪辑工具的冷启动全案，包含产品定位、核心功能（WebSocket 实时协作、Whisper 语音转写、FFmpeg 自动去气口）、获客渠道、变现模式四大分支，每分支下给 3~4 个具体二级节点',
  '针对『获客渠道』分支，进一步向下展开 4 个具体冷启动动作和对应首月转化指标，保持导图清晰不重叠',
  '给首月最关键的 3 个动作做视觉重点标记，并优化整张导图的布局间距',
  '想拍一条 60 秒科普短视频『为什么喝完咖啡反而更困』，帮我按『前 3 秒黄金钩子 → 3 个通俗解释画面 → 结尾互动提问』画成横向分镜脚本卡',
  '前 3 秒钩子不够抓人，帮我换成更有反差感的开场台词，并给每张卡加上预计秒数',
]

test('#366 五轮原始输入在自定义聊天网关复用时均收到脱敏的关键词回退', async ({
  page,
}, testInfo) => {
  const store = createProviderConfigStore({}, { configPath: testInfo.outputPath('settings.json') })
  store.update({
    activePreset: 'custom-openai',
    baseURL: 'https://custom.example/v1',
    model: 'deepseek-v4.1-flash',
    apiKey: 'test-key',
  })
  const seen: unknown[] = []
  await page.route('**/api/embeddings', async (route) => {
    const req = route.request()
    const response = await handleEmbeddings(
      new Request(req.url(), { method: 'POST', headers: req.headers(), body: req.postData() }),
      {
        ...store.getEmbeddingsOptions(),
        fetchImpl: async (url, init) => {
          seen.push([String(url), JSON.parse(String(init?.body)).input])
          return new Response('private upstream details', { status: 404 })
        },
      },
    )
    await route.fulfill({
      status: response.status,
      contentType: 'application/json',
      body: await response.text(),
    })
  })
  await page.goto('/')
  const replies = await page.evaluate(async (inputs) => {
    const list = []
    for (const input of inputs) {
      const r = await fetch('/api/embeddings', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-embedding-fallback': 'keyword' },
        body: JSON.stringify({ input }),
      })
      list.push([r.status, await r.json()])
    }
    return list
  }, prompts)
  expect(seen).toEqual(prompts.map((p) => ['https://custom.example/v1/embeddings', [p]]))
  expect(replies).toEqual(
    prompts.map(() => [200, { fallback: 'keyword', reason: 'temporary', upstreamStatus: 404 }]),
  )
})
