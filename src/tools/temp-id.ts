/**
 * tempId 临时引用与真实 ID 的映射规则(任务 3.3,D10)。
 *
 * 真实元素 ID 由工具执行层在执行时分配,禁止模型直接提供最终元素 ID;
 * 模型在入参中引用「本次执行内新建的元素」时,统一使用 tempId,
 * 执行层将其映射为真实 ID 后才落库——避免模型造 ID 造成撞车与悬挂引用。
 *
 * 作用域(D10/D14):episode 级——一条用户指令触发的全部工具执行共享同一映射,
 * 支撑「先 create_elements 再 connect_elements 引用刚建元素」的编排(spec 场景)。
 */

/** tempId 前缀约定:模型临时引用统一以 'tmp-' 开头。 */
export const TEMP_ID_PREFIX = 'tmp-'

/** 判断一个元素引用是否为临时引用。 */
export function isTempId(ref: string): boolean {
  return ref.startsWith(TEMP_ID_PREFIX)
}

/** 引用解析结果。 */
export type TempIdResolution =
  /** 直接是真实 ID(无前缀),或 tempId 已绑定、返回映射后的真实 ID */
  | { readonly kind: 'real'; readonly id: string }
  /** tmp- 前缀但尚未绑定 → 构成悬挂引用,校验必须拒绝并回传模型自纠 */
  | { readonly kind: 'unbound'; readonly tempId: string }

/** 真实 ID 分配器:可注入,默认实现属于执行层(任务 3.3 冻结形状,M1 定策略)。 */
export type RealIdAllocator = () => string

/** tempId 映射器。 */
export interface TempIdMapper {
  /** 为新元素分配真实 ID;分配出的 ID 保证不以 tmp- 开头 */
  allocateRealId(): string
  /** 绑定 tempId → 真实 ID;tempId 必须带前缀且不可重复绑定 */
  bind(tempId: string, realId: string): void
  /** 解析引用:tempId 查映射表,无前缀引用原样返回 */
  resolve(ref: string): TempIdResolution
  /** 当前绑定快照(供执行历史与调试) */
  bindings(): ReadonlyMap<string, string>
}

/** 绑定非法时抛出,错误信息面向开发者(面向模型的错误由校验器产出)。 */
export function createTempIdScope(allocateRealId: RealIdAllocator): TempIdMapper {
  const map = new Map<string, string>()

  const allocate = (): string => {
    const id = allocateRealId()
    if (isTempId(id)) {
      throw new Error(`真实 ID 不得以 '${TEMP_ID_PREFIX}' 开头: ${id}`)
    }
    return id
  }

  return {
    allocateRealId: allocate,
    bind(tempId, realId) {
      if (!isTempId(tempId)) {
        throw new Error(`tempId 必须以 '${TEMP_ID_PREFIX}' 开头: ${tempId}`)
      }
      if (map.has(tempId)) {
        throw new Error(`tempId 重复绑定: ${tempId}`)
      }
      if (isTempId(realId)) {
        throw new Error(`真实 ID 不得以 '${TEMP_ID_PREFIX}' 开头: ${realId}`)
      }
      map.set(tempId, realId)
    },
    resolve(ref) {
      if (!isTempId(ref)) {
        return { kind: 'real', id: ref }
      }
      const bound = map.get(ref)
      return bound !== undefined ? { kind: 'real', id: bound } : { kind: 'unbound', tempId: ref }
    },
    bindings: () => new Map(map),
  }
}
