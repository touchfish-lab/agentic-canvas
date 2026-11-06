/** 最小 SSE 解析:按空行切分事件,多行 data: 以换行拼接;忽略 event/id/retry 与心跳。 */

/** 单次事件缓冲区上限,防止上游只发不换行导致内存无限增长。 */
const MAX_BUFFER_CHARS = 1_000_000

export async function* readSseData(response: Response): AsyncIterable<string> {
  const body = response.body
  if (body === null) return
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let dataLines: string[] = []

  // 一个事件结束(空行)时才交给消费方;多行 data 按规范以 \n 连接
  const takeEvent = (): string | undefined => {
    if (dataLines.length === 0) return undefined
    const payload = dataLines.join('\n')
    dataLines = []
    return payload
  }

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      if (buffer.length > MAX_BUFFER_CHARS) {
        throw new Error('SSE 响应单行过长,已中止解析')
      }
      let newline = buffer.indexOf('\n')
      while (newline >= 0) {
        const line = buffer.slice(0, newline).replace(/\r$/, '')
        buffer = buffer.slice(newline + 1)
        if (line === '') {
          const payload = takeEvent()
          if (payload !== undefined) yield payload
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).replace(/^ /, ''))
        }
        newline = buffer.indexOf('\n')
      }
    }
    // flush 解码器与末尾未以空行结束的事件
    buffer += decoder.decode()
    const tail = buffer.replace(/\r$/, '')
    if (tail.startsWith('data:')) dataLines.push(tail.slice(5).replace(/^ /, ''))
    const payload = takeEvent()
    if (payload !== undefined) yield payload
  } finally {
    // 消费方提前退出([DONE]/解析失败/中断)时必须取消 body,否则连接不归还连接池
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
