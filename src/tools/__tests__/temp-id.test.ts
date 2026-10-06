import { describe, expect, it } from 'vitest'
import { TEMP_ID_PREFIX, createTempIdScope, isTempId } from '../temp-id'

/** 顺序分配器:测试中让真实 ID 可预测 */
const seqAllocator = () => {
  let n = 0
  return () => `elem-${++n}`
}

describe('tempId 映射(D10)', () => {
  it('真实 ID 由执行层分配,且永不带 tmp- 前缀', () => {
    const scope = createTempIdScope(seqAllocator())
    const id = scope.allocateRealId()
    expect(id).toBe('elem-1')
    expect(isTempId(id)).toBe(false)
  })

  it('分配器给出带前缀的 ID 时抛出,保证两个命名空间隔离', () => {
    const scope = createTempIdScope(() => `${TEMP_ID_PREFIX}-oops`)
    expect(() => scope.allocateRealId()).toThrow()
  })

  it('bind 后 resolve 把 tempId 映射为真实 ID', () => {
    const scope = createTempIdScope(seqAllocator())
    const real = scope.allocateRealId()
    scope.bind('tmp-a', real)
    expect(scope.resolve('tmp-a')).toEqual({ kind: 'real', id: real })
  })

  it('未绑定的 tempId 解析为 unbound(悬挂引用,校验据此拒绝)', () => {
    const scope = createTempIdScope(seqAllocator())
    expect(scope.resolve('tmp-missing')).toEqual({ kind: 'unbound', tempId: 'tmp-missing' })
  })

  it('无前缀引用原样返回,视为已存在元素的真实 ID', () => {
    const scope = createTempIdScope(seqAllocator())
    expect(scope.resolve('existing-9')).toEqual({ kind: 'real', id: 'existing-9' })
  })

  it('非法绑定被拒绝:无前缀 tempId、重复绑定、真实 ID 带前缀', () => {
    const scope = createTempIdScope(seqAllocator())
    expect(() => scope.bind('plain-id', 'elem-1')).toThrow(/tempId 必须/)
    const real = scope.allocateRealId()
    scope.bind('tmp-a', real)
    expect(() => scope.bind('tmp-a', 'elem-2')).toThrow(/重复绑定/)
    expect(() => scope.bind('tmp-b', `${TEMP_ID_PREFIX}x`)).toThrow()
  })

  it('episode 级作用域:同一 scope 内跨多次分配共享绑定', () => {
    const scope = createTempIdScope(seqAllocator())
    scope.bind('tmp-a', scope.allocateRealId()) // elem-1
    scope.bind('tmp-b', scope.allocateRealId()) // elem-2
    const snapshot = scope.bindings()
    expect(snapshot.get('tmp-a')).toBe('elem-1')
    expect(snapshot.get('tmp-b')).toBe('elem-2')
    expect(scope.resolve('tmp-b')).toEqual({ kind: 'real', id: 'elem-2' })
  })
})
