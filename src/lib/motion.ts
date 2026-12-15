/**
 * 回调 ref 驱动的入场动效公共工具（弹窗、流程虚影与连线描亮共用）。
 *
 * - `canAnimate`：系统减弱动态效果或缺少 Web Animations 时直接显示最终状态；
 * - `playOnMount`：同一节点 + 同一 key 只播放一次。React 19 StrictMode 开发态的
 *   ref attach→cleanup→attach、父组件传入不稳定回调 ref 造成的重绑，都复用同一次播放；
 *   cleanup 延迟到微任务，只有未被同 key 重新绑定（真正卸载或 key 变化）时才停止。
 */

type Stop = () => void

interface Entry {
  readonly key: unknown
  readonly stop: Stop
  readonly cleanup: Stop
  pending: boolean
}

const entries = new WeakMap<Element, Entry>()

export function canAnimate<T extends Element>(element: T | null): element is T {
  return (
    typeof element?.animate === 'function' &&
    !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  )
}

export function playOnMount<T extends Element>(
  element: T | null,
  play: (element: T) => Stop | undefined,
  key?: unknown,
): Stop | undefined {
  if (!canAnimate(element)) return
  const current = entries.get(element)
  if (current && current.key === key) {
    current.pending = false
    return current.cleanup
  }
  const stop = play(element) ?? (() => {})
  const entry: Entry = {
    key,
    stop,
    pending: false,
    cleanup: () => {
      entry.pending = true
      queueMicrotask(() => {
        if (!entry.pending) return
        // 同一 tick 内多次 cleanup 只停止一次
        entry.pending = false
        entry.stop()
        if (entries.get(element) === entry) entries.delete(element)
      })
    },
  }
  entries.set(element, entry)
  return entry.cleanup
}
