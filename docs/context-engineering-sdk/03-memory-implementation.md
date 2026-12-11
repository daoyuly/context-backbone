# 实验性内存事件端口

`createMemoryEventStore` 实现 [03 端口设计](03-ports.md)的一条单作用域事件流。宿主提供完整 `scope`、绑定的 `access` 和 `verifyAccess`；每次读取和追加均重新验证访问。`reader` 仅暴露 `read`，`store` 额外暴露 `append`。

追加要求非空事件批次、当前 `expectedRevision` 和幂等键；同批次全部提交或全部拒绝。相同键及相同请求返回首次 revision，不同请求报 `IdempotencyConflict`。事件 revision 和 genesis 由适配器分配；事件 ID 不得重复。

读取为 `(after, until]`。省略 `until` 时在调用 `read` 时固定当前 head；未知或不属于当前流的 revision、反向区间及作用域不匹配均失败。结果深复制并冻结。取消和 deadline 会中止等待授权，不能撤销已经完成的写入。

## 与长期记忆的关系

这里的 memory 指进程内事件存储。长期记忆的事实写入、时间检索及删除传播由[长期记忆插件提案](17-long-term-memory.md)定义。事件读取为其提供一种可追踪来源。

## 限制

数据、版本和幂等记录仅存活于当前进程。每次创建独立流，不提供分支继承、跨作用域查询、持久化、状态存储、真实 ACL 或多进程事务；相同 scope 的不同实例也不共享数据。宿主授权回调负责验证主体和当前权限，示例仅演示接口，不构成生产授权。当前事件 schema 只检查信封和 JSON 结构，宿主须注册和验证业务 schema 后再使用。幂等保留期为实例生命周期，重启后不能重试未知提交。

```sh
node --test test/memory.test.js
node examples/memory-api.mjs
```
