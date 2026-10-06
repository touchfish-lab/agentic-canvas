// src/tools —— 成员 C 线:工具协议、安全机制与规则引擎。
// 计划承载:registry.ts、builtin/、validate.ts、undo.ts、journal.ts、insights/。
// M0 已落地:provider 无关的工具描述 schema、Tool Registry 接口、tempId 映射规则(任务 3.1~3.3);
// 注册表实现、校验器与五个内置工具属于 M1/M2 变更。

export * from './protocol'
export * from './registry'
export * from './temp-id'
export * from './transaction'
