/**
 * 统一画布指令栏（issue #192）提示词常量：
 * 单独抽离便于组件热刷新（react-refresh）及单测复用。
 */

/** 建图意图会随用户消息保存，工具选择由系统提示负责。 */
export const LAUNCHER_PASTE_PROMPT_PREFIX = '把以下内容转成结构图（流程 / 架构 / 导图择优）：'
