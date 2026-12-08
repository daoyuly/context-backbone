# 编译封存与一次性派发授权原型

此模块在没有 Provider/pi 集成的前提下，提供一层结构完整性和一次性 attempt 状态原型。它只接受 core WeakSet 标记的成功 `CompileResult`，拒绝调用方结构克隆或手工拼造的对象，并把 run/output/request/access/snapshot/model 绑定交给宿主 verifier 重新检查。

`createSendGate()` 是历史本地状态机 API：不调用网络、不执行工具、不授予权限。新增 `createBoundDispatcher()` 要求 sealed compile result 带 `manifest.goalBinding.mode === "verified"`，并绑定 HTTPS endpoint、method、adapter revision 和固定 UTF-8 请求体 SHA-256。它在发送前调用宿主 `verify(binding, context)`，通过后只把相同请求体交给注入的 transport；调用方不能通过该 dispatcher 替换已验证请求体。Provider 调用已开始后的失败、取消或超时返回 `unknown`，不自动重试。

这仍不是生产发送门禁。可信适配器必须核对 CompileResult 到 Provider 请求体的映射、每个来源项/工具/系统消息、当前访问与撤权、endpoint 身份和授权；transport 必须原样发送且不重试。API 不能阻止宿主绕开它发网络请求，也不能证明宿主回调诚实或消除检查与 socket 发送之间的 TOCTOU。若要强撤权一致性，宿主需提供租约、事务或受控网络出口。

状态为 `pending → verifying → consumed → transmitting → terminal`。验证拒绝、超时、取消和 deadline 返回到 `pending`；成功消费后不可重放。并发 consume 中只有第一个验证请求进入；receipt 绑定创建它的 gate；terminal outcome 记录 completed/failed/unknown 三种结果，不推断外部副作用是否已发生。

每次验证使用独立的 `AbortSignal`；调用方取消或验证超时会中止该信号，已取消的排队验证不会启动。验证结果在消费前再次检查调用 deadline 和验证耗时；忽略取消信号的 verifier 仍可能继续后台运行，其迟到结果会被丢弃。

```js
const gate = createSendGate(outcome, { verify: hostRecheckCurrentState });
const receipt = await gate.consume({ signal, deadlineAt });
const attempt = gate.beginTransmission(receipt);
// The provider adapter must still enforce its own final request boundary.
attempt.complete("unknown");
```

完整实现与 API 类型在 `src/dispatch`；GLM 切片展示 strict Goal envelope 与 bound dispatcher 的有限接线。`npm run example:dispatch` 仍展示旧状态机。此原型不替代 09/11 的内部依赖闭包与宿主级派发事务。
