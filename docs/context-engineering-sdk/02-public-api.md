# L0 公共 API 实现

本页记录首个可运行切片对 [02 公共数据模型](02-data-model.md)、[03 端口](03-ports.md)和[09 安全](09-security-privacy.md)的实现范围。它不是对未实现能力的扩展承诺。

## 已实现

- `createEngine` 绑定单个 scope 和 snapshot，并要求可信宿主提供 `verifyAccess`、`verifyModelTarget`、`authorizeItem`、`verifySnapshotBinding`、`requiredItemIds` 与正数安全余量。授权拒绝即失败；宿主必须确认来源、信任等级及匹配的指令授权等级。引擎创建时固定内存素材，后续写入不会改变该引擎的快照。`requiredItemIds` 是静态原型，尚不支持按 phase/step 计算义务。
- `compile(request, options)` 要求可信 `access` 和 `snapshotBinding`，严格匹配作用域与快照。
- 内存素材只读收集，支持文本 `instruction`/`message`，按输入顺序生成规范消息。
- 可信宿主授权回调逐项检查；必需项被拒绝时失败，错误结果不带 `result`。
- 计数器须提供完整的非负分项，分项总和等于总数，可信宿主还须通过 `verifyCountCapability` 核对模型、内容和计数能力。默认字符估算无法满足该契约并会失败；示例计数器仅为测试夹具，不代表真实模型计数。
- 成功结果包含 messages、tools、model、provenance、budget、diagnostics、snapshot 和 manifest，并深度封存。

## 明确限制

当前实现不导出状态写入、持久化检索、模型调用、工具执行、provider 转换、发送门禁、pi 集成、插件和长期记忆写入。非空 tools 会被拒绝，直至提供工具授权。只支持 session 生命周期和文本内容，tool 消息与其他生命周期明确拒绝；素材的 `state`、`evidence` 等非文本类型被排除，标记为 `required` 时失败。所有结果标记为 `partial`。示例授权器和计数器仅用于固定素材原型，不能代替真实宿主认证、来源绑定或生产计数能力。

## 运行

```bash
npm test
npm run check
npm run example
```

宿主必须在发送前重新验证授权、快照、目标模型和结果绑定；示例只展示 compile，不执行模型请求。
