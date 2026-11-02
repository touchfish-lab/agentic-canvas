// jsdom project 的测试环境初始化:jest-dom 匹配器扩展 vitest 的 expect
// (toBeInTheDocument 等,供组件级测试使用;node project 不加载本文件)。
import '@testing-library/jest-dom/vitest'
