/**
 * store 订阅驱动渲染的数据接口(任务 5.4, M1-F)
 *
 * 渲染层只读快照与瞬态, 不写状态;快照由 store 保证不可变,
 * 事件携带的快照对象在同一事件内引用稳定。
 * 以 useSyncExternalStore 订阅 store 事件流: 事件到达时更新缓存快照
 * 并通知 React 重渲染, 两次事件之间 getSnapshot 返回同一引用。
 */

import { useCallback, useRef, useSyncExternalStore } from 'react'
import type { CanvasStore, CanvasStoreSnapshot } from '../../shared/store'

/**
 * 订阅画布 store, 返回当前快照
 * store 任意事件(事务应用、瞬态变化、重置)都会触发组件重渲染
 */
export function useCanvasSnapshot(store: CanvasStore): CanvasStoreSnapshot {
  const cacheRef = useRef<CanvasStoreSnapshot | null>(null)
  if (cacheRef.current === null) {
    cacheRef.current = store.getSnapshot()
  }

  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      const unsubscribe = store.subscribe((snapshot) => {
        cacheRef.current = snapshot
        onStoreChange()
      })
      // 覆盖首次渲染与订阅生效之间发生的变化
      const latest = store.getSnapshot()
      if (latest !== cacheRef.current) {
        cacheRef.current = latest
        onStoreChange()
      }
      return unsubscribe
    },
    [store],
  )

  const getSnapshot = useCallback(() => cacheRef.current as CanvasStoreSnapshot, [])

  return useSyncExternalStore(subscribe, getSnapshot)
}
