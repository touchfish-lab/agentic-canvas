/** readSseData:多行 data、跨 chunk 拼接、残留尾部。 */

import { describe, expect, it } from 'vitest'
import { readSseData } from '../sse'

function responseFrom(chunks: readonly string[]): Response {
  const encoder = new TextEncoder()
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
        controller.close()
      },
    }),
    { status: 200, headers: { 'content-type': 'text/event-stream' } },
  )
}

async function collect(response: Response): Promise<string[]> {
  const out: string[] = []
  for await (const payload of readSseData(response)) out.push(payload)
  return out
}

describe('readSseData', () => {
  it('多行 data 以换行拼接, 并且只在空行时交付', async () => {
    const response = responseFrom(['data: {"a":\ndata: 1}\n\n', 'data: [DONE]\n\n'])
    expect(await collect(response)).toEqual(['{"a":\n1}', '[DONE]'])
  })

  it('跨 chunk 的半行数据被正确拼接', async () => {
    const response = responseFrom(['da', 'ta: {"x":1', '}\n', '\n'])
    expect(await collect(response)).toEqual(['{"x":1}'])
  })

  it('流在空行前结束, 最后一条事件仍然产出', async () => {
    expect(await collect(responseFrom(['data: tail']))).toEqual(['tail'])
  })

  it('忽略注释心跳与 event/id 行', async () => {
    const response = responseFrom([': ping\n\n', 'event: x\nid: 1\ndata: ok\n\n'])
    expect(await collect(response)).toEqual(['ok'])
  })
})
