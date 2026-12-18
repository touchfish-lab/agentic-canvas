import {
  MAX_MINDMAP_BRANCHES,
  MAX_MINDMAP_CHILDREN,
  MAX_PRODUCT_BRANCHES,
} from '../../canvas/layout/validate'

export const branchLimits = { minItems: 2, maxItems: MAX_MINDMAP_BRANCHES }
export const childLimits = { maxItems: MAX_MINDMAP_CHILDREN }

// 两种模板共用 branches，仅产品图的一级上限更小。
export const productBranchConstraint = {
  if: { required: ['template'], properties: { template: { enum: ['product-mindmap'] } } },
  then: { properties: { branches: { maxItems: MAX_PRODUCT_BRANCHES } } },
}
