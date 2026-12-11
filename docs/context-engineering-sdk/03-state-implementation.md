# 内存状态端口

`createMemoryStateStore` 绑定单个作用域、访问上下文和显式初始状态，分配不透明的 `initialRevision`。宿主保留 `store.save`；编译侧可只获得不含写方法的 `reader.load(scope, revision, options)`。每次读取或写入都由宿主的 `verifyAccess` 授权，返回严格的 `true` 才允许继续。

`load` 精确读取实例生命周期内的历史版本，未知版本报 `UnknownRevision`，不回退到最新值。`save` 使用 `expectedRevision` 比较并交换；重试旧版本报 `VersionConflict`，不提供幂等保证。状态必须是 `authoritative` 或带事件游标、reducer 版本的 `eventDerived`；这些标签不证明状态与事件一致。输入和返回的状态复制并冻结，拒绝访问器、稀疏数组和非 JSON 数据。取消和截止时间可中止等待授权，迟到授权结果不会提交写入。

宿主配置来源类型和标识，返回的 `StateSnapshot.source` 包含对应状态版本。来源标识本身不是可信证明，使用状态素材前仍须由宿主验证。

这是进程内原型，没有持久化、历史清理、跨事件端口事务或生产授权。宿主负责验证授权、协调事件和状态版本及限制内存增长；写入结果不确定时应由宿主协调，不能假定基础接口支持幂等。示例可运行 `node examples/state-api.mjs`，其中授权仅为演示。
## 与跨轮任务状态的关系

宿主可显式保存已确认的工作流状态或未完成承诺，并将返回的状态版本绑定到下一轮读取。模型提出的关系在确认前保留推断属性。 [工作集生命周期](07-lifecycle-processing.md)
