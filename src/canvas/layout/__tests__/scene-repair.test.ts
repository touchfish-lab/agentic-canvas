import { describe, expect, it } from 'vitest'
import { checkStructureInvariants } from '../../invariants'
import { buildSceneElement, repairEmptyScenes } from '../scene'
import { CURRENT_SCHEMA_VERSION } from '../../../shared/element'

const spec = {
  template: 'timeline' as const,
  title: '自愈场景',
  timelineLabel: '时间线',
  events: [
    { year: '2025', detail: '开始' },
    { year: '2026', detail: '继续' },
  ],
}

describe('repairEmptyScenes', () => {
  it('只有 scene 句柄时按 spec 重建子元素', () => {
    const scene = buildSceneElement(spec, 'scene-empty', [])
    const document = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      id: 'doc',
      title: 'doc',
      elements: { [scene.id]: scene },
      createdAt: 0,
      updatedAt: 0,
    }
    const repaired = repairEmptyScenes(document)
    expect(repaired.repaired).toBe(1)
    const children = Object.values(repaired.document.elements).filter(
      (element) => element.sceneId === scene.id,
    )
    expect(children.length).toBeGreaterThan(0)
    expect(repaired.document.elements[scene.id]?.type).toBe('scene')
    expect(() => checkStructureInvariants(repaired.document.elements)).not.toThrow()
  })

  it('已有子元素的场景不被重复重建', () => {
    const children = [
      {
        id: 'child',
        type: 'text' as const,
        position: { x: 0, y: 0 },
        size: { width: 100, height: 40 },
        text: 'x',
        sceneId: 'scene-full',
        style: {},
      },
    ]
    const scene = buildSceneElement(spec, 'scene-full', children)
    const document = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      id: 'doc',
      title: 'doc',
      elements: { [scene.id]: scene, child: children[0]! },
      createdAt: 0,
      updatedAt: 0,
    }
    expect(repairEmptyScenes(document).repaired).toBe(0)
  })
})
