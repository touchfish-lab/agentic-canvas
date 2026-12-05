/**
 * Agent 回复与工具结果原文去重的纯函数测试（issue #163）。
 * 覆盖：完全相同、不同但包含（Mock 周报 / 删除 / 连线等「原文 + 后缀」形态）、
 * 紧贴普通文字不算回显、过短原文不算包含、仅与本轮结果比对、流式输出中的未写完回显。
 */

import { describe, expect, it } from 'vitest'
import {
  MIN_ECHO_CODE_POINTS,
  collectToolResultTexts,
  replyDisplayTexts,
  stripToolResultEcho,
  toolResultText,
} from '../toolResultEcho'
import type { ChatEntry, ExecutionRecordEntry } from '../types'
import type { ToolExecutionResult } from '../../../shared/tool-protocol'

const REPORT = [
  '【协作者与 AI 变更归因】共 1 轮有效编辑(已排除 0 轮已撤销操作):',
  '各参与方贡献:',
  '- AI Agent: 参与 1 轮, 新建 6 / 修改 0 / 删除 0',
].join('\n')

function record(
  callId: string,
  result: ToolExecutionResult | undefined,
  overrides: Partial<ExecutionRecordEntry> = {},
): ExecutionRecordEntry {
  return {
    callId,
    toolName: 'create_elements',
    episode: 'ep-1',
    turnId: 'turn-1',
    inputSummary: '{}',
    status: result === undefined ? 'running' : result.ok ? 'success' : 'failure',
    ...(result === undefined ? {} : { result }),
    ...overrides,
  }
}

function success(
  summary: string | undefined,
  affectedIds: readonly string[] = [],
): ToolExecutionResult {
  return {
    ok: true,
    toolName: 'create_elements',
    callId: 'call',
    affectedIds,
    ...(summary === undefined ? {} : { summary }),
  }
}

const failure: ToolExecutionResult = {
  ok: false,
  toolName: 'create_elements',
  callId: 'call',
  code: 'invalid_params',
  message: '第 1 个元素文本为空',
}

function agentText(id: string, text: string, overrides: Partial<ChatEntry> = {}): ChatEntry {
  return { kind: 'agent-text', id, turnId: 'turn-1', text, done: true, ...overrides } as ChatEntry
}

describe('toolResultText：一条执行记录的完整结果原文', () => {
  it('成功结果取 summary（去掉首尾空白）', () => {
    expect(toolResultText(record('a', success('  已创建 6 个元素  ')))).toBe('已创建 6 个元素')
    expect(toolResultText(record('a', success(REPORT)))).toBe(REPORT)
  })

  it('没有 summary、执行中或失败时没有可折叠的结果原文', () => {
    expect(toolResultText(record('a', success(undefined, ['el-1'])))).toBeUndefined()
    expect(toolResultText(record('a', success('   ')))).toBeUndefined()
    expect(toolResultText(record('a', undefined))).toBeUndefined()
    expect(toolResultText(record('a', failure))).toBeUndefined()
  })
})

describe('collectToolResultTexts：按 turn 归集本轮可比对的结果原文', () => {
  it('同一 turn 的多条成功结果都归入，原文相同的只留一份', () => {
    const byTurn = collectToolResultTexts([
      record('a', success('已创建 6 个元素')),
      record('b', success('已删除 2 个元素')),
      record('c', success('已创建 6 个元素')),
    ])
    expect(byTurn.get('turn-1')).toEqual(['已创建 6 个元素', '已删除 2 个元素'])
  })

  it('失败、执行中与没有 turnId 的记录不参与比对', () => {
    const byTurn = collectToolResultTexts([
      record('a', failure),
      record('b', undefined),
      record('c', success('已创建 6 个元素'), { turnId: undefined }),
    ])
    expect(byTurn.size).toBe(0)
  })
})

describe('stripToolResultEcho：完全相同', () => {
  it('回复与工具结果原文完全相同 → 不显示（卡片里已有那一段）', () => {
    expect(stripToolResultEcho(REPORT, [REPORT])).toBe('')
    expect(stripToolResultEcho('已创建 6 个元素', ['已创建 6 个元素'])).toBe('')
  })

  it('首尾空白不影响「完全相同」的判定', () => {
    expect(stripToolResultEcho(`  ${REPORT}\n`, [REPORT])).toBe('')
  })

  it('原文很短时，「完全相同」同样视为重复', () => {
    expect(stripToolResultEcho('完成', ['完成'])).toBe('')
  })
})

describe('stripToolResultEcho：不同但包含', () => {
  it('Mock 周报形态「原文 + 换行 + 涉及存活元素」→ 回复只剩后半段', () => {
    const reply = `${REPORT}\n\n涉及存活元素：「需求梳理」、「方案设计」`
    expect(stripToolResultEcho(reply, [REPORT])).toBe('涉及存活元素：「需求梳理」、「方案设计」')
  })

  it('Mock 删除 / 连线形态「原文 + 句号 + 后缀」→ 回复只剩后缀，不留句首句号', () => {
    expect(stripToolResultEcho('已删除 3 个元素。移除元素：「待办」', ['已删除 3 个元素'])).toBe(
      '移除元素：「待办」',
    )
    expect(
      stripToolResultEcho('已创建 2 条连线。新增连线：「审批通过」', ['已创建 2 条连线']),
    ).toBe('新增连线：「审批通过」')
  })

  it('原文只多出一个句读结尾 → 整条回复都算重复', () => {
    expect(stripToolResultEcho('已创建 6 个元素。', ['已创建 6 个元素'])).toBe('')
  })

  it('原文出现在回复末尾 → 保留前文，并去掉引出原文的冒号 / 逗号', () => {
    expect(stripToolResultEcho('操作完成：已创建 6 个元素', ['已创建 6 个元素'])).toBe('操作完成')
    expect(stripToolResultEcho(`前文。\n\n${REPORT}`, [REPORT])).toBe('前文。')
  })

  it('原文出现在回复中间 → 两侧内容都保留，接缝处的句读合并', () => {
    expect(
      stripToolResultEcho('已按你的要求处理，已创建 6 个元素。接下来可以继续调整。', [
        '已创建 6 个元素',
      ]),
    ).toBe('已按你的要求处理，接下来可以继续调整。')
  })

  it('原文独占一段时，剔除后前后两段仍然分段', () => {
    expect(stripToolResultEcho(`前文。\n\n${REPORT}\n\n后文。`, [REPORT])).toBe('前文。\n\n后文。')
  })

  it('原文在回复里出现多次 → 全部剔除', () => {
    expect(
      stripToolResultEcho('已创建 6 个元素。补充说明。已创建 6 个元素', ['已创建 6 个元素']),
    ).toBe('补充说明。')
  })

  it('多条结果原文都被回复包含 → 逐条剔除', () => {
    const reply = '已创建 6 个元素。已创建 2 条连线。调整元素：「审批通过」'
    expect(stripToolResultEcho(reply, ['已创建 6 个元素', '已创建 2 条连线'])).toBe(
      '调整元素：「审批通过」',
    )
  })

  it('原文换行或空白差异不影响成段判定', () => {
    expect(stripToolResultEcho(`说明：  ${REPORT}  。后续`, [REPORT])).toBe('说明：后续')
  })
})

describe('stripToolResultEcho：不该剔除的情况', () => {
  it('原文紧贴普通文字（不是独立成段）→ 原样保留，不动自然语言', () => {
    const reply = '太好了，已创建 6 个元素啦，接下来还想补充什么？'
    expect(stripToolResultEcho(reply, ['已创建 6 个元素'])).toBe(reply)
    const glued = '我已创建 6 个元素'
    expect(stripToolResultEcho(glued, ['已创建 6 个元素'])).toBe(glued)
  })

  it('原文不足最小长度时，「包含」不算重复', () => {
    expect(Array.from('已完成').length).toBeLessThan(MIN_ECHO_CODE_POINTS)
    expect(stripToolResultEcho('已完成，请查看画布。', ['已完成'])).toBe('已完成，请查看画布。')
  })

  it('与工具结果无关的回复原样返回（保留原有空白）', () => {
    const reply = '  你好,我是 Mock Agent。\n这是与工具结果无关的回复。  '
    expect(stripToolResultEcho(reply, [REPORT])).toBe(reply)
  })

  it('空回复或本轮没有结果原文时原样返回', () => {
    expect(stripToolResultEcho('   ', [REPORT])).toBe('   ')
    expect(stripToolResultEcho(REPORT, [])).toBe(REPORT)
  })
})

describe('stripToolResultEcho：流式输出中的未写完回显', () => {
  it('已收到的片段正好是某条原文的开头 → 流式期间先不显示', () => {
    expect(stripToolResultEcho('【协作者与 AI 变更归因】', [REPORT], true)).toBe('')
  })

  it('片段结尾停在原文开头处（前面已有别的内容）→ 同样先不显示', () => {
    expect(stripToolResultEcho('结果如下：已创建 6 个', ['已创建 6 个元素'], true)).toBe('')
  })

  it('片段已经与原文分道扬镳 → 照常显示', () => {
    expect(stripToolResultEcho('已创建好了，请看画布', ['已创建 6 个元素'], true)).toBe(
      '已创建好了，请看画布',
    )
  })

  it('回复定型后不再按「未写完」处理：短于原文的片段是正常回复', () => {
    expect(stripToolResultEcho('已创建 6 个', ['已创建 6 个元素'], false)).toBe('已创建 6 个')
  })

  it('流式期间已写完的回显同样剔除，不等到回复定型', () => {
    expect(stripToolResultEcho('已创建 6 个元素。接下来', ['已创建 6 个元素'], true)).toBe('接下来')
  })
})

describe('replyDisplayTexts：消息流里每条 Agent 回复应当显示的文本', () => {
  const records = [record('a', success(REPORT)), record('b', success('已创建 6 个元素'))]

  it('只给 agent-text 条目生成对照，其余条目不在表内', () => {
    const display = replyDisplayTexts(
      [
        { kind: 'user', id: 'u1', turnId: 'turn-1', text: REPORT },
        agentText('r1', '与工具结果无关'),
        { kind: 'error', id: 'e1', turnId: 'turn-1', message: REPORT, retryable: false },
      ],
      records,
    )
    expect([...display.keys()]).toEqual(['r1'])
    expect(display.get('r1')).toBe('与工具结果无关')
  })

  it('与本轮工具结果相同 → 空串；包含 → 只留其余内容', () => {
    const display = replyDisplayTexts(
      [agentText('same', REPORT), agentText('more', '已创建 6 个元素。包含元素：「需求梳理」')],
      records,
    )
    expect(display.get('same')).toBe('')
    expect(display.get('more')).toBe('包含元素：「需求梳理」')
  })

  it('别的轮次里出现同一段文字是 Agent 在正常作答，不去掉', () => {
    const otherTurn = record('old', success(REPORT), { turnId: 'turn-0' })
    const display = replyDisplayTexts(
      [agentText('r1', REPORT, { turnId: 'turn-9' })],
      [otherTurn, ...records],
    )
    expect(display.get('r1')).toBe(REPORT)
  })

  it('回复没有 turnId 时不与任何工具结果比对', () => {
    const display = replyDisplayTexts([agentText('r1', REPORT, { turnId: undefined })], records)
    expect(display.get('r1')).toBe(REPORT)
  })

  it('未定型的回复按流式输出处理', () => {
    const display = replyDisplayTexts([agentText('r1', '已创建 6 个', { done: false })], records)
    expect(display.get('r1')).toBe('')
  })
})
