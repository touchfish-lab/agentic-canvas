/**
 * 空闲状态检测 hook（issue #196）：
 *
 * 按混合主动原则检测用户是否在画布区停手指定时长（默认 2500ms）：
 * - `pointerdown`、按住拖拽移动（`pointermove` 且 `buttons > 0`）、`keydown` 与 `activitySignal`（文档变动）都会重置计时；
 * - 非拖拽状态的普通鼠标悬停移动（`buttons === 0`）不打断空闲判定，便于悬停查看体检胶囊；
 * - `ignoreSelector` 命中的目标（例如胶囊自身按钮）不触发空闲复位，避免在 `pointerdown` 与 `click` 之间提前卸载自身；
 * - `paused` 为 true 时暂停并强制返回非空闲。
 */

import { useEffect, useState } from 'react'

export interface UseIdleOptions {
  /** 外部活动版本号（如 store 事务计数）；变化时立即复位为空闲前等待 */
  readonly activitySignal?: number
  /** 为 true 时暂停计时并保持非空闲 */
  readonly paused?: boolean
  /** 匹配此选择器的事件目标不重置空闲态（避免交互浮层在 click 前因 pointerdown 自毁） */
  readonly ignoreSelector?: string
  /** 每次达到空闲阈值时调用一次 */
  readonly onIdle?: () => void
}

export function useIdle(ms = 2500, options: UseIdleOptions = {}): boolean {
  const { activitySignal = 0, paused = false, ignoreSelector, onIdle } = options
  const [idleState, setIdleState] = useState<{
    readonly idle: boolean
    readonly signal: number
  }>({
    idle: false,
    signal: activitySignal,
  })

  useEffect(() => {
    if (paused) {
      const resetTimer = window.setTimeout(() => {
        setIdleState((prev) =>
          !prev.idle && prev.signal === activitySignal
            ? prev
            : { idle: false, signal: activitySignal },
        )
      }, 0)
      return () => window.clearTimeout(resetTimer)
    }

    let timer: number | null = null
    const isIgnoredTarget = (target: EventTarget | null): boolean =>
      ignoreSelector !== undefined &&
      target instanceof Element &&
      target.closest(ignoreSelector) !== null

    const schedule = () => {
      if (timer !== null) {
        window.clearTimeout(timer)
      }
      timer = window.setTimeout(() => {
        timer = null
        setIdleState({ idle: true, signal: activitySignal })
        onIdle?.()
      }, ms)
    }

    const markActive = (event: Event) => {
      // Tab / Shift+Tab 是键盘用户把焦点移入胶囊的唯一途径；若按活动处理，
      // 胶囊会在焦点落到内部按钮之前被卸载，按钮永远无法键盘到达
      if (event instanceof KeyboardEvent && event.key === 'Tab') return
      if (isIgnoredTarget(event.target)) return
      setIdleState((prev) =>
        !prev.idle && prev.signal === activitySignal
          ? prev
          : { idle: false, signal: activitySignal },
      )
      schedule()
    }

    const handlePointerMove = (event: PointerEvent) => {
      if (event.buttons > 0) {
        markActive(event)
      }
    }

    schedule()
    window.addEventListener('pointerdown', markActive, true)
    window.addEventListener('pointermove', handlePointerMove, true)
    window.addEventListener('keydown', markActive, true)

    return () => {
      if (timer !== null) {
        window.clearTimeout(timer)
      }
      window.removeEventListener('pointerdown', markActive, true)
      window.removeEventListener('pointermove', handlePointerMove, true)
      window.removeEventListener('keydown', markActive, true)
    }
  }, [ms, activitySignal, paused, ignoreSelector, onIdle])

  return !paused && idleState.idle && idleState.signal === activitySignal
}
