# 最小编译完成事件投影

`projectCompileCompleted(outcome, options)` 从结构有效且 `ok: true` 的编译结果投影一个冻结的 `compile.completed` 事件，字段仅包括 eventId、宿主提供的 runRef、运行内 sequence=1、耗时、消息数、输入 Token 数和可重放状态。函数拒绝失败结果、非法计数、稀疏消息数组、访问器输入和无效标识。JavaScript 调用者仍可构造外形相同的对象，因此该投影不证明 CompileOutcome 的来源，也不是审计记录。

投影不包含正文、原始 runId、scope、source、provenance、diagnostics 或模型配置。宿主负责为具体接收端生成 `runRef`，并使用单调时钟提供耗时；形状检查不能证明该引用已被假名化。

这是事件投影原型，不实现观察者回调、队列、重试、持久化、投递状态或发送审批。宿主需自行实施有界投递和权限隔离。示例从真实内存原型的成功编译结果投影事件；示例授权和计数仍是演示夹具。运行 `npm run example:observability` 查看示例；测试使用 `npm test`。
## 指标的适用范围

此处的耗时和计数描述一次编译。要比较资源策略，宿主另需关联实际 provider 用量、额外检索、辅助模型、失败及端到端延迟。 [评估设计](13-evaluation.md)
