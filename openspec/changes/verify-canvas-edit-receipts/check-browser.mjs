// 在仓库根目录执行。只将仓库中已有的回归样本载入断网 Chromium。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { chromium } from '@playwright/test'
import { build } from 'vite'

const read = (file) => JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'))
const { scenarios } = read('./prompts.json')
const required = [
  'V2日常22',
  'V2日常25',
  'V2日常31',
  'V2拓展12',
  'V2拓展15',
  'V3新增05',
  'V3新增08',
  'V3新增14',
  'V2回归08',
]

// 使用当前检出的源码，不启用 Vite 项目插件、代理或开发服务器。
async function bundle(entry, name) {
  const [result] = await build({
    configFile: false,
    envFile: false,
    logLevel: 'error',
    build: { write: false, minify: false, lib: { entry: resolve(entry), name, formats: ['iife'] } },
  })
  const chunks = result.output.filter((o) => o.type === 'chunk')
  assert.equal(chunks.length, 1)
  return chunks[0].code
}

const storeScript = await bundle('src/canvas/store.ts', 'Canvas')
const receiptScript = await bundle('src/agent/quality/edit-receipt.ts', 'Receipts')
const browser = await chromium.launch()
try {
  const page = await browser.newPage({ offline: true, serviceWorkers: 'block' })
  const requests = []
  page.on('request', (request) => requests.push(request.url()))
  await page.addScriptTag({ content: storeScript })
  await page.addScriptTag({ content: receiptScript })
  let count = 0,
    total = 0
  for (const scene of required) {
    const prompts = scenarios.find((s) => s.scene === scene)?.prompts
    assert.ok(prompts?.length, scene)
    const rounds = prompts.map((prompt, n) => {
      const file = scene + '-' + (n + 1)
      const sample = read('./samples/' + file + '.json')
      assert.equal(sample.prompt.replace(/^针对元素 [^：]+：/u, ''), prompt, file)
      return { file, ...sample }
    })
    const results = await page.evaluate((samples) => {
      const store = window.Canvas.createCanvasStore()
      let clock = 0
      return samples.map(({ file, prompt, reply, initial, transactions, tools }) => {
        function commit(id, operations, origin) {
          const tx = {
            id,
            operations,
            origin,
            episode: file,
            actorId: origin,
            hlc: { physical: 1, counter: ++clock },
          }
          const applied = store.applyTransaction(tx)
          return { tx, ids: applied.affectedIds }
        }
        if (initial)
          commit(
            'seed',
            Object.values(initial).map((element) => ({ kind: 'create', element })),
            'user',
          )
        const start = store.getSnapshot().transactions.length
        const receipt = new window.Receipts.EditReceipt(prompt, () => store.getDocument(), file)
        let index = 0
        for (const [i, tool] of tools.entries()) {
          const call = { callId: String(i), toolName: tool.name }
          if (!tool.ok) {
            if (tool.transactionId) throw Error(file + ' 失败工具带事务')
            receipt.record({ ...call, ok: false, code: 'execution_failed', message: '历史失败' })
            continue
          }
          let transaction
          if (tool.transactionId) {
            const row = transactions[index++]
            if (row?.id !== tool.transactionId) throw Error(file + ' 事务顺序不符')
            const { tx, ids } = commit(row.id, row.operations, 'agent')
            receipt.captureCommit(tx, ids)
            transaction = tx
          }
          receipt.record({ ...call, ok: true, affectedIds: tool.affectedIds, transaction })
        }
        const { text, repair } = receipt.finish(reply)
        const snapshot = store.getSnapshot()
        return {
          text,
          repair,
          elements: snapshot.document.elements,
          transactions: snapshot.transactions
            .slice(start)
            .map(({ id, operations }) => ({ id, operations })),
        }
      })
    }, rounds)
    for (const [i, expected] of rounds.entries()) {
      const actual = results[i],
        id = expected.file
      assert.deepEqual(actual.transactions, expected.transactions, id + ' 当轮提交')
      assert.deepEqual(actual.elements, expected.elements, id + ' 最终文档')
      assert.equal(
        actual.text.includes('有工具未成功'),
        expected.tools.some((t) => !t.ok),
        id + ' 工具错误',
      )
      if (expected.initial) {
        for (const [key, node] of Object.entries(expected.initial)) {
          assert.deepEqual(actual.elements[key].position, node.position, id + ' 原框位置')
          assert.equal(actual.elements[key].text, node.text, id + ' 原框文字')
          assert.ok(expected.reply.includes(node.text), id + ' 规划器回执')
        }
        assert.equal(actual.text.match(/• 新增/g)?.length, 6, id + ' 新节点与连线')
      } else {
        const list = (text) => text.split('\n').filter((line) => /^• |^另有 /u.test(line))
        assert.ok(list(expected.reply).length, id + ' 缺少历史改动列表')
        assert.deepEqual(list(actual.text), list(expected.reply), id + ' 可见改动')
      }
      assert.equal(actual.repair, undefined, id + ' 不应重复补写')
      if (!expected.tools.some((t) => !t.ok))
        assert.doesNotMatch(actual.text, /未完成或未核实/u, id + ' 误报')
      console.log(
        id,
        actual.transactions.length + ' 笔事务',
        Object.keys(actual.elements).length + ' 个元素',
      )
      count++
      total += actual.transactions.length
    }
  }
  assert.deepEqual(requests, [])
  assert.equal(count, 17)
  assert.equal(total, 38)
  console.log('离线核对通过', count + ' 轮', total + ' 笔事务')
} finally {
  await browser.close()
}
