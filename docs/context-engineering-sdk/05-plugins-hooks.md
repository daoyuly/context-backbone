# 05 插件、类型化钩子与阶段扩展

对应原文第 8 节，依赖 [02 公共模型](02-data-model.md)、[03 端口](03-ports.md)和 [04 管线](04-pipeline.md)。以下类型、注册方式及行为全部为设计提案，未实现或运行验证。插件协议不能替代进程隔离，也不能证明插件生成的事实正确。

## 目标与权限边界

宿主可以通过插件接入来源、检索器、处理器、策略和自定义阶段，同时由核心保留强制检查。插件不持有可改写的 Manager、内部 CandidateEnvelope、RequiredObligation 账本或授权凭据。接口优先组合；可选基类只提供代码复用。

**D-05-01：钩子提交变更，核心验证后应用。** 处理器接收本次阶段的隔离只读投影，不直接修改运行对象。Readonly 只是 TypeScript 约束；实现需复制、限制对象形状并阻断共享可变引用。进程内恶意代码仍可能直接访问宿主资源，安全边界见 [09](09-security-privacy.md)。

| 扩展形态 | 可改变编译 | 能否处理失败 |
|---|---|---|
| 修改钩子 | 返回该事件允许的变更或受限阶段控制 | 只有预声明失败策略，不可吞安全错误 |
| 阶段实现 | 返回声明的阶段结果 | 仍经过核心检查和超时控制 |
| 观察者 | 否，只接收通知副本 | 故障仅记录遥测投递失败 |
| 宿主策略 | 通过可信配置分配权限与等价表示 | 变更策略版本并重新编译，不在钩子中临时授权 |

## 类型化事件与返回值

下列类型是插件协议提案；引用的 ContextItem、Diagnostic 等来自 02，CandidateView 来自 04。`StageResult` 为对应阶段结果的泛型参数，不能用 unknown 或任意对象绕过注册时的阶段 schema。

```ts
interface HandlerContext {
  readonly runId: string;
  readonly stage: string;
  readonly attemptId: string;
  readonly pass: number;
  readonly signal: AbortSignal;
  readonly deadlineAt: string;
}
interface HookEvent {
  readonly configurationRevision: string;
  readonly scope: ContextScope;
  readonly snapshot: SnapshotRef;
  readonly candidates: readonly CandidateView[];
}
interface PipelineHandler<Event, Change> {
  (event: Readonly<Event>, context: HandlerContext):
    Promise<Change | void> | Change | void;
}
type StageDecision<Result> =
  | { readonly action: "continue" }
  | { readonly action: "skip"; readonly reason: string }
  | { readonly action: "replace"; readonly result: Result; readonly reason: string }
  | { readonly action: "abort"; readonly reason: string };
interface RemoveItem {
  readonly id: string;
  readonly reason: string;
}
interface CollectChanges {
  readonly add?: readonly ContextItem[];
  readonly remove?: readonly RemoveItem[];
}
interface RetrieveChanges {
  readonly query?: string;
  readonly limit?: number;
  readonly filters?: JsonObject;
}
interface SelectChanges {
  readonly keepIds?: readonly string[];
  readonly orderedIds?: readonly string[];
}
interface ProcessChange {
  readonly inputItemIds: readonly string[];
  readonly outputs: readonly ContextItem[];
  readonly reason: string;
}
interface ProcessChanges { readonly transformations: readonly ProcessChange[] }
interface BudgetChanges { readonly removeGroupIds: readonly string[] }
interface RenderChanges {
  readonly messages?: readonly ModelMessage[];
}
interface PostValidationChanges {
  readonly diagnostics?: readonly Diagnostic[];
  readonly metadata?: JsonObject;
}
interface CompileBeforeChanges { readonly query?: string }
interface CollectBeforeChanges { readonly keepSourceIds: readonly string[] }
interface RetrieveAfterChanges {
  readonly add?: readonly RetrievalResult[];
  readonly remove?: readonly RemoveItem[];
}
interface ProcessBeforeChanges {
  readonly keepProcessorIds?: readonly string[];
  readonly parameters?: JsonObject;
}
interface RenderBeforeChanges { readonly parameters: JsonObject }
interface ValidateBeforeChanges { readonly diagnostics: readonly Diagnostic[] }
interface RetrieveBeforeEvent extends HookEvent {
  readonly query: string;
  readonly limit: number;
  readonly filters: JsonObject;
}
interface RenderAfterEvent extends HookEvent {
  readonly messages: readonly ModelMessage[];
  readonly tools: readonly ToolDefinition[];
  readonly model: ModelTarget;
}
```

`HookEvent` 是共同字段投影，不代表每个事件都暴露全部候选。具体事件以以下矩阵为准：没有收集结果时 candidates 为空；每类快照仅包含对应事件需要的数据，省略内容的事件不因为通用类型而补发内容。query、阶段参数、规范消息等字段分别由命名事件类型扩展，注册时不能接受事件名与返回类型错配。

例如 `RetrieveBeforeEvent` 包含本次 query、limit、已生效业务 filters 和可见候选；它不暴露 grantRefs 或可改写的 authorizedRangeRef。`RenderAfterEvent` 额外包含规范 messages、tools 和 model 的只读副本，但不包含可供插件伪造的内部来源绑定。

## 钩子权限与重查矩阵

**D-05-02：事件名决定可改字段，运行时再检查同一 schema。** 每个返回值均限制字段、数量和字节数；未知字段直接 HookFailed，不采用“忽略未知字段后继续”。表中的检查均由核心执行，不能由钩子返回“已验证”替代。

| 事件 | 输入快照 | 允许返回的变更 | 必须重查 |
|---|---|---|---|
| compile.before | 固定请求的安全投影、初始 query | 调整 query；continue/abort | 查询长度及权限不变；所有固定字段禁止修改 |
| collect.before | 已注册来源 ID、读取范围描述 | 在宿主批准的可选来源中收窄来源集合；continue/abort | 必需来源不能移除、版本上界与能力绑定不变 |
| collect.after | 已收集 CandidateView | CollectChanges | 新项来源/结构/权限/生命周期；删除后的必需账本和调用组 |
| retrieve.before | 查询、limit、filters、候选 | RetrieveChanges；continue/skip/replace/abort | ACL 独立保留、过滤交集、结果上限；替换结果仍走来源门禁 |
| retrieve.after | 标准化检索结果及依赖引用 | 添加已声明来源的 RetrievalResult 或移除结果 ID | 数据源绑定、重新 normalize、外部版本、必需证据 |
| select.before | 有效候选、只读必需项 ID | SelectChanges；continue/skip/replace/abort | ID 成员关系、稳定顺序、工具组闭包与义务 |
| select.after | 已选择有序候选组 | SelectChanges | 同上；不得重新引入已拒绝或未知候选 |
| process.before | 已选候选、处理器 ID 和参数投影 | 收窄可选处理器与其预声明参数；continue/skip/replace/abort | 必需处理器、参数 schema、数据出站授权和输入义务 |
| process.after | 变换结果与来源链投影 | ProcessChanges | 新 ID、完整输入来源、权限不提升、生命周期不延长、义务与工具组 |
| budget.before | 候选组、模型、工具、预算限额 | BudgetChanges；continue/abort | 组成员、必需闭包、限额不可放宽；计数重新计算 |
| budget.after | 暂定保留组与估算报告 | BudgetChanges | 只减少非必需组；报告由核心重算，不能自报 tokens |
| render.before | 保留组、模型、工具及渲染配置 | 在预授权渲染参数内调整；continue/replace/abort | 来源映射、模型能力、角色权限、工具范围与整体计数 |
| render.after | 规范消息、冻结工具与映射 | RenderChanges，仅消息变更 | 所有消息来源与权限、必需项、完整计数及协议；工具集合不可变 |
| validate.before | 待验证规范包的只读投影 | 追加受控诊断；continue/abort | 核心始终执行完整 validate；不能替换校验器或结果 |
| validate.after | 已通过检查的只读结果投影 | PostValidationChanges | 白名单/大小/无内容泄漏；不得改任何已验证字段 |
| compile.after | 加入受控诊断后的只读结果投影 | PostValidationChanges | 同上；后续 seal 仍检查取消和期限 |

候选新增引用的宿主来源必须已注册且可验证；由核心建立 04 的内部信封。插件返回 sourceBindingRef、authorizationDecisionRef 或 required=false 不能更改权限或核销账本。必需项只能由预授权有效等价表示满足；临时豁免需宿主改变策略后重新编译。

retrieve.before 的 query 可重写，但查询只能在原授权数据集合内运行；limit 必须落在配置范围且不高于本次生效上限。filters 是追加的收窄谓词，与前序业务条件和不可修改的 ACL 取交集；不能通过替换数组、空对象或 OR 表达式删除旧限制。后续钩子不能放宽前序钩子的收窄结果；无法证明过滤语义为收窄时拒绝。

## 注册、依赖与配置冻结

```ts
interface HookRegistration {
  readonly id: string;
  readonly priority: number;
  readonly after?: readonly string[]; // 同一阶段的前置 hook ID
  readonly timeoutMs: number;
  readonly failurePolicy?: "abort" | "ignore";
}
interface ContextPlugin {
  readonly id: string;
  readonly version: string;
  readonly requires?: readonly string[];
  setup(registry: PluginRegistry): void;
}
interface HookContract<Event, Change> {
  readonly event: string;
  readonly validateEvent: (input: unknown) => input is Event;
  readonly validateChange: (input: unknown) => input is Change;
}
interface PluginRegistry {
  on<Event, Change>(contract: HookContract<Event, Change>,
    registration: HookRegistration,
    handler: PipelineHandler<Event, Change>): void;
}
```

`HookContract` 由核心导出并在注册时按对象身份/注册表绑定到事件 schema，插件不能自造同名 contract 授予新权限。unknown 只作为运行时解析入口，验证后才能进入具名类型。注册来源、检索器、处理器和自定义阶段的 registry 方法具有相同的受控注册原则，这里展示钩子的局部投影。

**D-05-03：setup 只构建配置，不执行编译。** 宿主先验证插件 ID 唯一、version 非空、requires 对应已安装插件，再按依赖拓扑调用同步 setup。依赖列表表达插件 ID，具体兼容版本由宿主锁文件/配置清单确定，不能仅凭存在同名插件就假定版本兼容。

hook id 在 Engine 配置内全局唯一，建议 `pluginId/hookName`。priority 为有界整数，timeoutMs 为正数；注册时省略失败策略即采用 abort，规范化配置记录最终策略。registry 在 setup 完成后冻结，迟到注册、重复 ID、未知核心事件、缺失依赖和环均为 ConfigurationError。热更新生成新配置版本和新 Engine 配置快照，不改变正在运行的钩子集合。

每个阶段先按声明的依赖和宿主显式配置建立有向无环图。同一批已就绪 hook 按 priority 降序、稳定 ID 升序执行，依赖关系优先。对同一非交换字段的多个写入，需要显式先后关系或唯一写入方；仅凭排序不能取得覆盖权。缺失依赖、环或已知独占槽冲突在配置时拒绝；运行时才可判定的冲突使该次构建失败。setup 失败时丢弃整份待生效配置。

## 阶段控制、自定义阶段与冲突

**D-05-04：阶段控制只在对应 before 点开放。** return void 和 continue 不改变输入；skip/replace/abort 必须提供受控 reasonCode，任意异常文本不进入默认诊断。返回字段变更与 StageDecision 二选一，不能在同一响应中同时要求 replace 和 patch。

skip 只用于宿主预声明可选的检索、去重或摘要处理。retrieve.skip 产生有来源记录的空检索增量；select.skip 透传已检查输入且仍构建工具组；process.skip 透传原文。必需证据或强制处理器使 skip 非法。initialize、normalize、budget、validate、seal 不可跳过，compile 本身不可替换。

replace 的 result 绑定具体阶段 schema：retrieve 使用 `readonly RetrievalResult[]`，select/process 使用带来源输入 ID 的候选结果，render 使用 messages/tools/model 的规范输出投影。宿主可信策略只能在首次进入 budget 前收窄预授权工具，随后冻结实际集合及定义和顺序；替换 renderer 必须返回与冻结 tools/model 完全一致的配置，不能增删工具或改 schema。render.after 只接受消息变更，旧提案的 keepToolNames 不属于允许字段。核心重新构造来源与权限绑定，不能相信替换结果中的自报检查标志。

自定义阶段声明唯一 stage ID、输入输出 schema、依赖阶段、允许位置、资源限制和确定性说明。启动时检查依赖 DAG，并验证所有从初始化到成功返回的路径都经过核心 normalize、最终 validate 和 seal；新增候选后必须经过对应门禁。最终 validate 之后仅允许诊断追加，不允许另插会修改消息的阶段。阶段没有对任意模型/工具的默认执行能力。

一个 hook 的整批变更在隔离暂存区解析、验证，全部通过才应用；失败不留下半批新增或删除。后续 hook 接收上一批已验证结果及新的 attempt 状态，不能读到尚未验证的变更。

| 冲突 | 确定行为 |
|---|---|
| query 等允许覆盖的标量被多钩子改写 | 有显式依赖时按已验证值继续，否则拒绝冲突并记录写入方；交换注册顺序不能改变结果 |
| 新增同 ID、同已验证来源绑定、同规范内容及全部安全/生命周期/必需约束 | 显式去重并记录重复观察，不能凭相同文本合并不同来源身份 |
| 新增同 ID 但内容、来源绑定或约束不同 | StageFailed，不能 last-write-wins 或把两种来源身份合为一项 |
| 删除不存在 ID、排序含未知 ID 或重复 ID | HookFailed，定位 hook 和动作 |
| 同批删除并新增同 ID | 拒绝；替换使用新 ID 和变换输入关联 |
| 删除 required 项或拆开工具调用组 | RequiredItemViolation / ProtocolViolation，不适用 ignore |
| 后续钩子恢复已排除组或放宽权限过滤 | 拒绝；权限失败不得当普通字段覆盖 |

稳定排序和 ID 冲突不能解决事实冲突；两条不同 ID 的矛盾事实由 07 的策略处理，不能以 hook 优先级自动判定哪条事实真实。

## 失败、取消与后置钩子

每次 handler 调用使用唯一 attemptId、子 AbortSignal 与截止时间，超时先中止子信号；父取消或总 deadline 始终终止整个运行。Promise.race 只能放弃等待，不会停止进程内工作；迟到返回进入封闭暂存区，不再修改任何运行数据。

**D-05-05：ignore 只适用于预先证明非关键的处理器异常。** 宿主启动时声明该钩子不承担权限、必需项、协议或必要计数决策，失败时回退到调用前的已验证输入并追加降级诊断。授权失败、非法变更、生命周期必需项失败、资源上限、最终验证失败均不能忽略。先校验返回的变更再遇到安全错误，不得伪装成“普通钩子异常”降级。

validate.after/compile.after 追加的 Diagnostic 限制为已注册插件命名空间、info/warning 和白名单 reasonCode，不允许伪造核心通过/拒绝决定。metadata 使用宿主预注册的字段 schema，只允许受限 JSON 值、数量和长度，不接受消息、授权、预算、来源图、reproducibility、凭据或共享对象引用。

02 当前 CompileResult 未定义 metadata 字段，因此这些非安全注释默认存于与 runId 关联的观测侧记录，不偷偷增加公共结果字段；诊断按 02 已有字段追加。若未来希望持久化注释，须经 02/10/14 明确 schema 和兼容演进。注释不参与授权、缓存判定、预算或业务完成状态。

后置钩子返回非法字段始终 HookFailed，不适用 ignore；普通超时或处理器异常按其预声明策略处理，默认在 seal 前失败。不能拿“最终校验曾通过”当作可返回半成品的理由。允许 ignore 的后置非关键钩子也必须回退整批追加；不得修改已验证请求。seal 后才发 compile.completed，观察者失败不改其成功终态。

## 观察事件与扩展辅助

观察通知包括 compile.started、candidate.collected、item.excluded、budget.applied、compile.completed、compile.failed 及 stage.failed。通知只带 runId、最小化作用域/版本、阶段、计数、插件 ID 和安全原因，不默认包含候选正文、query、消息原文、凭据或完整权限范围；敏感标识的处理见 [10](10-observability.md)。

**D-05-06：观察者可并行，但不参与编译事务。** 通知带递增的运行内序号与唯一投递 ID，消费者不能从并行到达顺序推导阶段顺序。不承诺跨服务恰好一次；重试投递由宿主定义并去重，队列必须有容量和超时上限。stage.failed 仅记录已经确定的失败，不接受返回值，不因观察者成功或抛错而恢复阶段。

观察者故障通过独立的遥测投递状态报告，避免递归触发同一个故障观察者。compile.completed 的投递失败不得修改封存结果中的 diagnostics；seal 前能记录的降级诊断与 seal 后独立投递失败分开。若宿主要求业务审计先持久化才能执行，应在宿主发送门禁实施该策略，不能悄悄把普通观察者变成安全审批器。

可选 BaseRetriever 可以复用参数解析、取消转发和指标包装；BaseProcessor 可复用变换来源关联。两者都不替子类批准权限，不暴露核心账本，不要求用户继承。直接实现 03 的 Retriever 或声明的 Processor 接口同样可注册。

以下为未执行的注册示意；`retrieveBeforeContract` 是核心提供的 `HookContract<RetrieveBeforeEvent, RetrieveChanges>`，`registry` 来自 setup，不是既有 pi API。

```ts
registry.on(retrieveBeforeContract, {
  id: "auth-evidence/narrow-query", priority: 10,
  timeoutMs: 500, failurePolicy: "abort",
}, (event) => ({
  query: `${event.query} authentication`,
  limit: Math.min(event.limit, 20),
}));
```

## 验收方案与开放问题（均未执行）

| 场景 | 后续原型应采集的证据 |
|---|---|
| 两个不同优先级及两个同优先级钩子 | 颠倒注册顺序仍得到相同视图或相同冲突；显式依赖者看到已验证结果 |
| 批次前半合法、后半跨租户 | 整批未应用，安全失败不可 ignore |
| 删除 required、伪造来源信封、OR 放宽检索条件 | 核心拒绝，账本/ACL 未改变 |
| 自定义阶段绕过最终检查或在检查后改消息 | 配置或执行失败，没有成功半成品 |
| 两轮预算反馈 | pass/attempt 可追踪，渲染钩子不能重新加入已移除组 |
| hook 超时后仍修改自己的输入或返回对象 | 后续钩子及已封存结果不受影响 |
| validate.after 返回 tokens、tools 或安全 metadata | HookFailed，不修改已通过包 |
| observer 抛错、超时、重复投递 | 编译终态不变，独立投递失败可追踪且不递归 |
| 重复插件/hook ID、依赖环、迟到注册 | ConfigurationError，不发布半配置 |

| 编号 | 当前提案与待决事项 | 所需证据与边界 |
|---|---|---|
| Q-05-01 | filters 首版只支持可证明交集的谓词子集 | 两个检索后端的过滤 AST 样例和拒绝用例，决定 schema，不能仅比较 JSON 字符串 |
| Q-05-02 | 插件版本兼容由宿主锁定，未定义完整范围表达式 | 两版插件升级/降级与依赖冲突样例，决定 14 的公共兼容策略 |
| Q-05-03 | 后置 metadata 暂为观测侧记录 | 宿主调试需求与隐私字段审阅，决定是否扩展公共持久化格式 |
| Q-05-04 | ignore 非关键证明与超时数值由宿主配置 | 故障注入确认回退不损失必需证据或安全约束，再允许相应注册 |
| Q-05-05 | 观察者投递 ID/排空生命周期尚未固定 | 宿主进程退出、队列溢出和重复投递方案，决定 drain/close 所有权及持久化需求 |
