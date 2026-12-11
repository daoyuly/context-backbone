# 实验性 Context 外观

本切片实现 [15 顶层设计](15-context-api.md)中的受限内存消息路径。通过 `src/context/index.js` 的 `createContext` 建立绑定 scope、access 和 model 的句柄，显式 `add` 消息后调用 `build` 得到 core 的结果联合。

每次成功写入产生不透明 event revision。初始 event、state 和 policy revision 均由宿主提供，验证和使用的是同一个初始快照。`expectedRevision` 可检测并发写入冲突；同一句柄的写入串行执行。Build 在异步快照解析之前固定消息和版本，后续写入不会进入该次结果。宿主必须提供初始快照验证、写授权、快照解析、访问与模型验证和逐项授权能力；写入前重新检查访问。初始验证、写入授权和快照解析默认各有 30 秒上限，可设置 `snapshotTimeoutMs`；Build 支持取消和截止时间。超时不保证宿主回调停止，迟到结果不会更新内存状态。

当前只接受用户或助手的文本消息，不支持工具调用、外部来源、编辑、删除、分支、持久化或多进程并发。宿主需确保初始快照与内存空集合一致；state 与 policy 版本由宿主提供，内存消息不构成外部数据库的原子证明。宿主必须提供带完整分项的 `countRequest` 和 `verifyCountCapability`，两者透传给 core；示例中的固定计数器仅为合成夹具，不能计算真实 Token。结果仍是实验性编译视图，发送前还须宿主执行完整门禁。

```sh
node examples/context-api.mjs
node --test test/context.test.js
```
## 目标外观与当前实现的差距

使用现有外观时，资源策略只能通过已配置的候选选择、必需 ID 和计数能力影响文本构建。示例宿主负责把选中的轮次重建为原生工具协议组。显式修改/删除多种素材、动态 Skill、语义召回和完整成本账本属于[顶层 API 设计](15-context-api.md)。实际调用以[公开声明](../../src/context/index.d.ts)为准。
