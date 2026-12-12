import { describe, expect, it } from 'vitest'

import {
  CANVAS_SESSIONS_STORAGE_KEY,
  createCanvasSession,
  pruneEmptyCanvasSessions,
  saveCanvasSessions,
  type CanvasSessionState,
} from '../canvasSessions'

/** 可控的浏览器 Storage 替身: setItem / removeItem 按需抛出指定异常, 其余行为与正常存储一致 */
class ControllableStorage implements Storage {
  private readonly map = new Map<string, string>()
  setItemError: (() => unknown) | null = null
  removeItemError: (() => unknown) | null = null
  writes = 0

  get length(): number {
    return this.map.size
  }

  clear(): void {
    this.map.clear()
  }

  getItem(key: string): string | null {
    return this.map.get(key) ?? null
  }

  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null
  }

  removeItem(key: string): void {
    if (this.removeItemError !== null) throw this.removeItemError()
    this.map.delete(key)
  }

  setItem(key: string, value: string): void {
    if (this.setItemError !== null) throw this.setItemError()
    this.writes += 1
    this.map.set(key, value)
  }
}

const quotaError = () => new DOMException('QuotaExceededError', 'QuotaExceededError')
const securityError = () => new DOMException('Access is denied for this document.', 'SecurityError')

function twoCanvasState(): CanvasSessionState {
  const first = createCanvasSession('第一张')
  const second = createCanvasSession('第二张')
  return { sessions: [first, second], activeId: second.id }
}

describe('会话列表写入带回成败结果(issue #159)', () => {
  it('写入成功时返回成功, 会话列表落盘', () => {
    const storage = new ControllableStorage()
    const state = twoCanvasState()

    expect(saveCanvasSessions(state, storage)).toEqual({ ok: true })
    const stored = JSON.parse(
      storage.getItem(CANVAS_SESSIONS_STORAGE_KEY) ?? '',
    ) as CanvasSessionState
    expect(stored.sessions.map((session) => session.title)).toEqual(['第一张', '第二张'])
    expect(stored.activeId).toBe(state.activeId)
  })

  it('setItem 抛出 QuotaExceededError: 返回失败且不抛异常, 内存里的会话状态原样保留', () => {
    const storage = new ControllableStorage()
    const state = twoCanvasState()
    const before = JSON.stringify(state)
    storage.setItemError = quotaError

    let result: ReturnType<typeof saveCanvasSessions> | undefined
    expect(() => {
      result = saveCanvasSessions(state, storage)
    }).not.toThrow()

    expect(result).toEqual({ ok: false, kind: 'failed', reason: '浏览器本地存储空间已满' })
    expect(JSON.stringify(state)).toBe(before)
    expect(storage.getItem(CANVAS_SESSIONS_STORAGE_KEY)).toBeNull()
  })

  it('访问被浏览器拒绝: 按本地存储整体不可用上报', () => {
    const storage = new ControllableStorage()
    storage.setItemError = securityError

    expect(saveCanvasSessions(twoCanvasState(), storage)).toEqual({
      ok: false,
      kind: 'unavailable',
      reason: '浏览器禁用了本地存储',
    })
  })

  it('没有可用的 Storage: 按不可用上报, 不抛异常', () => {
    expect(saveCanvasSessions(twoCanvasState(), null)).toEqual({
      ok: false,
      kind: 'unavailable',
      reason: '浏览器禁用了本地存储',
    })
  })

  it('内容已经原样在存储里时不重复写; 内容变了照常写入', () => {
    const storage = new ControllableStorage()
    const state = twoCanvasState()

    saveCanvasSessions(state, storage)
    expect(storage.writes).toBe(1)

    // 打开页面时会把读出来的同一份内容再写一遍: 那不是新的改动
    expect(saveCanvasSessions(state, storage)).toEqual({ ok: true })
    expect(storage.writes).toBe(1)

    const renamed: CanvasSessionState = {
      ...state,
      sessions: state.sessions.map((session) => ({ ...session, title: `新${session.title}` })),
    }
    expect(saveCanvasSessions(renamed, storage)).toEqual({ ok: true })
    expect(storage.writes).toBe(2)
  })
})

/**
 * 画布列表管理的纯函数部分(issue #154):
 * 1) 新建画布自动命名去重(含「删 1 新 1」与任意删除 / 新建组合);
 * 2) 「最近画布」列表按更新时间由新到旧排序;
 * 3) 复制会话后的数据一致性(文档、元素、对话记录与归因事务流);
 * 4) 重命名同时写入会话标题与文档里的 `title`;
 * 5) 相对更新时间的说法。
 */

import { agentSessionStorageKey } from '../../agent/session/storage'
import {
  copyCanvasAgentSession,
  duplicateCanvasSession,
  formatCanvasUpdatedClock,
  formatCanvasUpdatedTime,
  nextCopyTitle,
  nextUntitledCanvasTitle,
  renameCanvasSession,
  sortCanvasSessionsByRecency,
  withDocumentTitle,
  type CanvasSession,
} from '../canvasSessions'
import { createEmptyCanvasDocument, type CanvasElement } from '../../shared/element'
import type { AttributedTransaction } from '../../shared/transaction'

const MINUTE = 60_000
const HOUR = 3_600_000

function makeTextElement(id: string, text: string): CanvasElement {
  return {
    id,
    type: 'text',
    position: { x: 80, y: 80 },
    size: { width: 160, height: 48 },
    text,
    style: {},
  }
}

/** 带若干文本元素、更新时间确定的画布会话 */
function makeSession(
  id: string,
  title: string,
  elementCount: number,
  updatedAt: number,
): CanvasSession {
  const elements: Record<string, CanvasElement> = {}
  for (let index = 0; index < elementCount; index += 1) {
    const elementId = `el-${id}-${index + 1}`
    elements[elementId] = makeTextElement(elementId, `节点 ${index + 1}`)
  }
  return {
    ...createCanvasSession(title, { ...createEmptyCanvasDocument({ title }), elements }),
    id,
    updatedAt,
  }
}

/** 只用得到读写两个方法的内存存储 */
function makeMemoryStorage(initial: Record<string, string> = {}) {
  const data = new Map<string, string>(Object.entries(initial))
  const storage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value)
    },
  }
  return { storage, data }
}

describe('nextUntitledCanvasTitle(新建画布自动命名)', () => {
  it('第一张画布叫「未命名画布」,之后依次是「未命名画布 2」「未命名画布 3」', () => {
    expect(nextUntitledCanvasTitle([])).toBe('未命名画布')
    const first = makeSession('a', '未命名画布', 0, 1)
    expect(nextUntitledCanvasTitle([first])).toBe('未命名画布 2')
    const second = makeSession('b', '未命名画布 2', 0, 2)
    expect(nextUntitledCanvasTitle([first, second])).toBe('未命名画布 3')
  })

  it('删 1 新 1:有「未命名画布」「未命名画布 2」时删掉前一个,再新建不会与剩下的重名', () => {
    const first = makeSession('a', '未命名画布', 0, 1)
    const second = makeSession('b', '未命名画布 2', 0, 2)
    const remaining = [first, second].filter((session) => session.id !== first.id)

    const created = nextUntitledCanvasTitle(remaining)

    expect(created).toBe('未命名画布')
    const titles = [...remaining.map((session) => session.title), created]
    expect(new Set(titles).size).toBe(titles.length)
  })

  it('用户改过的名称同样算占用:跳过被占用的编号取下一个空位', () => {
    const sessions = [
      makeSession('a', '原型草图', 1, 3),
      makeSession('b', '未命名画布', 0, 2),
      makeSession('c', '未命名画布 3', 0, 1),
    ]
    expect(nextUntitledCanvasTitle(sessions)).toBe('未命名画布 2')
  })

  it('任意删除 / 新建组合后,列表里始终不存在同名画布', () => {
    // 固定种子的伪随机数:每次跑出同一串操作,失败可以原样复现
    let seed = 20_261_205
    const random = () => {
      seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
      return seed / 2_147_483_648
    }
    let sessions: CanvasSession[] = [makeSession('s0', '未命名画布', 0, 1)]
    let creations = 0

    for (let step = 1; step <= 300; step += 1) {
      if (sessions.length > 1 && random() < 0.45) {
        const victim = sessions[Math.floor(random() * sessions.length)]!
        sessions = sessions.filter((session) => session.id !== victim.id)
      } else {
        sessions = [
          ...sessions,
          makeSession(`s${step}`, nextUntitledCanvasTitle(sessions), 0, step),
        ]
        creations += 1
      }
      const titles = sessions.map((session) => session.title)
      expect(new Set(titles).size, `第 ${step} 步后出现同名画布:${titles.join('、')}`).toBe(
        titles.length,
      )
    }

    // 组合里既有删除也有新建,不是只走了一条分支
    expect(creations).toBeGreaterThan(100)
    expect(sessions.length).toBeGreaterThan(1)
  })
})

describe('nextCopyTitle(副本命名)', () => {
  it('副本命名为「原名 副本」', () => {
    expect(nextCopyTitle('发布计划', [makeSession('a', '发布计划', 2, 1)])).toBe('发布计划 副本')
  })

  it('已经有同名画布时依次为「原名 副本 2」「原名 副本 3」', () => {
    const source = makeSession('a', '发布计划', 2, 1)
    const firstCopy = makeSession('b', '发布计划 副本', 2, 2)
    expect(nextCopyTitle(source.title, [source, firstCopy])).toBe('发布计划 副本 2')
    const secondCopy = makeSession('c', '发布计划 副本 2', 2, 3)
    expect(nextCopyTitle(source.title, [source, firstCopy, secondCopy])).toBe('发布计划 副本 3')
  })
})

describe('sortCanvasSessionsByRecency(列表排序)', () => {
  it('最近更新的排在最前', () => {
    const oldest = makeSession('a', '最早', 0, 1)
    const newest = makeSession('b', '最新', 0, 3)
    const middle = makeSession('c', '居中', 0, 2)
    expect(sortCanvasSessionsByRecency([oldest, middle, newest])).toEqual([newest, middle, oldest])
  })

  it('更新时间相同的保持原有先后', () => {
    const first = makeSession('a', '甲', 0, 100)
    const second = makeSession('b', '乙', 0, 100)
    const third = makeSession('c', '丙', 0, 100)
    expect(sortCanvasSessionsByRecency([first, second, third])).toEqual([first, second, third])
  })

  it('只读派生:不改动传入的数组,元素仍是原来的对象', () => {
    const oldest = makeSession('a', '最早', 0, 1)
    const newest = makeSession('b', '最新', 0, 2)
    const input = [oldest, newest]
    const sorted = sortCanvasSessionsByRecency(input)
    expect(input).toEqual([oldest, newest])
    expect(sorted[0]).toBe(newest)
    expect(sorted[1]).toBe(oldest)
  })
})

describe('renameCanvasSession(重命名写入文档 title)', () => {
  it('重命名同时写入会话标题与文档里的 title', () => {
    const target = makeSession('a', '未命名画布', 2, 1)
    const result = renameCanvasSession([target], target.id, '发布计划', 50)
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const renamed = result.sessions[0]!
    expect(renamed.title).toBe('发布计划')
    expect(renamed.document.title).toBe('发布计划')
    // 元素原样保留,只是标题变了
    expect(renamed.document.elements).toEqual(target.document.elements)
    // 重命名算一次更新:刷新更新时间,列表里排到最前
    expect(renamed.updatedAt).toBe(50)
    expect(sortCanvasSessionsByRecency(result.sessions)[0]).toBe(renamed)
  })

  it('名称两端多余空白去掉后再生效;与原名相同或只有空白差异时不产生新列表', () => {
    const target = makeSession('a', '发布计划', 1, 1)
    const padded = renameCanvasSession([target], target.id, '  路线图  ', 2)
    expect(padded.ok && padded.sessions[0]!.title).toBe('路线图')
    const unchanged = renameCanvasSession([target], target.id, ' 发布计划 ', 2)
    expect(unchanged.ok && unchanged.sessions).toEqual([target])
    expect(unchanged.ok && unchanged.sessions[0]).toBe(target)
  })

  it('名称为空被拒绝,并给出可以直接展示的原因', () => {
    const target = makeSession('a', '发布计划', 1, 1)
    const result = renameCanvasSession([target], target.id, '   ', 2)
    expect(result).toEqual({ ok: false, message: '画布名称不能为空，请输入一个名称' })
  })

  it('与另一张画布重名被拒绝:列表保持原样,提示里点名重复的名称', () => {
    const release = makeSession('a', '发布计划', 1, 1)
    const draft = makeSession('b', '草稿', 1, 2)
    const result = renameCanvasSession([release, draft], draft.id, '发布计划', 3)
    expect(result).toEqual({
      ok: false,
      message: '已有名为「发布计划」的画布，请换一个名称',
    })
    expect(release.title).toBe('发布计划')
    expect(draft.title).toBe('草稿')
  })

  it('重命名只动目标画布:其它画布仍是原来的对象', () => {
    const release = makeSession('a', '发布计划', 3, 1)
    const draft = makeSession('b', '草稿', 2, 2)
    const result = renameCanvasSession([release, draft], draft.id, '路线图', 3)
    expect(result.ok && result.sessions[0]).toBe(release)
    expect(result.ok && result.sessions[1]).not.toBe(draft)
  })

  it('会话列表在重命名之后发生变化时,按最新的列表再算一遍也不会写错', () => {
    const target = makeSession('a', '发布计划', 1, 1)
    const snapshot = renameCanvasSession([target], target.id, '路线图', 2)
    if (!snapshot.ok) throw new Error('重命名应当成功')
    // 之后又新建了一张叫「路线图」的画布:基于新列表重算应当被拒绝
    const other = makeSession('b', '路线图', 0, 3)
    expect(renameCanvasSession([...snapshot.sessions, other], target.id, '路线图', 4).ok).toBe(
      false,
    )
  })
})

describe('withDocumentTitle', () => {
  it('标题已经一致时原样返回同一个文档对象', () => {
    const document = createEmptyCanvasDocument({ title: '发布计划' })
    expect(withDocumentTitle(document, '发布计划')).toBe(document)
  })

  it('标题不同时返回换了标题的新文档,元素与原文档相同', () => {
    const target = makeSession('a', '发布计划', 2, 1).document
    const next = withDocumentTitle(target, '路线图')
    expect(next).not.toBe(target)
    expect(next.title).toBe('路线图')
    expect(next.elements).toBe(target.elements)
    expect(target.title).toBe('发布计划')
  })
})

describe('duplicateCanvasSession(复制会话后的数据一致性)', () => {
  it('副本叫「原名 副本」、标识是新的,文档里的元素与原画布逐一相等', () => {
    const source = makeSession('source', '发布计划', 3, 1)
    const copy = duplicateCanvasSession(source, [source])
    expect(copy.id).not.toBe(source.id)
    expect(copy.title).toBe('发布计划 副本')
    expect(copy.document.title).toBe('发布计划 副本')
    expect(Object.keys(copy.document.elements)).toEqual(Object.keys(source.document.elements))
    expect(copy.document.elements).toEqual(source.document.elements)
    // 副本刚产生,更新时间不早于原画布
    expect(copy.updatedAt).toBeGreaterThanOrEqual(source.updatedAt)
  })

  it('副本与原画布不共享任何对象:之后改动原画布的元素,副本不受影响', () => {
    const source = makeSession('source', '发布计划', 2, 1)
    const copy = duplicateCanvasSession(source, [source])
    const sourceElement = source.document.elements['el-source-1'] as { text?: string }
    sourceElement.text = '原画布上后来的改动'
    expect(copy.document.elements['el-source-1']).toEqual(makeTextElement('el-source-1', '节点 1'))
    expect(copy.document.elements).not.toBe(source.document.elements)
    expect(copy.document.elements['el-source-1']).not.toBe(
      source.document.elements['el-source-1'] as CanvasElement | undefined,
    )
  })

  it('归因事务流一并深拷贝,元素标识原样保留', () => {
    const transaction = {
      id: 'tx-1',
      origin: 'user',
      actorId: 'local-user',
      episode: 'ep-1',
      hlc: { physical: 1, counter: 1 },
      operations: [{ kind: 'create', element: makeTextElement('el-source-1', '节点 1') }],
    } as unknown as AttributedTransaction
    const source: CanvasSession = {
      ...makeSession('source', '发布计划', 1, 1),
      transactions: [transaction],
    }
    const copy = duplicateCanvasSession(source, [source])
    expect(copy.transactions).toEqual([transaction])
    expect(copy.transactions![0]).not.toBe(transaction)
    expect(Object.keys(copy.document.elements)).toEqual(['el-source-1'])
  })

  it('连续复制:第二份副本叫「原名 副本 2」,内容同样完整', () => {
    const source = makeSession('source', '发布计划', 2, 1)
    const firstCopy = duplicateCanvasSession(source, [source])
    const secondCopy = duplicateCanvasSession(source, [source, firstCopy])
    expect(secondCopy.title).toBe('发布计划 副本 2')
    expect(secondCopy.document.elements).toEqual(source.document.elements)
    expect(new Set([source.id, firstCopy.id, secondCopy.id]).size).toBe(3)
  })
})

describe('copyCanvasAgentSession(对话记录一并复制)', () => {
  it('把源画布已落盘的对话记录原样写到副本名下', () => {
    const raw = JSON.stringify([{ id: 'e1', kind: 'user', text: '生成示例流程图' }])
    const { storage, data } = makeMemoryStorage({
      [agentSessionStorageKey('source')]: raw,
    })

    expect(copyCanvasAgentSession('source', 'copy', storage)).toBe(true)

    expect(data.get(agentSessionStorageKey('copy'))).toBe(raw)
    // 原画布自己的记录原封不动
    expect(data.get(agentSessionStorageKey('source'))).toBe(raw)
  })

  it('源画布没有对话记录时不写入', () => {
    const { storage, data } = makeMemoryStorage()
    expect(copyCanvasAgentSession('source', 'copy', storage)).toBe(false)
    expect(data.size).toBe(0)
  })

  it('存储读写抛出异常时返回 false,不向上抛', () => {
    const broken = {
      getItem: () => {
        throw new Error('QuotaExceededError')
      },
      setItem: () => {
        throw new Error('QuotaExceededError')
      },
    }
    expect(copyCanvasAgentSession('source', 'copy', broken)).toBe(false)
  })
})

describe('formatCanvasUpdatedTime(相对更新时间)', () => {
  it('不到一分钟是「刚刚」', () => {
    expect(formatCanvasUpdatedTime(1_000_000, 1_000_000)).toBe('刚刚')
    expect(formatCanvasUpdatedTime(1_000_000, 1_000_000 + MINUTE - 1_000)).toBe('刚刚')
  })

  it('一分钟以上按分钟:「3 分钟前」', () => {
    const now = new Date(2026, 11, 6, 10, 0, 0).getTime()
    expect(formatCanvasUpdatedTime(now - 3 * MINUTE - 2_000, now)).toBe('3 分钟前')
    expect(formatCanvasUpdatedTime(now - 59 * MINUTE, now)).toBe('59 分钟前')
  })

  it('满一小时且仍在同一个日历日内按小时:「2 小时前」', () => {
    const now = new Date(2026, 11, 6, 14, 0, 0).getTime()
    expect(formatCanvasUpdatedTime(now - 2 * HOUR - 5 * MINUTE, now)).toBe('2 小时前')
  })

  it('前一个日历日是「昨天」,哪怕相隔还不到一小时', () => {
    const now = new Date(2026, 11, 6, 0, 10, 0).getTime()
    const yesterday = new Date(2026, 11, 5, 23, 40, 0).getTime()
    expect(formatCanvasUpdatedTime(yesterday, now)).toBe('昨天')
  })

  it('两天到六天按天:「3 天前」', () => {
    const now = new Date(2026, 11, 6, 10, 0, 0).getTime()
    expect(formatCanvasUpdatedTime(new Date(2026, 11, 5, 9, 0, 0).getTime(), now)).toBe('昨天')
    expect(formatCanvasUpdatedTime(new Date(2026, 11, 4, 23, 0, 0).getTime(), now)).toBe('2 天前')
    expect(formatCanvasUpdatedTime(new Date(2026, 11, 3, 10, 0, 0).getTime(), now)).toBe('3 天前')
    expect(formatCanvasUpdatedTime(new Date(2026, 11, 1, 10, 0, 0).getTime(), now)).toBe('5 天前')
  })

  it('超过一周直接写日期,跨年时带上年份', () => {
    const now = new Date(2026, 11, 6, 10, 0, 0).getTime()
    expect(formatCanvasUpdatedTime(new Date(2026, 10, 29, 10, 0, 0).getTime(), now)).toBe(
      '11月29日',
    )
    expect(formatCanvasUpdatedTime(new Date(2025, 11, 28, 10, 0, 0).getTime(), now)).toBe(
      '2025年12月28日',
    )
  })

  it('时间戳无效或晚于当前时间时按「刚刚」处理', () => {
    expect(formatCanvasUpdatedTime(Number.NaN, 1_000_000)).toBe('刚刚')
    expect(formatCanvasUpdatedTime(1_000_000, 999_000)).toBe('刚刚')
  })
})

describe('formatCanvasUpdatedClock(悬停时展示的完整时间)', () => {
  it('写成 2026/12/5 14:03,月日时不补零、分钟补零', () => {
    expect(formatCanvasUpdatedClock(new Date(2026, 11, 5, 14, 3, 9).getTime())).toBe(
      '2026/12/5 14:03',
    )
    expect(formatCanvasUpdatedClock(new Date(2026, 0, 1, 9, 0, 0).getTime())).toBe('2026/1/1 09:00')
  })
})

it('清理空草稿时保留只读对话、排队指令和当前画布', () => {
  const storage = new ControllableStorage()
  const sessions = ['chat', 'queued', 'blank', 'active'].map((id) => ({
    ...createCanvasSession('未命名画布'),
    id,
  }))
  storage.setItem('ac::agent::session::v1::chat', '[{}]')
  storage.setItem('ac::canvas::prompts::v1::queued', '[{}]')
  const result = pruneEmptyCanvasSessions({ sessions, activeId: 'active' }, 'active', storage)
  expect(result.sessions.map((s) => s.id)).toEqual(['chat', 'queued', 'active'])
})
