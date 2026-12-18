/** #365 V3新增13。原题 5×3×2 加根共 51 个节点，超限单独回归。
 * 删减题先建 4×(1+3+8) 个分支和根，再删 32 个三级叶子，应保留 17 个节点和 16 条边。
 */
export const original = {
  template: 'mindmap' as const,
  title: '个人知识管理体系',
  branches: Array.from({ length: 5 }, (_, i) => ({
    label: '分支' + i,
    children: Array.from({ length: 3 }, (_, j) => ({
      label: '二级' + j,
      children: [{ label: '资料' }, { label: '练习' }],
    })),
  })),
}
export const reduced = {
  template: 'mindmap' as const,
  title: '个人知识管理体系',
  root: '知识管理',
  branches: Array.from({ length: 4 }, (_, i) => ({
    label: '分支' + i,
    children: Array.from({ length: 3 }, (_, j) => ({ label: `主题${i}-${j}` })),
  })),
}
export const full = {
  ...reduced,
  branches: reduced.branches.map((branch) => ({
    ...branch,
    children: branch.children.map((child, index) => ({
      ...child,
      children: Array.from({ length: index === 2 ? 2 : 3 }, (_, k) => ({
        label: child.label + '资料' + k,
      })),
    })),
  })),
}

export const thirdLevel = new Set(
  full.branches.flatMap((b) => b.children.flatMap((c) => c.children.map((leaf) => leaf.label))),
)
