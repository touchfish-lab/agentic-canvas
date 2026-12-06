/**
 * 展示页地址参数的读取与清理(issue #151):
 * 离开展示页后地址栏不再包含 `view=showcase`, 其余参数原样保留; 没有展示页参数时不改动地址栏。
 */

import { describe, expect, it } from 'vitest'
import { stripShowcaseViewParam } from '../showcaseQuery'

describe('展示页地址参数的清理(issue #151)', () => {
  it('去掉 view=showcase, 没有剩余参数时查询串为空', () => {
    expect(stripShowcaseViewParam('?view=showcase')).toBe('')
  })

  it('其余参数原样保留, 不论展示页参数在前还是在后', () => {
    expect(stripShowcaseViewParam('?view=showcase&trace=1')).toBe('?trace=1')
    expect(stripShowcaseViewParam('?trace=1&view=showcase')).toBe('?trace=1')
    expect(stripShowcaseViewParam('?trace=1&view=showcase&room=demo-room')).toBe(
      '?trace=1&room=demo-room',
    )
  })

  it('参数值两侧的空白与打开展示页时的判定口径一致', () => {
    expect(stripShowcaseViewParam('?view=%20showcase%20&trace=1')).toBe('?trace=1')
  })

  it('没有展示页参数时返回 null, 地址栏不需要改动', () => {
    expect(stripShowcaseViewParam('')).toBeNull()
    expect(stripShowcaseViewParam('?')).toBeNull()
    expect(stripShowcaseViewParam('?trace=1')).toBeNull()
    // 其它取值的 view 参数不属于展示页, 保留
    expect(stripShowcaseViewParam('?view=feed')).toBeNull()
    expect(stripShowcaseViewParam('?view=showcases')).toBeNull()
  })
})
