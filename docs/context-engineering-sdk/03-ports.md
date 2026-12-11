# 03 基础设施端口与内存适配器

对应原文第 6 节，并细化第 12、15 节的内存原型。依赖 [01 架构](01-architecture.md)和 [02 公共数据模型](02-data-model.md)。本文全部接口及默认行为为设计提案，尚未实现或运行验证；公共类型沿用 02，不重复定义。

## 候选检索与权威读取

索引端口可以由本地词法 Reader、LanceDB 投影或远程检索提供。返回受限引用、分数、来源版本和索引版本。宿主按主体和作用域约束查询，按候选来源的精确版本读取正文并逐项授权。引用指向已撤销、缺失或被替换版本时，普通候选记录排除原因，涉及当前保留义务则走失败路径。

额外检索与初次检索共用截止时间、查询次数、候选数和费用上限。索引更新、事实写入和删除走显式写端口。示例的只读 Reader 及其能力边界见[投影设计](19-semantic-projection-store.md)。

## 目标、范围与所有权

端口把业务基础设施与编译机制分开：核心要求精确版本、隔离和可取消读取，宿主选择数据库、索引、事务和连接管理方案。内存适配器作为契约参考和固定输入原型，不提供跨进程持久化、生产可用性或分布式一致性保证。

**D-03-01：业务读能力和写能力分别注入。** `EventStore`、`StateStore` 可由同一对象实现，但 Engine 只取得新建的只读门面，不能通过向下转型取得写方法。此处“能力”约束正常插件的调用面；同进程恶意代码仍需宿主隔离。

端口实例由宿主工厂创建并绑定已验证的 `AccessContext`、`ContextScope` 和 `SnapshotBinding`。接口中显式传入的 scope 必须与绑定一致；传入 grantRefs、租户字段或 proofRef 本身不能产生访问权限。宿主验证器检查一致性证明及授权引用后才创建门面；插件不能自行调用这个可信工厂。

| 端口 | 核心编译获得 | 宿主工作流额外获得 |
|---|---|---|
| EventStore | 指定分支、固定上界的事件读取 | 带版本条件和幂等键的追加 |
| StateStore | 精确状态版本读取 | 条件保存及事务协调 |
| Retriever | 已授权范围内的检索 | 数据写入、索引维护和凭据管理 |
| TokenCounter | 完整规范请求计数 | 实际 provider 请求复核、用量校准 |

## 事件与状态信封

以下是本主题新增的端口数据提案。`JsonObject`、`ContextScope`、`SourceRef` 等类型来自 02；业务状态内容由宿主的 schema 和 reducer 解释，SDK 不预定义任务状态机。

```ts
interface EventToAppend {
  readonly id: string;
  readonly type: string;
  readonly schemaRevision: string;
  readonly occurredAt: string;
  readonly payload: JsonObject;
}
interface StoredEvent extends EventToAppend {
  readonly scope: ContextScope;
  readonly revision: string;
  readonly source: SourceRef;
}
type TaskState =
  | {
      readonly kind: "authoritative";
      readonly schemaRevision: string;
      readonly data: JsonObject;
    }
  | {
      readonly kind: "eventDerived";
      readonly schemaRevision: string;
      readonly data: JsonObject;
      readonly appliedEventCursor: string;
      readonly reducerRevision: string;
    };
interface StateSnapshot {
  readonly scope: ContextScope;
  readonly revision: string;
  readonly state: TaskState;
  readonly source: SourceRef;
}
interface PortCallOptions {
  readonly signal?: AbortSignal;
  readonly deadlineAt?: string;
}
```

**D-03-02：只有适配器分配已提交版本。** 相对原文 `append(events: StoredEvent[])`，追加输入细化为 `EventToAppend[]`，提交后才生成 `StoredEvent` 的 scope、revision 和可信来源。调用者不能通过预填存储游标选择提交位置。事件 ID 在所属分支历史内唯一；同一 ID 配不同内容是冲突，不能覆盖。

`occurredAt` 是业务时间，不承担排序或授权证明；提交顺序由存储定义。revision 是适配器命名空间内的不透明游标，核心既不做字符串排序，也不假设可相加。事件派生状态的 `appliedEventCursor` 表示已经应用的最后一个事件，空历史使用适配器声明的 genesis 游标。独立权威状态不填该字段，不假定能由事件重建。

返回值须为受支持的可序列化值，不共享底层可变对象。未知 schemaRevision 先交宿主注册的迁移/解析器；没有声明处理方式则失败，不能把未知状态当空状态继续编译。迁移若写入新状态，由宿主显式执行；compile 只使用已验证的只读解释结果并记录解释器版本。

## 事件端口与读取区间

```ts
interface EventReader {
  read(input: {
    readonly scope: ContextScope;
    readonly after?: string;
    readonly until?: string;
  }, options?: PortCallOptions): AsyncIterable<StoredEvent>;
}
interface EventStore extends EventReader {
  append(input: {
    readonly scope: ContextScope;
    readonly events: readonly EventToAppend[];
    readonly expectedRevision: string;
    readonly idempotencyKey: string;
  }, options?: PortCallOptions): Promise<{ readonly revision: string }>;
}
```

**D-03-03：read 使用 `(after, until]` 区间。** after 排他、until 包含，输出为目标分支祖先路径上的提交顺序。未提供 after 表示从该分支可见历史起点读取；未提供 until 的宿主便利调用在 `read()` 建立时固定当时 head，而非随着迭代追逐新事件。compile 必须显式提供 `snapshot.eventRevision` 作为 until。

适配器先验证两端游标属于目标分支可见路径且 after 不晚于 until。另一个 sibling 分支的游标、未知游标或被清理的历史必须报告错误，不能解释成空结果。合法 after 等于 until 返回空集合；请求 genesis 至 genesis 也返回空集合。祖先路径和 fork 基点由宿主分支适配规则定义，具体恢复见 [08](08-recovery-cache.md)。

端口返回的是目标读取作用域中的可见事件投影，`StoredEvent.scope` 与绑定的目标 scope 一致；祖先事件的原始存储身份保留在 source 中，不改写原始记录。适配器必须验证祖先成员关系和继承授权后才能建立该投影及来源绑定，不能仅把其他分支事件的 scope 改名后返回。08 的重放需使用这一已验证路径，而非自行从全库挑选事件。

一次迭代即使分页，也不能夹入 until 之后的新事件。若底层无法维持固定上界或途中丢失历史，应终止迭代而非静默截断。核心不得把部分收集成功当完整事件集；失败时关闭迭代器并丢弃本次候选输出。

## 追加、幂等与并发

**D-03-04：一批追加在单一分支存储边界内原子提交。** 空批次非法。expectedRevision 必须等于该分支当前 head；genesis 仅匹配空分支。一个批次中的顺序就是事件顺序，批次不得部分可见。无法实现此契约的后端需要宿主包装，不能宣称兼容。

幂等键的命名空间至少包含完整存储作用域和写操作类型。首个有效请求保存规范化 scope、events、expectedRevision 的摘要及返回 revision；时间戳和事件 ID 均是请求内容的一部分。原请求重试必须重用全部字段：

1. 认证、检查作用域并验证请求结构；已有幂等记录的读取也要授权。
2. 若找到相同键与相同请求摘要，返回原提交 revision，不再检查当前 head、不再追加；这样响应丢失后的重试不会因 head 已推进而错误冲突。
3. 同键不同摘要返回 `IdempotencyConflict`，包括改变 expectedRevision 的情形，不能偷偷变成新写入。
4. 没有记录时，原子检查 expectedRevision、事件 ID 和批次约束，提交事件与幂等记录；失败不留“已成功”记录。

幂等保留期限必须由适配器声明。期限外不能保证相同键去重，宿主在不确定提交结果时应查询提交记录或协调，不得盲目重发有副作用操作。存储幂等仅去重事件追加，不去重此前的模型调用、工具执行或跨存储写入。

## 状态精确读取与条件保存

```ts
interface StateReader {
  load(scope: ContextScope, revision: string,
    options?: PortCallOptions): Promise<StateSnapshot>;
}
interface StateStore extends StateReader {
  save(input: {
    readonly scope: ContextScope;
    readonly state: TaskState;
    readonly expectedRevision: string;
  }, options?: PortCallOptions): Promise<{ readonly revision: string }>;
}
```

load 必须返回指定 revision，且返回 scope、revision 与请求相符；不存在、已清理或不可读都不能回退为 latest。对无权限主体可统一隐藏“存在还是无权限”的细节，但核心必须收到失败而非空状态。save 在状态存储自身边界内执行比较并交换，生成新版本并保留适配器声明的可读历史。

**D-03-05：原文 save 没有幂等键，不承诺响应丢失后的透明重试。** 同一个 expectedRevision 提交一次后再调用应发生版本冲突。响应超时、断连或取消时，宿主不能仅凭异常判断未提交，应查询权威 head、提交关联记录或业务操作 ID 再协调。需要幂等状态写入的宿主可以扩展适配器接口，但不得把其能力假定为所有 StateStore 都有。

事件先写、状态后写时，如果第二步失败，已写事件不会由 compile 回滚。宿主可选择单库事务、outbox 加幂等消费者、事件派生状态重建，或显式补偿；策略必须关联事件 head 与状态版本。独立权威状态不能用事件重放自动“修复”。`SnapshotBinding` 的 atomic/coordinated 只有在宿主验证器确认这些版本确实对应后才有效；字符串标签不是事务证明。

## 检索契约与权限收窄

以下授权引用由核心从可信访问上下文产生，处理器只能调整 query、limit 和非授权过滤条件；不能通过替换引用扩权。

```ts
interface RetrievalRequest {
  readonly scope: ContextScope;
  readonly authorizationRevision: string;
  readonly authorizedRangeRef: string;
  readonly query: string;
  readonly limit: number;
  readonly filters: JsonObject;
  readonly indexRevision?: string;
}
interface RetrievalResult {
  readonly id: string;
  readonly item: ContextItem;
  readonly source: SourceRef;
  readonly observedAt: string;
  readonly indexRevision?: string;
  readonly score?: number;
}
interface Retriever {
  search(input: RetrievalRequest, signal: AbortSignal):
    Promise<readonly RetrievalResult[]>;
}
```

**D-03-06：授权谓词与业务过滤分开。** 数据源把已验证访问能力与请求 filters 取交集，不能让 filters 覆盖 ACL、租户、分支或授权范围。core 根据宿主注册来源和实际读取上下文建立 02 的内部候选信封；结果里的 scope、source、score 或任意 metadata 都不能自证权限。进入视图前再次执行授权，越界或伪造返回默认终止编译，不能当作普通低分结果悄悄过滤。

limit 为有界正整数，query 和 filters 受大小限制。score 仅是适配器内相关度，跨检索器不可直接比较；排序规则由 07 指定。结果数组超过限制或同一 ID 冲突属于契约失败。没有结果是合法空数组；检索失败与无结果必须区别。结果的内容来源必须与 item.source 可一致追踪，发现矛盾则拒绝。

若指定 indexRevision，后端必须读取它或显式失败；不支持固定索引时，在配置阶段声明能力并将依赖标记为非固定。观察时间、索引版本和内容版本各有含义，不能相互替代。检索内容不可固定或不可重新读取时结果为 partial；不能因返回了版本字符串就声称可重放。

## 完整规范请求计数

```ts
interface CountedRequest {
  readonly model: ModelTarget;
  readonly messages: readonly ModelMessage[];
  readonly tools: readonly ToolDefinition[];
}
interface TokenCount {
  readonly tokens: number;
  readonly accuracy: "exact" | "estimated";
  readonly counterRevision: string;
  readonly allocation: "measured" | "estimated" | "unavailable";
}
interface TokenCounter {
  countRequest(input: CountedRequest,
    options?: PortCallOptions): Promise<TokenCount>;
}
```

**D-03-07：计数入口以最终规范消息为准。** 相对原文删除独立 systemInstructions 参数，改用包含全部指令的 messages 与完整 model 配置；tools、角色封装、图片和已声明的规范请求开销均计入 input tokens，预留输出单独参与预算。指令只计一次；替换工具、修改渲染或模型能力版本后必须重新计数。

exact 仅适用于计数器声明的模型、内容和序列化规则，不自动覆盖后续 provider 转换。不能处理图片、schema 或封装的计数器应失败，或返回 estimated 并说明未覆盖因素；字符除四不是可证明上界。06 定义安全余量及最终预算判定，宿主仍需检查实际发送请求和预留输出配置。

若计数需要读取 ImageBlock.ref，必须使用本次运行绑定的授权内容解析能力，固定实际字节或版本；计数器不能凭 URL 任意联网。无法取得实际内容且只能采用占位估算时，报告 estimated，不能把引用长度作为图片的完整 token 数。

02 的 BudgetReport 四个分项为解释性分摊，整体精确不意味着分项可独立精确相加。计数器的配置清单须声明分摊方法；allocation 不可用时由预算阶段采用有标记的分摊或配置为不支持，不能把各片段独立计数之和当整体精确值。整体 tokens 必须为非负有限整数，异常值属于依赖契约失败。

## 取消、资源和错误映射

所有读调用受运行取消与总期限约束；检索的 AbortSignal 为必传，其他端口相对原文增加可选 PortCallOptions，编译门面会始终注入它。迭代器提前退出时调用 return 并释放分页句柄；连接池由宿主管理，单次 compile 不关闭共享适配器。

不合作的后端在取消后可能继续运行。核心停止接纳其结果，不允许迟到事件、检索值或计数结果修改已经失败或封存的运行。取消写调用不等于回滚：提交结果未知必须向宿主报告，不能转换为“可以安全重试”。未脱敏的底层错误、SQL、查询原文和凭据不得进入 Diagnostic。

| 端口失败类别 | 编译映射 | 宿主写入处理 |
|---|---|---|
| UnknownRevision / HistoryPruned | SnapshotUnavailable | 恢复历史或获取新快照 |
| InconsistentSnapshot / 非法祖先区间 | SnapshotConflict | 重新协调版本，不改读 latest |
| ScopeDenied / 越界检索返回 | AuthorizationDenied | 不可用宽松降级绕过 |
| UnknownSchema / InvalidResult / UnsupportedCounter | DependencyFailed | 修复适配器或配置 |
| BackendUnavailable / RateLimited | DependencyFailed | 仅按预声明读取重试/降级策略 |
| Cancelled / DeadlineExceeded | 同名编译错误 | 若为写调用，另保留提交结果未知状态 |
| VersionConflict / IdempotencyConflict | compile 不调用写端口，不能正常出现 | 明确冲突并协调，禁止覆盖 |

## 内存适配器与验收方案（均未执行）

内存包按规范化完整作用域建立独立分区，保存不可变事件数组、分支祖先引用、状态版本表和幂等记录。单租户缺省值映射专用命名空间，多租户缺租户直接拒绝；不以缺省空字符串形成共享分区。每分区提交在临界区内检查与更新，读取固定数组快照。内存指针相等或单进程提交不能证明外部适配器具备同样原子性。

内存原型可提供确定性固定结果检索器及显式 estimated 的计数器；没有官方完整 tokenizer 时不伪装 exact。记录读写调用计数和故障注入点用于后续契约实验，不能把这些计划当作本次已执行的测试。

| 场景 | 将来应采集的通过证据 |
|---|---|
| read 期间并发追加；after 等于 until | 输出不越过固定上界；相等区间为空 |
| sibling 游标、编译读取缺失 until、被清理历史 | 明确失败，不返回伪完整集合 |
| 相同追加响应丢失后重试；同键改内容 | 只提交一批且返回原 revision；不同摘要拒绝 |
| 两个写者使用相同 expectedRevision | 至多一个成功，没有部分批次 |
| load 旧状态及 save 结果未知 | 返回精确旧版本；不宣称可透明重试 save |
| 跨存储第二步失败 | compile 不补写；宿主协调后才能提供可信 binding |
| 检索过滤试图放宽租户；结果伪造来源 | 数据源与核心均拒绝，安全失败不可忽略 |
| 最终指令、长 schema、图片一起计数 | 指令只计一次，误差等级和实际覆盖范围可见 |
| 取消分页、检索或计数后仍返回结果 | 句柄释放，迟到值不进入结果，无业务写入 |

## 接口衔接与开放问题

04 使用 EventReader/StateReader 与运行绑定门面；06 使用 CountedRequest 和计数能力清单；07 处理检索排序和内容投影；08 定义分支恢复、游标及缓存；09 提供可信来源/授权验证；12 建立共享契约，14 决定适配器兼容发布。现有 pi 的文件存储不能因形状相似就直接认定满足本端口，须由 11 逐项映射能力。

| 编号 | 当前提案与待决事项 | 所需证据与决策边界 |
|---|---|---|
| Q-03-01 | genesis、游标成员验证和历史保留由适配器声明 | 内存与首个持久化后端的分支往返样例，确认不透明游标可表达祖先区间 |
| Q-03-02 | 幂等记录保留期限不设统一默认值 | 宿主最大重试窗口、存储清理和响应丢失实验，决定最低能力与过期错误语义 |
| Q-03-03 | StateStore 是否另加幂等写扩展 | 首个跨存储工作流的提交关联需求，决定独立扩展而非暗改基础 save 保证 |
| Q-03-04 | 计数分摊和后端能力清单尚未锁定序列化格式 | 至少两个 provider 与多模态样例的整体/分项计数对照，再收敛 06 的报告扩展 |
| Q-03-05 | 检索可固定索引但内容可能独立变化 | 首个检索后端的内容版本和授权撤销语义，决定 SourceRef 固定与重放证据要求 |
