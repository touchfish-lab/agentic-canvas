/**
 * 来源（issue #195）单元测试：
 * 1) 清空 localStorage 冷启动默认关闭透镜，画布无角标 / 图例；
 * 2) 显式开启后写入偏好，重新挂载 App 仍保持开启，关闭时清空聚光筛选；
 * 3) 瞬态高亮纯派生层（轮次 affectedIds 并集、审计条目、协作者 actorId）。
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { App } from '../App'
import {
  affectedIdsForAuditEntry,
  affectedIdsForEpisode,
  attributionKindForEpisode,
  elementIdsForActor,
  transientHighlightColor,
} from '../../canvas/attributionHighlight'
import { ATTRIBUTION_PALETTE } from '../../canvas/attribution'
import type { ExecutionRecordEntry } from '../../agent/panel/types'
import type { AuditLogEntry } from '../../canvas/auditTrail'

const LENS_KEY = 'ac::canvas::attribution::v1'

function record(callId: string, episode: string, ids: readonly string[]): ExecutionRecordEntry {
  return {
    callId,
    toolName: 'create_elements',
    episode,
    inputSummary: '{}',
    status: 'success',
    result: {
      ok: true,
      toolName: 'create_elements',
      callId,
      affectedIds: ids,
    },
  }
}

function auditEntry(ids: readonly string[]): AuditLogEntry {
  return {
    id: 'tx-1',
    transactionIds: ['tx-1'],
    episode: 'ep-1',
    actorKind: 'remote',
    actorId: 'peer-b',
    actorDisplay: '协作者 B',
    category: 'create',
    summary: '创建元素',
    timestamp: 1_700_000_000_000,
    reverted: false,
    isRevertAction: false,
    operations: [],
    affectedIds: ids,
    elementLabels: {},
  }
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  vi.stubEnv('VITE_AGENT_PROVIDER', 'mock')
  vi.stubEnv('VITE_AGENT_MODEL', '')
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('来源默认关闭与显式开启（#195）', () => {
  it('清空存储冷启动无角标 / 图例，按钮文案为「来源」', () => {
    render(<App autoSyncProviderSettings={false} />)
    expect(screen.queryByTestId('attribution-toggle-btn')).toBeNull()
    fireEvent.doubleClick(screen.getByTestId('toolbar-create-rectangle'))
    const toggle = screen.getByTestId('attribution-toggle-btn')
    expect(toggle.getAttribute('aria-pressed')).toBe('false')
    expect(toggle.textContent).toBe('来源')
    expect(screen.queryByTestId('attribution-legend')).toBeNull()
    expect(document.querySelector('[data-role="attribution-badge"]')).toBeNull()
    expect(document.querySelector('[data-layer="transient-highlight"]')).toBeNull()
  })

  it('显式开启后写入偏好，重新挂载仍开启且角标随之出现', () => {
    const { unmount } = render(<App autoSyncProviderSettings={false} />)
    fireEvent.doubleClick(screen.getByTestId('toolbar-create-rectangle'))
    expect(document.querySelector('[data-role="attribution-badge"]')).toBeNull()

    fireEvent.click(screen.getByTestId('attribution-toggle-btn'))
    expect(window.localStorage.getItem(LENS_KEY)).toBe('true')
    expect(screen.getByTestId('attribution-legend')).toBeTruthy()
    expect(document.querySelectorAll('[data-role="attribution-badge"]')).toHaveLength(1)

    // 聚光筛选后关闭透镜，dimmed 样式不应残留
    fireEvent.click(screen.getByTestId('attribution-filter-user'))
    fireEvent.click(screen.getByTestId('attribution-toggle-btn'))
    expect(screen.queryByTestId('attribution-legend')).toBeNull()
    expect(window.localStorage.getItem(LENS_KEY)).toBe('false')
    unmount()

    window.localStorage.setItem(LENS_KEY, 'true')
    render(<App autoSyncProviderSettings={false} />)
    expect(screen.getByTestId('attribution-toggle-btn').getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByTestId('attribution-legend')).toBeTruthy()
  })
})

describe('透镜关闭入口与筛选态清理（#195）', () => {
  it('设置抽屉关闭透镜后重新开启,聚光筛选态不复活', () => {
    render(<App autoSyncProviderSettings={false} />)

    fireEvent.doubleClick(screen.getByTestId('toolbar-create-rectangle'))
    fireEvent.click(screen.getByTestId('attribution-toggle-btn'))
    fireEvent.click(screen.getByTestId('attribution-filter-agent'))
    expect(screen.getByTestId('attribution-filter-agent').getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(document.querySelector('button.sidebar-settings-btn')!)
    fireEvent.click(screen.getByTestId('settings-nav-behavior'))
    fireEvent.click(screen.getByTestId('settings-attribution-switch'))
    expect(screen.queryByTestId('attribution-legend')).toBeNull()
    fireEvent.click(document.querySelector('.settings-scrim')!)
    fireEvent.click(screen.getByTestId('attribution-toggle-btn'))
    expect(screen.getByTestId('attribution-filter-agent').getAttribute('aria-pressed')).toBe(
      'false',
    )
    expect(
      [...document.querySelectorAll('.canvas-frame svg g[data-element-id]')].some(
        (node) => (node as HTMLElement).style.opacity === '0.25',
      ),
    ).toBe(false)
  })
})

describe('瞬态高亮纯派生层（#195）', () => {
  it('轮次并集去重、忽略失败记录，审计条目与协作者集合精确匹配', () => {
    const records: ExecutionRecordEntry[] = [
      record('call-1', 'ep-1', ['a', 'b']),
      record('call-2', 'ep-1', ['b', 'c']),
      record('call-3', 'ep-2', ['z']),
      { ...record('call-4', 'ep-1', ['ignored']), status: 'failure' },
    ]
    expect(affectedIdsForEpisode(records, 'ep-1')).toEqual(['a', 'b', 'c'])
    expect(attributionKindForEpisode(records, 'ep-1')).toBe('agent')
    const userRecord = record('call-5', 'ep-3', ['u'])
    expect(
      attributionKindForEpisode(
        [
          {
            ...userRecord,
            result: {
              ok: true,
              toolName: 'create_elements',
              callId: 'call-5',
              affectedIds: ['u'],
              transaction: { id: 'tx', origin: 'user', actorId: 'user-local' } as never,
            },
          },
        ],
        'ep-3',
      ),
    ).toBe('user')
    expect(attributionKindForEpisode([], 'ep-3')).toBe('agent')
    expect(affectedIdsForEpisode(records, 'missing')).toEqual([])
    expect(affectedIdsForAuditEntry(auditEntry(['x', 'x', 'y']))).toEqual(['x', 'y'])

    const attributions = {
      e1: {
        kind: 'remote' as const,
        origin: 'user' as const,
        actorId: 'peer-b',
        episode: 'ep',
        transactionId: 'tx',
        hlc: { physical: 1, counter: 0 },
      },
      e2: {
        kind: 'remote' as const,
        origin: 'user' as const,
        actorId: 'peer-c',
        episode: 'ep',
        transactionId: 'tx',
        hlc: { physical: 1, counter: 0 },
      },
      e3: {
        kind: 'user' as const,
        origin: 'user' as const,
        actorId: 'user-local',
        episode: 'ep',
        transactionId: 'tx',
        hlc: { physical: 1, counter: 0 },
      },
    }
    expect(elementIdsForActor(attributions, ['peer-b', 'user-local'])).toEqual(['e1', 'e3'])
    expect(elementIdsForActor(attributions, ['user-local', 'peer-self'])).toEqual(['e3'])
    expect(elementIdsForActor(attributions, ['unknown'])).toEqual([])
    expect(transientHighlightColor('agent')).toBe(ATTRIBUTION_PALETTE.agent.accent)
  })
})

describe('审计卡片 hover / focus 双槽隔离（issue #195 B 线 review）', () => {
  it('键盘 focus 的高亮不因鼠标离开被清除，失焦后才消失', async () => {
    const { container } = render(<App autoSyncProviderSettings={false} />)
    fireEvent.doubleClick(screen.getByTestId('toolbar-create-rectangle'))
    if (screen.queryByTestId('right-workbench') === null) {
      fireEvent.click(screen.getByTestId('toggle-right-workbench-btn'))
    }
    fireEvent.click(screen.getByTestId('right-tab-audit'))
    const card = await screen.findByTestId(/^audit-entry-/)
    const rings = () => container.querySelectorAll('[data-role="transient-highlight-ring"]')

    fireEvent.focus(card)
    await waitFor(() => expect(rings().length).toBeGreaterThan(0))
    // 悬停后再移开只清 hover 槽:焦点仍停留在卡片上,高亮必须保持
    fireEvent.mouseEnter(card)
    fireEvent.mouseLeave(card)
    expect(rings().length).toBeGreaterThan(0)
    fireEvent.blur(card)
    await waitFor(() => expect(rings()).toHaveLength(0))
  })
})
