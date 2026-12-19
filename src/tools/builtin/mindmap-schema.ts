import {
  MAX_MINDMAP_BRANCHES,
  MAX_MINDMAP_CHILDREN,
  MAX_PRODUCT_BRANCHES,
} from '../../canvas/layout/validate'

export const branchLimits = { minItems: 2, maxItems: MAX_MINDMAP_BRANCHES }
export const childLimits = { maxItems: MAX_MINDMAP_CHILDREN }

// 一级上限按模板二选一，保证超大产品图直接提示精简至 8 项。
export const mindmapConstraints = {
  if: { required: ['template'], properties: { template: { enum: ['product-mindmap'] } } },
  then: {
    required: ['branches', 'root', 'specs'],
    properties: {
      branches: { maxItems: MAX_PRODUCT_BRANCHES },
      specs: { minItems: 1, maxItems: 8 },
    },
  },
  else: {
    properties: { branches: { maxItems: branchLimits.maxItems } },
    if: { required: ['template'], properties: { template: { enum: ['mindmap'] } } },
    then: { required: ['branches'] },
  },
}
