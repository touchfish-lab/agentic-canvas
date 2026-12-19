/**
 * 入参校验器 · 结构校验(JSON Schema 子集)+ 语义规则(任务 1.2 / 1.3,design M1-D/M1-E)。
 *
 * 选型说明:M1-E 首选 ajv,收敛会未批准新增依赖,本文件为降级方案——手写子集校验器,
 * 仅支持 type(object/array/string/number/integer/boolean/null)、properties、required、minProperties、
 * items(单 schema 形态)、minItems/maxItems、uniqueItems(字符串数组)、if/then/else、
 * enum、additionalProperties(仅 false 时拒绝未知字段);
 * description 等其余关键字一律忽略。收敛会若批准 ajv,直接替换 validateSchema 内部实现,
 * 对外签名(SchemaIssue / SchemaIssues)保持不变,调用方(registry / builtin)零改动。
 *
 * 语义校验(空白文本、非有限数、非正尺寸等)无法用该 schema 子集表达,
 * 以可复用规则函数暴露,由各工具的 handler 在结构校验之后执行(create_elements 消费)。
 * 校验器永不抛异常:一切问题以 SchemaIssues 数组返回,首个问题由 registry 映射为
 * invalid_params tool result(附 JSON Pointer),回传模型自纠(spec)。
 */

import type { JsonSchemaNode, ToolInputSchema } from './protocol'

/** 单条校验问题:JSON Pointer 出错位置 + 面向模型自纠的人类可读信息(中文)。 */
export interface SchemaIssue {
  /** 出错位置,JSON Pointer 形式(如 /elements/0/text;根位置为空字符串) */
  readonly path: string
  readonly message: string
}

/** 校验问题清单:空数组表示入参合法。 */
export type SchemaIssues = readonly SchemaIssue[]

/**
 * 结构校验入口:校验 input 是否满足工具入参 schema(根节点必须是 object 形 schema)。
 * 不抛异常;返回全部发现的问题(顺序确定性:required → 未知字段 → properties 逐键)。
 */
export function validateSchema(input: unknown, schema: ToolInputSchema): SchemaIssues {
  const issues: SchemaIssue[] = []
  validateNode(input, schema, '', issues)
  return issues
}

// ---------------------------------------------------------------------------
// 语义校验规则(可复用,任务 1.3)
// ---------------------------------------------------------------------------

/**
 * 语义规则:文本必须 trim 后非空(空白文本拒绝)。
 * 值缺失或非字符串同样视为不满足(结构层已保证类型时,这里主要拦截 '   ')。
 */
export function requireNonBlankText(
  value: unknown,
  path: string,
  label: string,
): SchemaIssue | undefined {
  if (typeof value !== 'string' || value.trim() === '') {
    return {
      path,
      message: `${label} 不能为空白文本:请提供 trim 后非空的字符串`,
    }
  }
  return undefined
}

/** 语义规则:数值必须有限(NaN / Infinity / -Infinity 拒绝)。 */
export function requireFiniteNumber(
  value: unknown,
  path: string,
  label: string,
): SchemaIssue | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return {
      path,
      message: `${label} 必须是有限数字:请提供除 NaN/Infinity 以外的数值`,
    }
  }
  return undefined
}

/** 语义规则:数值必须为正(负尺寸与零尺寸拒绝,如 width/height <= 0)。 */
export function requirePositiveNumber(
  value: unknown,
  path: string,
  label: string,
): SchemaIssue | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return {
      path,
      message: `${label} 必须是大于 0 的数字:请提供正数(尺寸不接受 0 或负数)`,
    }
  }
  return undefined
}

// ---------------------------------------------------------------------------
// 子集校验器内部实现
// ---------------------------------------------------------------------------

/** 收窄 unknown 为普通对象(排除 null 与数组)。 */
function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 收窄 unknown 为 schema 节点;子集外的形态(如 boolean schema)返回 undefined 并忽略。 */
function asSchemaNode(value: unknown): JsonSchemaNode | undefined {
  return isPlainObject(value) ? (value as JsonSchemaNode) : undefined
}

/** JSON Pointer 转义:~ → ~0,/ → ~1(RFC 6901)。 */
function escapePointerSegment(key: string): string {
  return key.replace(/~/g, '~0').replace(/\//g, '~1')
}

/** 拼接子节点 Pointer:根(空串)下的子节点为 /key,否则为 parent/key。 */
function childPointer(parent: string, segment: string | number): string {
  return `${parent}/${escapePointerSegment(String(segment))}`
}

/** 人类可读的实际类型描述(用于错误信息,NaN/Infinity 单独点名便于模型自纠)。 */
function describeValue(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  if (typeof value === 'number' && !Number.isFinite(value)) return String(value)
  if (typeof value === 'string') return JSON.stringify(value)
  if (typeof value === 'undefined') return 'undefined'
  return typeof value
}

/** 单个 type 关键字是否与值匹配。 */
function matchesType(value: unknown, expected: string): boolean {
  switch (expected) {
    case 'object':
      return isPlainObject(value)
    case 'array':
      return Array.isArray(value)
    case 'string':
      return typeof value === 'string'
    case 'number':
      // JSON 中不存在 NaN/Infinity,结构层即拒绝非有限数字(与语义规则双保险)
      return typeof value === 'number' && Number.isFinite(value)
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value)
    case 'boolean':
      return typeof value === 'boolean'
    case 'null':
      return value === null
    default:
      // 未识别的 type 关键字忽略:子集校验器只校验认识的关键字
      return true
  }
}

/**
 * 递归校验单个节点。type 不符或 enum 不命中时立即返回(深层关键字无检查意义);
 * object/array 的子关键字仅在值形态匹配时应用(JSON Schema 语义)。
 */
function validateNode(
  value: unknown,
  schema: JsonSchemaNode,
  path: string,
  issues: SchemaIssue[],
): void {
  // ① type
  const typeKeyword = schema.type
  if (typeof typeKeyword === 'string' && typeKeyword !== '' && !matchesType(value, typeKeyword)) {
    issues.push({
      path,
      message: `${path === '' ? '入参根节点' : `字段 ${path}`} 类型应为 ${typeKeyword},实际为 ${describeValue(value)}`,
    })
    return
  }

  // ② enum(逐一比较;子集场景均为字符串/数字字面量)
  const enumKeyword = schema.enum
  if (Array.isArray(enumKeyword) && !enumKeyword.some((candidate) => candidate === value)) {
    issues.push({
      path,
      message: `${path === '' ? '入参根节点' : `字段 ${path}`} 的取值必须是 [${enumKeyword
        .map((candidate) => describeValue(candidate))
        .join(', ')}] 之一,实际为 ${describeValue(value)}`,
    })
    return
  }

  // ③ object 关键字:required → additionalProperties(false) → minProperties → properties
  if (isPlainObject(value)) {
    const required = schema.required
    if (Array.isArray(required)) {
      for (const key of required) {
        if (typeof key === 'string' && !Object.hasOwn(value, key)) {
          issues.push({
            path: childPointer(path, key),
            message: `缺少必填字段 ${key}`,
          })
        }
      }
    }

    const propertySchemas = isPlainObject(schema.properties) ? schema.properties : undefined

    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (propertySchemas === undefined || !Object.hasOwn(propertySchemas, key)) {
          issues.push({
            path: childPointer(path, key),
            message: `存在未知字段 ${key}:本工具不接受 schema 未定义的字段(additionalProperties: false),请删除该字段`,
          })
        }
      }
    }

    const { minProperties } = schema
    if (typeof minProperties === 'number' && Object.keys(value).length < minProperties) {
      issues.push({
        path,
        message: `字段 ${path} 至少需要 ${minProperties} 个属性，请补充要修改的字段`,
      })
    }

    if (propertySchemas !== undefined) {
      for (const [key, childSchema] of Object.entries(propertySchemas)) {
        if (Object.hasOwn(value, key)) {
          const node = asSchemaNode(childSchema)
          if (node !== undefined) {
            validateNode(value[key], node, childPointer(path, key), issues)
          }
        }
      }
    }
  }

  // ④ array 关键字:items(单 schema,对每个元素递归;数组形态的 tuple 校验不在子集内,忽略)
  if (Array.isArray(value)) {
    const { minItems, maxItems } = schema
    if (typeof minItems === 'number' && value.length < minItems) {
      issues.push({
        path,
        message: `字段 ${path} 至少需要 ${minItems} 项，当前 ${value.length} 项`,
      })
    }
    if (typeof maxItems === 'number' && value.length > maxItems) {
      issues.push({
        path,
        message: `字段 ${path} 最多允许 ${maxItems} 项，当前 ${value.length} 项，请先确认精简后再提交`,
      })
    }
    const items = asSchemaNode(schema.items)
    if (items !== undefined) {
      const seen = schema.uniqueItems === true && items.type === 'string' ? new Set<string>() : null
      value.forEach((item, index) => {
        const itemPath = childPointer(path, index)
        validateNode(item, items, itemPath, issues)
        if (seen && typeof item === 'string') {
          if (seen.has(item)) {
            issues.push({ path: itemPath, message: `字段 ${itemPath} 重复，请去重后重试` })
          }
          seen.add(item)
        }
      })
    }
  }

  // 先呈现基本字段错误（例如缺少 kind），再校验对应分支。条件本身的诊断不返回。
  const condition = asSchemaNode(schema.if)
  if (condition) {
    const mismatches: SchemaIssue[] = []
    validateNode(value, condition, path, mismatches)
    const branch = asSchemaNode(mismatches.length === 0 ? schema.then : schema.else)
    if (branch) validateNode(value, branch, path, issues)
  }
}
