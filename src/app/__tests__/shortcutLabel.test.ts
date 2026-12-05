/**
 * 快捷键平台判定与格式化(issue #157)单元测试:
 * 1) 平台判定:依次读取 userAgentData.platform、navigator.platform、navigator.userAgent,
 *    识别不出时按非 macOS 处理;
 * 2) 格式化:macOS 显示 ⌘ / ⇧ / ⌥ / ⌃ 并按 Control、Option、Shift、Command 排序,
 *    Windows 与 Linux 显示 Ctrl / Shift / Alt 并用「+」连接;
 * 3) 首次提示的本地偏好读写。
 */

import { describe, expect, it } from 'vitest'
import {
  detectKeyboardPlatform,
  formatShortcut,
  keyboardPlatformName,
  readPlatformSignals,
  resolveKeyboardPlatform,
  withShortcutHint,
} from '../shortcutLabel'
import {
  SHORTCUTS_HINT_SEEN_KEY,
  loadShortcutsHintSeen,
  saveShortcutsHintSeen,
} from '../shortcutsHintPreference'

const MAC_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const WINDOWS_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const LINUX_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'

/** 界面上实际用到的全部快捷键组合 */
const ALL_SHORTCUTS: ReadonlyArray<readonly string[]> = [
  ['v'],
  ['h'],
  ['delete'],
  ['mod', 'z'],
  ['mod', 'shift', 'z'],
  ['mod', 'c'],
  ['mod', 'v'],
  ['mod', 'd'],
  ['mod', 'a'],
  ['arrows'],
  ['shift', 'arrows'],
  ['shift', 'click'],
  ['alt'],
  ['space'],
  ['mod', 'wheel'],
  ['mod', 'k'],
  ['mod', 'shift', 'f'],
  ['enter'],
  ['shift', 'enter'],
  ['esc'],
  ['mod', 's'],
  ['?'],
  ['@'],
  ['/'],
  ['up'],
  ['down'],
  ['tab'],
]

/** 可被外部改写的内存版 Storage */
function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial))
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value)
    },
  }
}

describe('快捷键平台判定', () => {
  it('userAgentData.platform 可识别时直接采用', () => {
    expect(resolveKeyboardPlatform({ userAgentDataPlatform: 'macOS' })).toBe('mac')
    expect(resolveKeyboardPlatform({ userAgentDataPlatform: 'Windows' })).toBe('windows')
    expect(resolveKeyboardPlatform({ userAgentDataPlatform: 'Linux' })).toBe('linux')
    // 移动端与 Chrome OS 接的是 Ctrl 键位键盘;iOS 与 iPadOS 外接键盘使用 ⌘
    expect(resolveKeyboardPlatform({ userAgentDataPlatform: 'Android' })).toBe('linux')
    expect(resolveKeyboardPlatform({ userAgentDataPlatform: 'Chrome OS' })).toBe('linux')
    expect(resolveKeyboardPlatform({ userAgentDataPlatform: 'iOS' })).toBe('mac')
  })

  it('没有 userAgentData 时读取 navigator.platform(Firefox / Safari)', () => {
    expect(resolveKeyboardPlatform({ platform: 'MacIntel' })).toBe('mac')
    expect(resolveKeyboardPlatform({ platform: 'MacARM' })).toBe('mac')
    expect(resolveKeyboardPlatform({ platform: 'Win32' })).toBe('windows')
    expect(resolveKeyboardPlatform({ platform: 'Linux x86_64' })).toBe('linux')
    expect(resolveKeyboardPlatform({ platform: 'Linux aarch64' })).toBe('linux')
    expect(resolveKeyboardPlatform({ platform: 'iPhone' })).toBe('mac')
  })

  it('前两个信号都没有时从 UA 字符串判定', () => {
    expect(resolveKeyboardPlatform({ userAgent: MAC_UA })).toBe('mac')
    expect(resolveKeyboardPlatform({ userAgent: WINDOWS_UA })).toBe('windows')
    expect(resolveKeyboardPlatform({ userAgent: LINUX_UA })).toBe('linux')
    // iPadOS 桌面级浏览的 UA 与 Mac 一致
    expect(
      resolveKeyboardPlatform({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' }),
    ).toBe('mac')
    expect(resolveKeyboardPlatform({ userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8)' })).toBe(
      'linux',
    )
  })

  it('信号冲突时按 userAgentData → platform → userAgent 的优先级取值', () => {
    // 只改了 UA 字符串(扩展伪装)时,物理键盘仍按真实平台显示
    expect(
      resolveKeyboardPlatform({
        userAgentDataPlatform: 'Windows',
        platform: 'Win32',
        userAgent: MAC_UA,
      }),
    ).toBe('windows')
    expect(resolveKeyboardPlatform({ platform: 'Win32', userAgent: MAC_UA })).toBe('windows')
    expect(resolveKeyboardPlatform({ platform: 'MacIntel', userAgent: WINDOWS_UA })).toBe('mac')
  })

  it('某个信号识别不出时顺延到下一个;全部识别不出按非 macOS 处理', () => {
    expect(
      resolveKeyboardPlatform({ userAgentDataPlatform: 'unknown', platform: 'MacIntel' }),
    ).toBe('mac')
    expect(
      resolveKeyboardPlatform({ userAgentDataPlatform: '', platform: '', userAgent: LINUX_UA }),
    ).toBe('linux')
    expect(resolveKeyboardPlatform({})).toBe('windows')
    expect(
      resolveKeyboardPlatform({ userAgentDataPlatform: 'unknown', platform: '', userAgent: '' }),
    ).toBe('windows')
  })

  it('detectKeyboardPlatform 从 Navigator 形状的对象读取信号', () => {
    expect(
      detectKeyboardPlatform({
        platform: 'Win32',
        userAgent: WINDOWS_UA,
        userAgentData: { platform: 'Windows' },
      }),
    ).toBe('windows')
    expect(detectKeyboardPlatform({ platform: 'MacIntel', userAgent: MAC_UA })).toBe('mac')
    expect(detectKeyboardPlatform({})).toBe('windows')
    expect(
      readPlatformSignals({
        platform: 'Win32',
        userAgent: WINDOWS_UA,
        userAgentData: { platform: 'Windows' },
      }),
    ).toEqual({ userAgentDataPlatform: 'Windows', platform: 'Win32', userAgent: WINDOWS_UA })
    // 缺省参数读取真实的 navigator:在当前环境里一定能归到三类之一
    expect(['mac', 'windows', 'linux']).toContain(detectKeyboardPlatform())
  })

  it('各平台的显示名', () => {
    expect(keyboardPlatformName('mac')).toBe('macOS')
    expect(keyboardPlatformName('windows')).toBe('Windows')
    expect(keyboardPlatformName('linux')).toBe('Linux')
  })
})

describe('快捷键格式化', () => {
  it('Windows 与 Linux 显示 Ctrl / Shift / Alt,用「+」连接', () => {
    expect(formatShortcut(['mod', 'k'], 'windows')).toBe('Ctrl+K')
    expect(formatShortcut(['mod', 'shift', 'z'], 'windows')).toBe('Ctrl+Shift+Z')
    expect(formatShortcut(['shift', 'click'], 'windows')).toBe('Shift+点击')
    expect(formatShortcut(['alt'], 'windows')).toBe('Alt')
    expect(formatShortcut(['mod', 'k'], 'linux')).toBe('Ctrl+K')
    expect(formatShortcut(['mod', 'shift', 'z'], 'linux')).toBe('Ctrl+Shift+Z')
  })

  it('macOS 显示 ⌘ / ⇧ / ⌥ / ⌃,按 Control、Option、Shift、Command 排序后连写', () => {
    expect(formatShortcut(['mod', 'k'], 'mac')).toBe('⌘K')
    expect(formatShortcut(['mod', 'shift', 'z'], 'mac')).toBe('⇧⌘Z')
    expect(formatShortcut(['mod', 'alt', 'shift', 'k'], 'mac')).toBe('⌥⇧⌘K')
    expect(formatShortcut(['ctrl', 'mod', 'shift', 'k'], 'mac')).toBe('⌃⇧⌘K')
    expect(formatShortcut(['ctrl', 'alt', 'mod', 'shift', 'k'], 'mac')).toBe('⌃⌥⇧⌘K')
    expect(formatShortcut(['mod', 'shift', 'f'], 'mac')).toBe('⇧⌘F')
    expect(formatShortcut(['mod', 's'], 'mac')).toBe('⌘S')
    expect(formatShortcut(['shift', 'click'], 'mac')).toBe('⇧点击')
    expect(formatShortcut(['mod', 'wheel'], 'mac')).toBe('⌘滚轮')
  })

  it('与平台无关的按键与手势有统一叫法', () => {
    for (const platform of ['mac', 'windows', 'linux'] as const) {
      expect(formatShortcut(['v'], platform)).toBe('V')
      expect(formatShortcut(['h'], platform)).toBe('H')
      expect(formatShortcut(['delete'], platform)).toBe('Delete')
      expect(formatShortcut(['enter'], platform)).toBe('Enter')
      expect(formatShortcut(['shift', 'enter'], platform === 'mac' ? 'mac' : platform)).toBe(
        platform === 'mac' ? '⇧Enter' : 'Shift+Enter',
      )
      expect(formatShortcut(['esc'], platform)).toBe('Esc')
      expect(formatShortcut(['space'], platform)).toBe('Space')
      expect(formatShortcut(['arrows'], platform)).toBe('方向键')
      expect(formatShortcut(['up'], platform)).toBe('↑')
      expect(formatShortcut(['down'], platform)).toBe('↓')
      expect(formatShortcut(['?'], platform)).toBe('?')
      expect(formatShortcut(['@'], platform)).toBe('@')
      expect(formatShortcut(['/'], platform)).toBe('/')
    }
  })

  it('修饰键顺序与书写顺序无关,同一个显示名只出现一次', () => {
    expect(formatShortcut(['shift', 'mod', 'z'], 'windows')).toBe('Ctrl+Shift+Z')
    expect(formatShortcut(['mod', 'ctrl', 'k'], 'windows')).toBe('Ctrl+K')
    expect(formatShortcut(['mod', 'ctrl', 'k'], 'mac')).toBe('⌃⌘K')
    expect(formatShortcut(['mod', 'mod', 'k'], 'windows')).toBe('Ctrl+K')
    expect(formatShortcut([], 'windows')).toBe('')
  })

  it('悬停提示统一为「文案 (快捷键)」', () => {
    expect(withShortcutHint('撤销', ['mod', 'z'], 'windows')).toBe('撤销 (Ctrl+Z)')
    expect(withShortcutHint('撤销', ['mod', 'z'], 'mac')).toBe('撤销 (⌘Z)')
    expect(withShortcutHint('重做', ['mod', 'shift', 'z'], 'mac')).toBe('重做 (⇧⌘Z)')
  })

  it('Windows 与 Linux 下全部快捷键都不出现 ⌘ / ⇧ / ⌥ / ⌃', () => {
    for (const tokens of ALL_SHORTCUTS) {
      for (const platform of ['windows', 'linux'] as const) {
        const label = formatShortcut(tokens, platform)
        expect(label, `${platform} ${tokens.join('+')}`).not.toMatch(/[⌘⇧⌥⌃]/)
      }
    }
  })
})

describe('快捷键首次提示的本地偏好', () => {
  it('未设置时按「还没看过」处理,写入后读到已看过', () => {
    const storage = memoryStorage()
    expect(loadShortcutsHintSeen(storage)).toBe(false)
    expect(saveShortcutsHintSeen(storage)).toBe(true)
    expect(storage.getItem(SHORTCUTS_HINT_SEEN_KEY)).toBe('true')
    expect(loadShortcutsHintSeen(storage)).toBe(true)
  })

  it('键名沿用 ac:: 前缀,值损坏时回落到「还没看过」', () => {
    expect(SHORTCUTS_HINT_SEEN_KEY.startsWith('ac::')).toBe(true)
    expect(loadShortcutsHintSeen(memoryStorage({ [SHORTCUTS_HINT_SEEN_KEY]: 'yes' }))).toBe(false)
    expect(loadShortcutsHintSeen(memoryStorage({ [SHORTCUTS_HINT_SEEN_KEY]: 'false' }))).toBe(false)
  })

  it('存储不可用时不抛异常:读为「还没看过」,写返回失败', () => {
    const broken = {
      getItem: () => {
        throw new Error('SecurityError')
      },
      setItem: () => {
        throw new Error('QuotaExceededError')
      },
    }
    expect(loadShortcutsHintSeen(broken)).toBe(false)
    expect(saveShortcutsHintSeen(broken)).toBe(false)
    expect(loadShortcutsHintSeen(undefined)).toBe(false)
    expect(saveShortcutsHintSeen(undefined)).toBe(false)
  })
})
