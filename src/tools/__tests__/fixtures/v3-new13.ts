/** #365 V3新增13。原题 1 + 5 + 15 + 30 共 51 个节点，超限单独回归。
 * 删减题含根共 47、48、49 个节点。最大用例恰好用完 48 个分支的预算。
 * 删去 30、31、32 个三级叶子后，均应保留 1 + 4 + 12 个节点和 16 条边。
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
export const deletionCases = [47, 48, 49].map((nodeCount) => {
  // 为每个二级节点分配两个叶子，多出的按列轮流分给各一级分支。
  const extra = nodeCount - 17 - 12 * 2
  const full = {
    ...reduced,
    branches: reduced.branches.map((branch, i) => ({
      ...branch,
      children: branch.children.map((child, j) => ({
        ...child,
        children: Array.from(
          { length: j * reduced.branches.length + i < extra ? 3 : 2 },
          (_, k) => ({
            label: child.label + '资料' + k,
          }),
        ),
      })),
    })),
  }
  const thirdLevel = new Set(
    full.branches.flatMap((b) => b.children.flatMap((c) => c.children.map((leaf) => leaf.label))),
  )
  return { nodeCount, full, thirdLevel }
})
