import { expect, test } from '@playwright/test'
import { LAUNCHER_PASTE_PROMPT_PREFIX } from '../../src/agent/panel/commandBarPrompt'
import { agentSessionStorageKey } from '../../src/agent/session/storage'
import { createEmptyCanvasDocument } from '../../src/shared/element'
import { ensureRightDrawerOpen, openSeededCanvasWorkspace } from '../helpers/workbench'

const code =
  Array.from({ length: 115 }, (_, i) => (i === 3 ? '' : '    const node' + i + ' = ' + i)).join(
    '\n',
  ) + ' \t\n'
for (const mode of ['抽屉', '粘贴转图', '仅文件'] as const) {
  test(
    '@F4.9 ' + mode + '逐字保留代码的首行缩进、内部空行和末尾换行，展开、收起和刷新一致',
    async ({ page }) => {
      // 并行用例共用服务端数据库，给每个会话独立的画布 ID，避免刷新时串入另一轮。
      const doc = createEmptyCanvasDocument({ id: 'code-roundtrip-' + crypto.randomUUID() })
      await openSeededCanvasWorkspace(page, { document: doc })
      if (mode !== '粘贴转图') await ensureRightDrawerOpen(page)
      const input = page.locator('textarea[data-agent-input]')
      let prefix = ''
      if (mode === '仅文件') {
        await page
          .getByTestId('code-attachment')
          .setInputFiles({ name: 'code.ts', mimeType: 'text/plain', buffer: Buffer.from(code) })
        await expect(page.getByTitle('移除附件')).toContainText('code.ts')
        prefix = '附件 code.ts（仅作为参考资料）\n'
      } else {
        await input.fill(code)
        if (mode === '粘贴转图') prefix = LAUNCHER_PASTE_PROMPT_PREFIX
      }
      await input.press('Enter')
      const drawer = page.getByTestId('right-workbench')
      const bubble = drawer.locator('.user-bubble')
      const lines = mode === '仅文件' ? 116 : 115
      for (const reload of [false, true]) {
        if (reload) {
          await page.reload()
          await ensureRightDrawerOpen(page)
        }
        await expect(bubble).toHaveCount(1)
        const toggle = bubble.getByRole('button')
        await expect(toggle).toHaveText('展开全部（共 ' + lines + ' 行）')
        await expect(bubble).not.toContainText('node114')
        await toggle.click()
        await expect(toggle).toHaveText('收起')
        // Playwright 的文本匹配会归一化空白，直接取文字节点排除操作按钮。
        expect(await bubble.evaluate((n) => n.firstChild?.textContent)).toBe(prefix + code)
        await toggle.click()
        await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      }
    },
  )
}

test('@F4.9 窄抽屉中单换行分行，宽表格和代码独立滚动，长标识符不拆行', async ({ page }) => {
  const doc = createEmptyCanvasDocument({ id: 'markdown-reply-' + crypto.randomUUID() })
  const text = [
    '第一条',
    '第二条',
    '',
    '|Key|Name|Metric|Type|',
    '|---|---|---|---|',
    '|maxTurnDurationMs<br>说明|restoreOriginalDocument|minimumSizeForNewlyCreatedCanvas|A12|',
    '',
    '请在接近行末的位置检查参数 `controller.signal)`',
    '',
    '`' + 'runBeforeToolCallWaterfall.controller_signal.'.repeat(4) + '`',
    '',
    '~~~txt',
    '    start' + '-'.repeat(104) + ' end',
    '~~~',
  ].join('\n')
  await page.addInitScript(
    ({ key, text }) => {
      localStorage.setItem(
        key,
        JSON.stringify(
          ['user', 'assistant'].map((kind, i) => ({
            kind,
            id: 'e' + i,
            turnId: 't',
            text: i ? text : '解释每个参数',
            at: 1700000000001 + i,
          })),
        ),
      )
    },
    { key: agentSessionStorageKey(doc.id), text },
  )
  await page.setViewportSize({ width: 1024, height: 768 })
  await openSeededCanvasWorkspace(page, { document: doc })
  await ensureRightDrawerOpen(page)
  const body = page.getByTestId('right-workbench').locator('.agent-markdown')
  await expect(body.locator('table')).toBeVisible()
  await page.evaluate(async () => {
    await document.fonts.ready
  })
  const result = await body.evaluate((n) => {
    const lineCount = (el: Element) => {
      const range = document.createRange()
      range.selectNodeContents(el)
      return new Set(
        [...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top)),
      ).size
    }
    const last = n.querySelector('td:last-child')!
    const scroller = n.querySelector('.agent-table-scroll')!
    const scroll = ['pre', '.agent-table-scroll'].map((q) => {
      const box = n.querySelector(q)!
      box.scrollLeft = box.scrollWidth
      return (
        box.scrollLeft > 0 &&
        box.clientWidth <= n.clientWidth &&
        getComputedStyle(box).overflowX === 'auto'
      )
    })
    return {
      lines: lineCount(n.querySelector('p')!),
      cells: [...n.querySelectorAll('td')].map(lineCount),
      scroll,
      lastVisible: last.getBoundingClientRect().right <= scroller.getBoundingClientRect().right + 1,
      inline: [...n.querySelectorAll('p code')].map((el) => lineCount(el) === 1),
      fits: n.scrollWidth <= n.clientWidth,
    }
  })
  expect(result).toEqual({
    lines: 2,
    cells: [2, 1, 1, 1],
    scroll: [true, true],
    lastVisible: true,
    inline: [true, false],
    fits: true,
  })
})
