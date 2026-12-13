import { describe, expect, it } from 'vitest'
import { CURRENT_SCHEMA_VERSION, type CanvasDocument } from '../../shared/element'
import { DefaultToolRegistry, createToolRegistry } from '../registry'
import { EpisodeTempIdMapper, createTempIdScope } from '../temp-id'
import { InMemoryToolStore, createMemoryStore } from '../memory-store'
import {
  CanvasRuleEngine,
  DuplicateContentRule,
  HierarchyDisorderRule,
  IsolatedNodeRule,
  OverlappingElementsRule,
  UnnamedShapeRule,
  type CanvasInspectionRule,
} from '../insights/rule-engine'
import { MockAgentRuntime } from '../../agent/runtime/mock'

function makeEmptyDoc(): CanvasDocument {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id: 'doc-oop-test',
    title: '面向对象测试画布',
    elements: {},
    createdAt: 1,
    updatedAt: 1,
  }
}

describe('面向对象核心类族契约与多态扩展测试', () => {
  it('工厂函数返回对应的面向对象具名类实例', () => {
    expect(createToolRegistry()).toBeInstanceOf(DefaultToolRegistry)
    expect(createTempIdScope(() => 'el-1')).toBeInstanceOf(EpisodeTempIdMapper)
    expect(createMemoryStore()).toBeInstanceOf(InMemoryToolStore)
  })

  it('CanvasRuleEngine 默认注册 5 类策略类，并支持通过构造函数注入自定义规则策略实现多态扩展', () => {
    const defaultEngine = new CanvasRuleEngine()
    const rules = defaultEngine.getRules()
    expect(rules).toHaveLength(5)
    expect(rules[0]).toBeInstanceOf(IsolatedNodeRule)
    expect(rules[1]).toBeInstanceOf(OverlappingElementsRule)
    expect(rules[2]).toBeInstanceOf(HierarchyDisorderRule)
    expect(rules[3]).toBeInstanceOf(DuplicateContentRule)
    expect(rules[4]).toBeInstanceOf(UnnamedShapeRule)

    // 注入自定义策略验证开闭原则（OCP）
    const customRule: CanvasInspectionRule = {
      category: 'unnamed-shape',
      detect: () => ({
        id: 'rule-custom-test',
        kind: 'unnamed-shape',
        severity: 'info',
        title: '自定义策略命中',
        detail: '多态策略注入验证',
        elementIds: [],
        recommendedTool: 'update_elements',
        suggestion: '补充标题',
      }),
    }
    const customEngine = new CanvasRuleEngine([customRule])
    const report = customEngine.inspect(makeEmptyDoc())
    expect(report.findings).toHaveLength(1)
    expect(report.findings[0]?.id).toBe('rule-custom-test')
    expect(report.score).toBe(92)
  })

  it('MockAgentRuntime 可作为具名类直接实例化并读取注册表工具清单', () => {
    const registry = new DefaultToolRegistry()
    const runtime = new MockAgentRuntime({
      registry,
      config: {},
    })
    expect(runtime).toBeInstanceOf(MockAgentRuntime)
    expect(runtime.tools()).toEqual([])
  })
})
