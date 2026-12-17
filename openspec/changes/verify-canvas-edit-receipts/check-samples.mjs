import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'

const dir = new URL('./samples/', import.meta.url)
const files = readdirSync(dir).filter(name => name.endsWith('.json')).sort()
assert.equal(files.length, 17)
const previous = new Map()
for (const file of files) {
  const sample = JSON.parse(readFileSync(new URL(file, dir), 'utf8'))
  const [scene, round] = file.split(/[-.]/)
  const {elements, transactions, tools, prompt, reply} = sample
  const before = round === '1' ? sample.initial ?? {} : previous.get(scene)
  assert.ok(before && prompt && reply, file)
  assert.deepEqual(transactions.map(tx => tx.id), tools.map(t=>t.transactionId).filter(Boolean), file)
  const touched = new Set(tools.flatMap(t=>t.affectedIds))
  for (const op of transactions.flatMap(tx=>tx.operations)) touched.add(op.elementId ?? op.element?.id)
  const changed = [...new Set([...Object.keys(before), ...Object.keys(elements)])]
    .filter(id=>!isDeepStrictEqual(before[id],elements[id]))
  for(const id of changed) assert.ok(touched.has(id),file+' '+id)
  console.log(scene,round,Object.keys(elements).length,transactions.length,changed.length)
  previous.set(scene,elements)
}
