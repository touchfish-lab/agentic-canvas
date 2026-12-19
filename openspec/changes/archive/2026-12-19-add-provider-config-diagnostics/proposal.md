## Why

接入第三方网关时，用户经常把完整的对话端点、带查询参数或带账号密码的地址填进「接口地址」（issue #297）。保存后代理拼出 404 或 401，设置页却没有任何提示。已经保存的多个档案也看不出各自通不通、有多快。

## What Changes

- 接口地址下方实时提示问题，能安全纠正时提供「一键纠正」。不自动改写，也不挡住保存。
- 已保存档案可以单独测速，成功显示延迟，失败显示原因。测速不改当前正在编辑的表单。
- 复用现有 `testProviderConnection`，不改服务端接口，不改 `src/shared/`。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `workbench-settings`: 服务商设置增加接口地址检测和已保存档案测速。

## Impact

- 新增 `src/app/providerDiagnostics.ts`、`src/app/styles/provider-diagnostics.css`
- `src/app/ui/ProviderSettingsSection.tsx`
