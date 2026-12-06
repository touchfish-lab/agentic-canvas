import { useEffect, useState } from 'react'
import { readNarrowViewport } from './viewportLayout'

/**
 * 当前是否为窄窗口（issue #153）。
 *
 * 首次渲染前同步读出，进入工作区时不会先按宽窗口渲染再收起；挂载后再读一次
 * （从起始页切过来时文档滚动条可能还没消失），之后只在窗口缩放跨过阈值时更新。
 */
export function useNarrowViewport(): boolean {
  const [narrowViewport, setNarrowViewport] = useState(readNarrowViewport)

  useEffect(() => {
    const update = () => setNarrowViewport(readNarrowViewport())
    update()
    window.addEventListener('resize', update)
    return () => window.removeEventListener('resize', update)
  }, [])

  return narrowViewport
}
