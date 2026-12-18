import { useEffect, useMemo, useSyncExternalStore } from 'react'
import type { CanvasElement } from '../../shared/element'
import { connectorFontReady, loadConnectorFont } from '../layout/connectorGeometry'

function subscribe(notify: () => void) {
  const fonts = typeof document !== 'undefined' ? document.fonts : undefined
  fonts?.addEventListener('loadingdone', notify)
  fonts?.addEventListener('loadingerror', notify)
  return () => {
    fonts?.removeEventListener('loadingdone', notify)
    fonts?.removeEventListener('loadingerror', notify)
  }
}

/** 字体交换可能改变标签宽度。加载期间隔离临时布局，就绪后重算绘制顺序与内容范围。 */
export function useLayoutElements(elements: Readonly<Record<string, CanvasElement>>) {
  const ready = useSyncExternalStore(subscribe, connectorFontReady, () => true)
  useEffect(() => {
    if (
      !ready &&
      Object.values(elements).some((el) => el.type === 'connector' && el.text?.trim())
    ) {
      loadConnectorFont()
    }
  }, [elements, ready])
  return useMemo(() => (ready ? elements : { ...elements }), [elements, ready])
}
