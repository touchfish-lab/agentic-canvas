/**
 * 快捷键的平台判定与文案格式化(issue #157)。
 *
 * 同一组按键在 macOS 上显示 ⌘ / ⇧ / ⌥,在 Windows 与 Linux 上显示 Ctrl / Shift / Alt。
 * 界面上所有写快捷键的地方(侧栏搜索按钮、顶栏悬停提示、命令面板、快捷键帮助面板、输入框提示)
 * 一律经这里取文案,不再手写,保证四处口径一致并随平台变化。
 *
 * 平台判定按可靠程度依次取信号,前一个识别得出就不再看后面的:
 * 1. `navigator.userAgentData.platform`(Chromium 系,值形如 "macOS" / "Windows" / "Linux");
 * 2. `navigator.platform`(Firefox / Safari,值形如 "MacIntel" / "Win32" / "Linux x86_64");
 * 3. `navigator.userAgent` 里的平台标识。
 * 三者都识别不出时按非 macOS 处理:只有 macOS 使用 ⌘ 键位,其余平台的写法相同。
 */

export type KeyboardPlatform = 'mac' | 'windows' | 'linux'

/** 平台判定用到的浏览器信号;缺省或识别不出时顺延到下一个信号 */
export interface PlatformSignals {
  /** `navigator.userAgentData?.platform` */
  readonly userAgentDataPlatform?: string | undefined
  /** `navigator.platform` */
  readonly platform?: string | undefined
  /** `navigator.userAgent` */
  readonly userAgent?: string | undefined
}

/** 判定所需的最小 Navigator 视图;`userAgentData` 尚未进入 TS 的 DOM 类型库,按结构读取 */
export interface NavigatorLike {
  readonly platform?: string | undefined
  readonly userAgent?: string | undefined
  readonly userAgentData?: { readonly platform?: string | undefined } | undefined
}

/** 各平台在界面上显示的系统名 */
const PLATFORM_NAMES: Readonly<Record<KeyboardPlatform, string>> = {
  mac: 'macOS',
  windows: 'Windows',
  linux: 'Linux',
}

/** 修饰键记号:mod 表示「主修饰键」,即 macOS 的 ⌘ 与其余平台的 Ctrl */
export type ShortcutModifier = 'mod' | 'shift' | 'alt' | 'ctrl'

/** 修饰键在各平台上的显示符号,数组顺序即显示顺序 */
const MODIFIER_SYMBOLS: Readonly<Record<'mac' | 'pc', Readonly<Record<ShortcutModifier, string>>>> =
  {
    // macOS 约定顺序:Control、Option、Shift、Command,符号之间不加分隔符
    mac: { ctrl: '⌃', alt: '⌥', shift: '⇧', mod: '⌘' },
    // Windows 与 Linux 约定顺序:Ctrl、Alt、Shift,之间用「+」连接
    pc: { mod: 'Ctrl', alt: 'Alt', shift: 'Shift', ctrl: 'Ctrl' },
  }

const MODIFIER_ORDER: Readonly<Record<'mac' | 'pc', readonly ShortcutModifier[]>> = {
  mac: ['ctrl', 'alt', 'shift', 'mod'],
  pc: ['mod', 'alt', 'shift', 'ctrl'],
}

/**
 * 非字母按键与鼠标手势的显示名。
 * 方向键、滚轮、点击这类不是单个字符的「键」统一在这里给中文叫法,界面不各写各的。
 */
export const SHORTCUT_KEY_LABELS: Readonly<Record<string, string>> = {
  enter: 'Enter',
  esc: 'Esc',
  escape: 'Esc',
  tab: 'Tab',
  delete: 'Delete',
  backspace: 'Backspace',
  space: 'Space',
  arrows: '方向键',
  up: '↑',
  down: '↓',
  left: '←',
  right: '→',
  click: '点击',
  drag: '拖拽',
  wheel: '滚轮',
}

function isModifier(token: string): token is ShortcutModifier {
  return token === 'mod' || token === 'shift' || token === 'alt' || token === 'ctrl'
}

/** 把 UA-CH 的平台名归到三类;识别不出返回 null,交给下一个信号 */
function classifyUserAgentDataPlatform(value: string): KeyboardPlatform | null {
  const normalized = value.trim().toLowerCase()
  if (normalized === '') return null
  if (/^mac|^ios/.test(normalized)) return 'mac'
  if (/^win/.test(normalized)) return 'windows'
  // Android 与 Chrome OS 的键盘使用 Ctrl 键位,与 Linux 同类
  if (/^linux|^android|^chrome ?os|^cros/.test(normalized)) return 'linux'
  return null
}

/** 把 `navigator.platform` 归到三类;识别不出返回 null */
function classifyNavigatorPlatform(value: string): KeyboardPlatform | null {
  const normalized = value.trim().toLowerCase()
  if (normalized === '') return null
  if (/^mac|^iphone|^ipad|^ipod/.test(normalized)) return 'mac'
  if (/^win/.test(normalized)) return 'windows'
  if (/^linux|^x11|^cros|^freebsd|^openbsd|^netbsd|^sunos|^aix|^hp-?ux/.test(normalized)) {
    return 'linux'
  }
  return null
}

/**
 * 从 UA 字符串里归出三类;识别不出返回 null。
 * UA 里的平台名大小写不固定(Macintosh / Windows NT / Linux),一律不区分大小写匹配。
 */
function classifyUserAgent(value: string): KeyboardPlatform | null {
  if (/macintosh|mac os|darwin|iphone|ipad|ipod/i.test(value)) return 'mac'
  if (/windows|win32|win64/i.test(value)) return 'windows'
  if (/linux|x11|cros|android|ubuntu|fedora/i.test(value)) return 'linux'
  return null
}

/**
 * 由浏览器信号判定当前键盘平台。
 * 测试里直接传入固定信号;运行时用 `detectKeyboardPlatform()` 从 `navigator` 读取。
 */
export function resolveKeyboardPlatform(signals: PlatformSignals): KeyboardPlatform {
  const fromUserAgentData =
    signals.userAgentDataPlatform === undefined
      ? null
      : classifyUserAgentDataPlatform(signals.userAgentDataPlatform)
  if (fromUserAgentData !== null) return fromUserAgentData

  const fromPlatform =
    signals.platform === undefined ? null : classifyNavigatorPlatform(signals.platform)
  if (fromPlatform !== null) return fromPlatform

  const fromUserAgent =
    signals.userAgent === undefined ? null : classifyUserAgent(signals.userAgent)
  if (fromUserAgent !== null) return fromUserAgent

  // 没有任何可识别的信号:按非 macOS 处理
  return 'windows'
}

/** 读取当前浏览器的平台信号 */
export function readPlatformSignals(nav: NavigatorLike = navigator): PlatformSignals {
  return {
    userAgentDataPlatform: nav.userAgentData?.platform,
    platform: nav.platform,
    userAgent: nav.userAgent,
  }
}

/** 判定当前键盘平台;每次调用重新读取,测试里改动 `navigator` 后立即生效 */
export function detectKeyboardPlatform(nav: NavigatorLike = navigator): KeyboardPlatform {
  return resolveKeyboardPlatform(readPlatformSignals(nav))
}

/** 平台在界面上的显示名,例如快捷键帮助面板顶部的「键位按 Windows 显示」 */
export function keyboardPlatformName(platform: KeyboardPlatform): string {
  return PLATFORM_NAMES[platform]
}

/**
 * 把一组按键记号格式化为界面文案。
 *
 * 记号依次是若干修饰键(`mod` / `shift` / `alt` / `ctrl`)加一个主键或手势:
 * - 主键是单个字符时原样大写,如 `'v'` → `V`、`'?'` → `?`;
 * - 其余按键与手势取 `SHORTCUT_KEY_LABELS` 里的显示名,如 `'enter'` → `Enter`、`'wheel'` → `滚轮`;
 * - 修饰键按平台约定排序:Windows 显示 `Ctrl+Shift+Z`,macOS 显示 `⇧⌘Z`。
 */
export function formatShortcut(
  tokens: readonly string[],
  platform: KeyboardPlatform = detectKeyboardPlatform(),
): string {
  const style = platform === 'mac' ? 'mac' : 'pc'
  const symbols = MODIFIER_SYMBOLS[style]
  const modifiers = tokens.filter(isModifier)
  const keys = tokens.filter((token) => !isModifier(token))

  const parts: string[] = []
  // 同一个显示名只出现一次(如非 macOS 平台上 mod 与 ctrl 都是 Ctrl)
  const shown = new Set<string>()
  const push = (label: string) => {
    if (shown.has(label)) return
    shown.add(label)
    parts.push(label)
  }

  for (const modifier of MODIFIER_ORDER[style]) {
    if (modifiers.includes(modifier)) push(symbols[modifier])
  }

  for (const key of keys) {
    push(key.length === 1 ? key.toUpperCase() : (SHORTCUT_KEY_LABELS[key.toLowerCase()] ?? key))
  }

  // macOS 的符号自带分隔效果,直接连写;其余平台用「+」连接
  return parts.join(style === 'mac' ? '' : '+')
}

/** 「文案 (快捷键)」形式的悬停提示,如 `撤销 (Ctrl+Z)` */
export function withShortcutHint(
  text: string,
  tokens: readonly string[],
  platform: KeyboardPlatform = detectKeyboardPlatform(),
): string {
  return `${text} (${formatShortcut(tokens, platform)})`
}
