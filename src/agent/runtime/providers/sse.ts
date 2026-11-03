/** 最小 SSE 行解析:只取 data: 负载,忽略 event/id/retry 与心跳。 */

export async function* readSseData(response: Response): AsyncIterable<string> {
  const body = response.body
  if (body === null) return
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let newline = buffer.indexOf('\n')
      while (newline >= 0) {
        const line = buffer.slice(0, newline).replace(/\r$/, '')
        buffer = buffer.slice(newline + 1)
        if (line.startsWith('data:')) {
          yield line.slice(5).trimStart()
        }
        newline = buffer.indexOf('\n')
      }
    }
    if (buffer.startsWith('data:')) yield buffer.slice(5).trimStart()
  } finally {
    reader.releaseLock()
  }
}
