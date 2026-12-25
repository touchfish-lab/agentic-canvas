import { describe, expect, it } from 'vitest'
import { editScope, identifyProtectedMentionIds } from '../edit-scope'

describe('editScope 与 identifyProtectedMentionIds', () => {
  it('整图指令附带保护从句时保持 unrestricted，且不反转为单目标白名单', () => {
    expect(editScope('把全图整理一下，不要动 @主标题')).toBe('unrestricted')
    expect(editScope('重新排版整个画布，别动 @封面图')).toBe('unrestricted')
    expect(editScope('优化画布整体布局，保持 @LOGO 不变')).toBe('unrestricted')
    expect(editScope('不要动 @主标题，把其他卡片重新排列')).toBe('unrestricted')
  })

  it('局部白名单指令附带排除其余元素时仍返回 mentions', () => {
    expect(editScope('只改 @节点A，不要动其他节点')).toBe('mentions')
    expect(editScope('仅针对 @Redis 和 @Kafka 补充细节，不要动左侧改造前区域')).toBe('mentions')
    expect(editScope('只改这两个节点，不要修改全图')).toBe('mentions')
  })

  it('identifyProtectedMentionIds 精准提取保护从句中的目标元素 ID', () => {
    const mentions = [
      { id: 'el-title', label: '主标题' },
      { id: 'el-card', label: '卡片A' },
    ]
    expect(identifyProtectedMentionIds('把全图整理一下，不要动 @主标题', mentions)).toEqual([
      'el-title',
    ])
    expect(identifyProtectedMentionIds('优化 @卡片A，保持 @主标题 不变', mentions)).toEqual([
      'el-title',
    ])
    // 补集保护（不要动其他）不应把被提及的编辑目标误标为受保护
    expect(identifyProtectedMentionIds('只改 @卡片A，不要动其他元素', mentions)).toEqual([])
    // 未提供 label 时支持直接通过 ID 或单一保护对象识别
    expect(identifyProtectedMentionIds('把全图整理一下，不要动 @el-title', ['el-title'])).toEqual([
      'el-title',
    ])
  })
})
