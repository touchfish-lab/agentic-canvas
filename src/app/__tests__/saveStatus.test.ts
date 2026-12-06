/**
 * issue #159：保存状态汇合点与界面文案。
 * 1) 三处写入的结果汇成已保存 / 保存中 / 保存失败 / 当前不会保存四种状态, 严重者优先;
 * 2) 状态跃迁只在该提示的时候提示一次, 连续失败不重复打扰;
 * 3) 「未写入本机的改动」只从打开页面后的写入开始计, 首轮原样重写与同一份内容重复上报都不算;
 * 4) 顶栏文字、悬停提示、全局轻提示与 Ctrl+S 的提示都跟随真实状态。
 */

import { describe, expect, it } from 'vitest'
import {
  AUTOSAVE_TOAST_TEXT,
  SAVE_RECOVERED_NOTICE,
  SAVED_STATUS,
  SaveStatusTracker,
  canExportBackup,
  canRetrySave,
  needsLeaveConfirmation,
  saveBrokenNotice,
  saveShortcutToast,
  saveStatusLabel,
  saveStatusText,
  saveStatusTitle,
  unavailableSaveStatus,
  type SaveStatus,
  type SaveStatusTransition,
} from '../saveStatus'
import type { StorageWriteResult } from '../../canvas/persistence'

const OK: StorageWriteResult = { ok: true }
const QUOTA: StorageWriteResult = {
  ok: false,
  kind: 'failed',
  reason: '浏览器本地存储空间已满',
}
const OFFLINE: StorageWriteResult = {
  ok: false,
  kind: 'unavailable',
  reason: '浏览器禁用了本地存储',
}

function collectTransitions(tracker: SaveStatusTracker): SaveStatusTransition[] {
  const transitions: SaveStatusTransition[] = []
  tracker.onTransition((transition) => transitions.push(transition))
  return transitions
}

describe('SaveStatusTracker', () => {
  it('初始为已保存; 写入成功时状态对象保持同一个引用, 作为 React 快照不会引起重渲染', () => {
    const tracker = new SaveStatusTracker()
    expect(tracker.getSnapshot()).toBe(SAVED_STATUS)

    tracker.arm()
    tracker.run('document', {}, () => OK)
    tracker.run('sessions', {}, () => OK)

    expect(tracker.getSnapshot()).toBe(SAVED_STATUS)
  })

  it('一处写入失败: 变为保存失败并带上原因, 其余写入成功不改变它', () => {
    const tracker = new SaveStatusTracker()
    tracker.arm()
    const transitions = collectTransitions(tracker)

    tracker.run('document', { v: 1 }, () => OK)
    tracker.run('sessions', { v: 1 }, () => QUOTA)
    expect(tracker.getSnapshot()).toEqual({
      kind: 'failed',
      reason: '浏览器本地存储空间已满',
      unsavedChanges: true,
    })

    tracker.run('prompts', { v: 1 }, () => OK)
    expect(tracker.getSnapshot().kind).toBe('failed')
    expect(transitions).toEqual(['broken'])
  })

  it('失败的通道写成功后回到已保存, 并产生一次「恢复」跃迁', () => {
    const tracker = new SaveStatusTracker()
    tracker.arm()
    const transitions = collectTransitions(tracker)

    tracker.run('sessions', { v: 1 }, () => QUOTA)
    tracker.run('sessions', { v: 2 }, () => OK)

    expect(tracker.getSnapshot()).toEqual({ kind: 'saved', unsavedChanges: false })
    expect(transitions).toEqual(['broken', 'recovered'])
  })

  it('连续失败只提示一次: 再次失败不产生新的跃迁', () => {
    const tracker = new SaveStatusTracker()
    tracker.arm()
    const transitions = collectTransitions(tracker)

    tracker.run('sessions', { v: 1 }, () => QUOTA)
    tracker.run('document', { v: 1 }, () => QUOTA)
    tracker.run('sessions', { v: 2 }, () => QUOTA)

    expect(transitions).toEqual(['broken'])
  })

  it('打开页面时的首轮写入失败不算未保存改动; 之后的失败才算; 全部写成功后清零', () => {
    const tracker = new SaveStatusTracker()

    // 首轮: 把刚读出来的内容原样再写一遍, 没写进去也没有数据处于风险中
    tracker.run('sessions', { initial: true }, () => QUOTA)
    expect(tracker.getSnapshot()).toEqual({
      kind: 'failed',
      reason: '浏览器本地存储空间已满',
      unsavedChanges: false,
    })
    expect(needsLeaveConfirmation(tracker.getSnapshot())).toBe(false)

    tracker.arm()
    tracker.run('document', { v: 1 }, () => OK)
    tracker.run('sessions', { v: 1 }, () => QUOTA)
    expect(tracker.getSnapshot().unsavedChanges).toBe(true)
    expect(needsLeaveConfirmation(tracker.getSnapshot())).toBe(true)

    tracker.run('sessions', { v: 2 }, () => OK)
    expect(tracker.getSnapshot().unsavedChanges).toBe(false)
    expect(needsLeaveConfirmation(tracker.getSnapshot())).toBe(false)
  })

  it('同一份内容被重复上报不算新的改动(如开发模式下副作用重跑)', () => {
    const tracker = new SaveStatusTracker()
    const samePayload = { same: true }
    tracker.run('sessions', samePayload, () => OK)

    tracker.arm()
    tracker.run('sessions', samePayload, () => QUOTA)

    // 这份内容此前已经写进去了: 这次重复上报失败, 没有数据处于风险中
    expect(tracker.getSnapshot()).toEqual({
      kind: 'failed',
      reason: '浏览器本地存储空间已满',
      unsavedChanges: false,
    })
  })

  it('本地存储不可用的优先级高于保存失败', () => {
    const tracker = new SaveStatusTracker()
    tracker.arm()

    tracker.run('sessions', { v: 1 }, () => QUOTA)
    tracker.run('document', { v: 1 }, () => OFFLINE)

    expect(tracker.getSnapshot()).toEqual({
      kind: 'unavailable',
      reason: '浏览器禁用了本地存储',
      unsavedChanges: true,
    })
  })

  it('打开页面时就不可用: 即使有写入返回成功也持续按不可用显示', () => {
    const tracker = new SaveStatusTracker(unavailableSaveStatus())
    expect(tracker.getSnapshot().kind).toBe('unavailable')

    tracker.arm()
    tracker.run('sessions', { v: 1 }, () => OK)

    expect(tracker.getSnapshot()).toEqual({
      kind: 'unavailable',
      reason: '浏览器禁用了本地存储',
      unsavedChanges: false,
    })
  })

  it('写入进行期间状态为「保存中」', () => {
    const tracker = new SaveStatusTracker()
    const seen: SaveStatus[] = []

    tracker.run('document', {}, () => {
      seen.push(tracker.getSnapshot())
      return OK
    })

    expect(seen).toEqual([{ kind: 'saving', unsavedChanges: false }])
    expect(tracker.getSnapshot().kind).toBe('saved')
  })

  it('写入函数自身抛异常: 按失败上报, 不向外抛', () => {
    const tracker = new SaveStatusTracker()
    tracker.arm()

    expect(() =>
      tracker.run('sessions', {}, () => {
        throw new Error('序列化失败')
      }),
    ).not.toThrow()

    expect(tracker.getSnapshot()).toEqual({
      kind: 'failed',
      reason: '画布保存时出错',
      unsavedChanges: true,
    })
  })

  it('状态变化时通知订阅者, 内容不变时不通知; 退订后不再通知', () => {
    const tracker = new SaveStatusTracker()
    let notifications = 0
    const unsubscribe = tracker.subscribe(() => {
      notifications += 1
    })

    tracker.arm()
    tracker.run('document', {}, () => OK)
    expect(notifications).toBe(0)

    tracker.run('document', { v: 1 }, () => QUOTA)
    expect(notifications).toBe(1)

    tracker.run('document', { v: 2 }, () => QUOTA)
    expect(notifications).toBe(1)

    unsubscribe()
    tracker.run('document', { v: 3 }, () => OK)
    expect(notifications).toBe(1)
  })
})

describe('保存状态文案', () => {
  const failed: SaveStatus = {
    kind: 'failed',
    reason: '浏览器本地存储空间已满',
    unsavedChanges: true,
  }
  const offline: SaveStatus = {
    kind: 'unavailable',
    reason: '浏览器禁用了本地存储',
    unsavedChanges: true,
  }

  it('顶栏标签: 保存中 / 已保存 / 保存失败 / 当前不会保存, 出问题时文字带上原因', () => {
    expect(saveStatusText({ kind: 'saving', unsavedChanges: false })).toBe('保存中…')
    expect(saveStatusText(SAVED_STATUS)).toBe('已自动保存')
    expect(saveStatusText(failed)).toBe('保存失败：浏览器本地存储空间已满')
    expect(saveStatusText(offline)).toBe('当前不会保存：浏览器禁用了本地存储')
    expect(saveStatusLabel(failed)).toBe('保存失败')
    expect(saveStatusLabel(offline)).toBe('当前不会保存')
  })

  it('悬停提示只在出问题时给出, 说明现在该怎么办', () => {
    expect(saveStatusTitle(SAVED_STATUS)).toBeUndefined()
    expect(saveStatusTitle(failed)).toContain('「重试」')
    expect(saveStatusTitle(failed)).toContain('「导出备份」')
    expect(saveStatusTitle(offline)).toContain('隐私模式')
  })

  it('全局轻提示: 失败与不可用是失败态并指向顶栏入口, 恢复是成功态', () => {
    expect(saveBrokenNotice(failed)).toEqual({
      kind: 'error',
      text: '画布保存失败：浏览器本地存储空间已满。可点顶栏「重试」，或先点「导出备份」',
    })
    expect(saveBrokenNotice(offline)).toEqual({
      kind: 'error',
      text: '浏览器本地存储不可用，当前不会保存画布的改动，可点顶栏「导出备份」',
    })
    expect(SAVE_RECOVERED_NOTICE).toEqual({ kind: 'ok', text: '画布已重新保存到本机' })
  })

  it('Ctrl+S 的提示跟随真实状态: 保存正常时沿用「画布已自动保存」, 不可用时不提已保存', () => {
    expect(saveShortcutToast(SAVED_STATUS)).toEqual({
      channel: 'workbench',
      text: AUTOSAVE_TOAST_TEXT,
    })
    expect(saveShortcutToast({ kind: 'saving', unsavedChanges: false })).toEqual({
      channel: 'workbench',
      text: '画布正在保存…',
    })
    const offlineToast = saveShortcutToast(offline)
    expect(offlineToast.channel).toBe('global')
    expect(offlineToast).toMatchObject({ notice: { kind: 'error' } })
    expect(JSON.stringify(offlineToast)).not.toContain('已自动保存')
  })

  it('「重试」只在保存失败时出现; 「导出备份」在失败与不可用时都有; 离开确认只在有未写入改动时需要', () => {
    expect(canRetrySave(failed)).toBe(true)
    expect(canRetrySave(offline)).toBe(false)
    expect(canRetrySave(SAVED_STATUS)).toBe(false)

    expect(canExportBackup(failed)).toBe(true)
    expect(canExportBackup(offline)).toBe(true)
    expect(canExportBackup(SAVED_STATUS)).toBe(false)

    expect(needsLeaveConfirmation(failed)).toBe(true)
    expect(needsLeaveConfirmation(offline)).toBe(true)
    // 打开页面时的首轮写入没写进去: 没有改动处于风险中, 不需要离开确认
    expect(needsLeaveConfirmation({ ...failed, unsavedChanges: false })).toBe(false)
    expect(needsLeaveConfirmation(SAVED_STATUS)).toBe(false)
  })
})
