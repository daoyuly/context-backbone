# 编译封存与一次性派发授权原型

此模块提供本地 attempt 状态机和绑定请求体的单次派发器。两者都要求 core 封存的成功结果；后者已通过示例宿主的 transport 接入 GLM。当前原型的单次性只绑定 dispatcher 实例，不能防止同一 sealed View 被多个 factory 分别包装。生产契约必须由可信 SendGateService 创建唯一 `SendGateHandle`，把 View、reservationId 和 attemptRef 注册到共享状态中。

`createSendGate()` 是历史本地状态机 API：不调用网络、不执行工具、不授予权限。新增 `createBoundDispatcher()` 要求 sealed compile result 带 `manifest.goalBinding.mode === "verified"`，并绑定 HTTPS endpoint、method、adapter revision 和固定 UTF-8 请求体 SHA-256。它在发送前调用宿主 `verify(binding, context)`，通过后只把相同请求体交给注入的 transport；调用方不能通过该 dispatcher 替换已验证请求体。Provider 调用已开始后的失败、取消或超时返回 `unknown`，不自动重试。`unknown` 不得自动回到 pending，重试必须由可信出口根据 attemptRef 查询对账状态后创建新的 attempt。

这仍不是生产发送门禁。可信适配器必须核对 CompileResult 到 Provider 请求体的映射、每个来源项/工具/系统消息、当前访问与撤权、endpoint 身份和授权；transport 必须原样发送且不重试。API 不能阻止宿主绕开它发网络请求，也不能证明宿主回调诚实或消除检查与 socket 发送之间的 TOCTOU。若要强撤权一致性，宿主需提供租约、事务或受控网络出口。

历史 `createSendGate()` 的状态为 `pending → verifying → consumed → transmitting → terminal`。验证拒绝、超时、取消和 deadline 返回到 `pending`；成功消费后不可重放。并发 consume 中只有第一个验证请求进入；receipt 绑定创建它的 gate；terminal outcome 记录 completed/failed/unknown 三种结果，不推断外部副作用是否已发生。

每次验证使用独立的 `AbortSignal`；调用方取消或验证超时会中止该信号，已取消的排队验证不会启动。验证结果在消费前再次检查调用 deadline 和验证耗时；忽略取消信号的 verifier 仍可能继续后台运行，其迟到结果会被丢弃。

```js
const gate = createSendGate(outcome, { verify: hostRecheckCurrentState });
const receipt = await gate.consume({ signal, deadlineAt });
const attempt = gate.beginTransmission(receipt);
// The provider adapter must still enforce its own final request boundary.
attempt.complete("unknown");
```

完整实现与 API 类型在 `src/dispatch`；GLM 切片展示 strict Goal envelope 与 bound dispatcher 的有限接线。`npm run example:dispatch` 仍展示旧状态机。此原型不替代 09/11 的内部依赖闭包与宿主级派发事务。
## 从 Build 到真实请求的计量

宿主把规范 View 映射成精确请求，复核消息、system、tools、模型参数与来源授权，将实际请求体绑定到 verifier 与 transport。trace 关联 Build 的估算、provider 实际 usage 和终态。未开始传输的拒绝与开始后的送达未知分开计数；后者的费用可能未知，需要保留在总账中。

## 生产发送契约

```ts
interface SendGateHandle {
  readonly handleRef: string;
  readonly runId: string;
  readonly reservationId: string;
  readonly attemptRef: string;
  readonly state: "authorized" | "transmitting" | "completed" | "failed" | "unknown";
}
```

同一 `runId` 的 View 只能由可信门禁注册一次 active attempt。普通 `createBoundDispatcher()` 继续作为本地原型，不能承担跨实例去重。生产发送、重试和送达对账必须通过共享的 `SendGateService` 或受控网络出口执行。
