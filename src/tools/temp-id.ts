/**
 * tempId 临时引用与真实 ID 的映射规则(任务 3.3,D10)。
 *
 * 真实元素 ID 由工具执行层在执行时分配,禁止模型直接提供最终元素 ID;
 * 模型在入参中引用「本次执行内新建的元素」时,统一使用 tempId,
 * 执行层将其映射为真实 ID 后才落库——避免模型造 ID 造成撞车与悬挂引用。
 *
 * 作用域(D10/D14):episode 级——一条用户指令触发的全部工具执行共享同一映射,
 * 支撑「先 create_elements 再 connect_elements 引用刚建元素」的编排(spec 场景)。
 *
 * 类型契约(TempIdResolution/RealIdAllocator/TempIdMapper)的权威定义已上移
 * `src/shared/tool-protocol.ts`(M1-B);本文件保留实现并 re-export 类型,
 * 既有 `./temp-id` / `@tools/temp-id` 导入路径零改动。
 */

import type { RealIdAllocator, TempIdMapper } from '../shared/tool-protocol'

export type { RealIdAllocator, TempIdMapper, TempIdResolution } from '../shared/tool-protocol'

/** tempId 前缀约定:模型临时引用统一以 'tmp-' 开头。 */
export const TEMP_ID_PREFIX = 'tmp-'

/** 判断一个元素引用是否为临时引用。 */
export function isTempId(ref: string): boolean {
  return ref.startsWith(TEMP_ID_PREFIX)
}

/** episode 级临时引用映射器类：封装 tempId 与真实元素 ID 的单次绑定与解析。 */
export class EpisodeTempIdMapper implements TempIdMapper {
  private readonly map = new Map<string, string>()
  private readonly allocator: RealIdAllocator

  constructor(allocateRealId: RealIdAllocator) {
    this.allocator = allocateRealId
  }

  public allocateRealId(): string {
    const id = this.allocator()
    if (isTempId(id)) {
      throw new Error(`真实 ID 不得以 '${TEMP_ID_PREFIX}' 开头: ${id}`)
    }
    return id
  }

  public bind(tempId: string, realId: string): void {
    if (!isTempId(tempId)) {
      throw new Error(`tempId 必须以 '${TEMP_ID_PREFIX}' 开头: ${tempId}`)
    }
    if (this.map.has(tempId)) {
      throw new Error(`tempId 重复绑定: ${tempId}`)
    }
    if (isTempId(realId)) {
      throw new Error(`真实 ID 不得以 '${TEMP_ID_PREFIX}' 开头: ${realId}`)
    }
    this.map.set(tempId, realId)
  }

  public resolve(
    ref: string,
  ):
    | { readonly kind: 'real'; readonly id: string }
    | { readonly kind: 'unbound'; readonly tempId: string } {
    if (!isTempId(ref)) {
      return { kind: 'real', id: ref }
    }
    const bound = this.map.get(ref)
    return bound !== undefined ? { kind: 'real', id: bound } : { kind: 'unbound', tempId: ref }
  }

  public bindings(): ReadonlyMap<string, string> {
    return new Map(this.map)
  }
}

/** 绑定非法时抛出,错误信息面向开发者(面向模型的错误由校验器产出)。 */
export function createTempIdScope(allocateRealId: RealIdAllocator): TempIdMapper {
  return new EpisodeTempIdMapper(allocateRealId)
}
