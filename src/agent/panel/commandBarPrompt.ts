/**
 * 统一画布指令栏（issue #192）提示词常量：
 * 单独抽离便于组件热刷新（react-refresh）及单测复用。
 */

/** 破冰卡多行粘贴框提交时拼接的建图指令前缀 */
export const LAUNCHER_PASTE_PROMPT_PREFIX =
  '把以下内容转成结构图（流程 / 架构 / 导图择优），优先使用 create_scene 或 create_elements：'
