/**
 * 导出偏好单元测试（issue #161）：导出菜单「包含归因角标」开关的本地存储。
 * 默认关闭；只有显式写入 'true' 才算打开；损坏值与存储异常都回落到关闭。
 */

import { describe, expect, it, vi } from 'vitest'
import {
  EXPORT_INCLUDE_BADGE_KEY,
  loadExportIncludeBadge,
  saveExportIncludeBadge,
} from '../exportPreference'

function createMemoryStorage(initial: Record<string, string> = {}): Storage {
  const data = new Map<string, string>(Object.entries(initial))
  return {
    get length() {
      return data.size
    },
    key: (index) => Array.from(data.keys())[index] ?? null,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    },
    removeItem: (key) => {
      data.delete(key)
    },
    clear: () => data.clear(),
  }
}

describe('导出偏好 exportPreference', () => {
  it('未设置时默认关闭', () => {
    expect(loadExportIncludeBadge(createMemoryStorage())).toBe(false)
  })

  it('只有写入 true 才算打开，其余取值一律视为关闭', () => {
    expect(
      loadExportIncludeBadge(createMemoryStorage({ [EXPORT_INCLUDE_BADGE_KEY]: 'true' })),
    ).toBe(true)
    for (const raw of ['false', '1', 'yes', 'TRUE', '']) {
      expect(loadExportIncludeBadge(createMemoryStorage({ [EXPORT_INCLUDE_BADGE_KEY]: raw }))).toBe(
        false,
      )
    }
  })

  it('保存后读回的值与写入一致，键名为独立的一位开关', () => {
    const storage = createMemoryStorage()
    expect(saveExportIncludeBadge(true, storage)).toBe(true)
    expect(storage.getItem(EXPORT_INCLUDE_BADGE_KEY)).toBe('true')
    expect(loadExportIncludeBadge(storage)).toBe(true)

    expect(saveExportIncludeBadge(false, storage)).toBe(true)
    expect(storage.getItem(EXPORT_INCLUDE_BADGE_KEY)).toBe('false')
    expect(loadExportIncludeBadge(storage)).toBe(false)
  })

  it('存储读取抛错时回落到默认关闭，写入抛错时返回 false 且不向外抛', () => {
    const brokenRead = {
      getItem: () => {
        throw new Error('SecurityError')
      },
      setItem: () => {},
    }
    expect(loadExportIncludeBadge(brokenRead)).toBe(false)

    const brokenWrite = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError')
      },
    }
    expect(saveExportIncludeBadge(true, brokenWrite)).toBe(false)

    // 写入正常时回报已保存，并以字符串形式落盘
    const setItem = vi.fn()
    const writable = { getItem: () => null, setItem } as unknown as Storage
    expect(saveExportIncludeBadge(true, writable)).toBe(true)
    expect(setItem).toHaveBeenCalledWith(EXPORT_INCLUDE_BADGE_KEY, 'true')
  })

  it('没有可用存储对象时读取为关闭、写入回报未保存', () => {
    expect(loadExportIncludeBadge(undefined)).toBe(false)
    expect(saveExportIncludeBadge(true, undefined)).toBe(false)
  })
})
