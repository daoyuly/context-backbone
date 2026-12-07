# 编译封存与一次性派发授权原型

此模块在没有 Provider/pi 集成的前提下，提供一层结构完整性和一次性 attempt 状态原型。它只接受 core WeakSet 标记的成功 `CompileResult`，拒绝调用方结构克隆或手工拼造的对象，并把 run/output/request/access/snapshot/model 绑定交给宿主 verifier 重新检查。

`createSendGate()` 不调用网络、不执行工具、不授予权限。宿主的 `verify(binding)` 必须根据当前授权、快照、撤权状态、完整模型配置和自身来源证明作决定；单纯比对 revision 字符串只适合示例。`consume()` 返回的不透明一次性 receipt 只记录一次本地授权结果，不能单独授权实际发送；在任何不可撤回的 Provider 请求边界前，适配器必须立即重新检查当前授权、撤权、快照、模型配置、截止时间和取消状态。`beginTransmission()` 只是本地状态机，不是实际派发证明。真实 Provider 最终门禁和零派发/错误流正常收尾仍待 pi/provider 集成。

状态为 `pending → verifying → consumed → transmitting → terminal`。验证拒绝、超时、取消和 deadline 返回到 `pending`；成功消费后不可重放。并发 consume 中只有第一个验证请求进入；receipt 绑定创建它的 gate；terminal outcome 记录 completed/failed/unknown 三种结果，不推断外部副作用是否已发生。

每次验证使用独立的 `AbortSignal`；调用方取消或验证超时会中止该信号，已取消的排队验证不会启动。验证结果在消费前再次检查调用 deadline 和验证耗时；忽略取消信号的 verifier 仍可能继续后台运行，其迟到结果会被丢弃。

```js
const gate = createSendGate(outcome, { verify: hostRecheckCurrentState });
const receipt = await gate.consume({ signal, deadlineAt });
const attempt = gate.beginTransmission(receipt);
// The provider adapter must still enforce its own final request boundary.
attempt.complete("unknown");
```

完整实现与 API 类型在 `src/dispatch`；运行 `npm test` 与 `npm run example:dispatch`。该原型不解决 `goal` 的可信来源问题，也不替代 09/11 的闭包与宿主级派发事务。
