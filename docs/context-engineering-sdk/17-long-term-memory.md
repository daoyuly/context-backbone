# 17 长期记忆插件

本文将长期记忆作为顶层 Context 与 Build 扩展机制的设计实例，依赖 [02 公共数据模型](02-data-model.md)、[03 端口](03-ports.md)、[04 编译管线](04-pipeline.md)、[05 插件与钩子](05-plugins-hooks.md)、[07 生命周期与摘要](07-lifecycle-processing.md)、[08 恢复与缓存](08-recovery-cache.md)和 [09 安全与隐私](09-security-privacy.md)。接口、配置、阶段名称和验收场景均为**设计提案**，尚未实现或运行验证；示例不代表现有 SDK。公共模型和安全契约仍以 02–09 为准。可选的语义投影存储与 LanceDB 召回适配定位见 [19 语义投影](19-semantic-projection-store.md)，不会改变本篇 Reader/Extractor/Writer 的权威边界。

## 记忆怎样进入本轮工作集

例如客户曾要求使用旧地址，后来要求下次起更换地址。宿主在确认后显式写入，分别保留事实的生效时间、记录时间、来源版本与替代关系。询问“上次寄到哪里”和“下次寄到哪里”时，Reader 在同一授权边界内可返回不同版本。Compose 依据问题时间选择证据，普通相似记忆竞争剩余预算；若某次操作依赖已确认地址，宿主可把该前提声明为强制组。

LanceDB 等派生索引只提供候选引用，读取权威正文后逐项授权。删除需使索引、派生摘要与缓存及时失效，已封存 View 的发送须重新复核。长期记忆是否值得进入默认配置，以 LongMemEval 分类质量、跨进程恢复和每成功任务成本共同判定。 [投影设计](19-semantic-projection-store.md) · [对照方案](22-public-benchmark-evaluation.md)

## 目标与责任

长期记忆插件在 Build 时按当前目标读取已授权记忆，把结果作为候选内容交给核心选择、预算与渲染；Build 之外可另行提供提取建议和显式写入。插件是能力的注册与打包单位，不是事实验证器或 Agent 状态机。

| 能力 | 职责 | 权限与时机 |
|---|---|---|
| Memory Source / Reader | 检索已有记忆并提供来源和版本 | Build 的只读 Resolve 路径，需宿主授权 |
| Memory Extractor | 从固定输入提出创建、更新或删除建议 | Build 之外显式调用；模型出站需另行授权和记账 |
| Memory Writer | 在外部记忆系统执行已批准操作 | Build 之外显式提交，独立写授权 |

只读部署可以只配置 Reader；配置了 Writer 或 Extractor 也不自动授权它们。Build 不隐式写权威会话、业务状态或长期记忆。模型生成的建议、来源链和相关度都不证明事实真实或指令权限。

```mermaid
flowchart LR
    C[Context 与 Build] -->|Resolve 只读| R[Memory Reader]
    R --> M[记忆系统]
    R --> K[候选记忆]
    K --> C
    C --> V[封存的 View]
    H[宿主工作流] --> E[Extractor]
    E --> P[Memory Proposal]
    P --> A[宿主审核或可信策略]
    A --> W[Memory Writer]
    W --> M
```

## 接入体验

以下伪代码说明责任而非最终 API；`trustedAccess`、模型与存储由宿主提供。

```ts
const backbone = createContextBackbone({
  model: modelConfig,
  storage: contextStorage,
  plugins: [longTermMemory({ id: "user-memory", reader: memoryReader })],
});
const context = await backbone.open({
  access: trustedAccess, session: conversationId, branch: "main",
});
await context.add({ role: "user", content: "帮我制定本周工作计划。" });
const view = await context.build({ goal: "制定本周工作计划" });
const reply = await modelGateway.send(view); // 宿主发送前复核绑定
```

插件注册不等于所有租户有权使用来源。宿主可以默认绑定已批准来源，也可让 Context 显式接入来源声明；`context.remove("user-memory")` 仅解绑当前 Context 中的来源声明，不删除外部记忆。一次 Build 的来源选择和 limit 仅可在可信策略已授权的范围内收窄。

## 数据与能力模型

Material 是 Context 管理的来源声明；Source 是解析声明的能力；一次检索返回的记忆候选仅属于本次 Build。不要把三者和外部记忆系统的权威记录等同。以下为局部投影，权限凭据、内部候选信封和完整公共类型仍按 02、03、09 定义。

```ts
interface MemoryRecord {
  readonly id: string;
  readonly revision: string; // 存储分配的不透明版本
  readonly content: MemoryContent;
  readonly category?: string;
  readonly source: MemoryOrigin;
  readonly lifecycle: MemoryLifecycle;
  readonly createdAt: string; // UTC RFC 3339
  readonly updatedAt: string;
}
interface MemorySearchHit {
  readonly memory: MemoryRecord;
  readonly rank: number;
  readonly score?: number;
}
interface MemorySearchResult {
  readonly hits: readonly MemorySearchHit[];
  readonly contentRevision?: string;
  readonly indexRevision?: string;
  readonly observedAt: string;
}
```

source、metadata、类别、置信度和 score 是描述信息，不自证授权、事实或 system 权限。不同检索器的 score 不能直接比较；多来源融合需声明排序算法、版本及稳定决胜规则。相同文本但不同来源或权限不能仅凭文本合并。观察时间、内容版本和索引版本语义不同；时间戳不能代替提交顺序。

## Resolve 读取与 Build 编排

Reader 可适配 03 的 `Retriever`；本节名称是插件层投影，不新增绕过端口的授权方式。

```ts
interface MemoryReader {
  search(request: MemorySearchRequest, options: MemoryReadOptions):
    Promise<MemorySearchResult>;
}
interface MemorySearchRequest {
  readonly query: string;
  readonly limit: number;
  readonly filters?: MemoryFilter;
}
interface MemoryReadOptions {
  readonly scope: ContextScope;
  readonly access: RestrictedMemoryAccess; // 宿主创建的受限能力
  readonly snapshot?: MemorySnapshotRef;
  readonly signal: AbortSignal;
  readonly deadlineAt: string;
}
```

1. Build 在异步读取前固定 scope、访问上下文、快照绑定、模型、配置、开始时间、取消与期限；可信策略独立确定本轮必需义务。
2. Resolve 在已批准来源中确定查询与有限结果数；数据源将业务 filters 与已验证 ACL 取交集，不能用 filters 放宽授权。来源按绑定版本读取，返回经来源注册和结构检查的数据。
3. 核心以可信来源与读取上下文建立内部信封，并进行授权和生命周期检查。跨租户、伪造绑定或越权结果默认失败，不当作低相关度静默过滤；空结果与检索失败不同。
4. Compose 根据目标和策略排序、去重、选择，保留来源、生命周期和依赖关系；记忆默认为数据，不能因检索或摘要获得更高指令权限。多源读取可以并发，但合并顺序不得取决于网络返回先后。
5. Fit 把记忆与消息、指令、工具及模型封装一起预算；可选记忆可按策略整组移除，当前适用的必需义务不能由插件或候选自报取消。Finalize 再检查授权、来源、生命周期、义务、预算及协议并封存 View；失败不返回可发送的部分结果。
6. 宿主在实际发送前重新检查撤权、过期和版本适用性；供应商转换后的请求仍需宿主适配和复核。

指定 `indexRevision` 时必须精确读取或显式失败；不支持固定索引的适配器需声明能力并标记依赖未固定，严格一致性模式可拒绝。内容版本与索引版本分别固定及证明对应关系：写入数据库成功不表示索引已更新或立即可检索。无法固定或重新读取的内容不能宣称完全可重放。03 定义 limit、响应上限、同 ID 冲突和结果完整性契约。向量索引及 Build 工作集是派生召回设施，不是权威记忆库；其生成、更新、撤权清理、缓存及版本映射按 [19](19-semantic-projection-store.md) 的单独生命周期设计。

## 显式提取与写入

提取默认关闭。Extractor 使用固定会话、分支和事件上界提出建议，不修改记忆；宿主审核或通过可信策略决策后，Writer 才独立提交。模型提取需指定获准数据范围、模型端点、成本、超时和取消，单独记录费用。派生结果记录全部输入来源及约束，不能据此提升权限或证明语义正确。

```ts
type ProposedMemoryOperation =
  | { readonly type: "create"; readonly content: MemoryContent;
      readonly evidence: readonly SourceRef[] }
  | { readonly type: "update"; readonly id: string; readonly expectedRevision: string;
      readonly content: MemoryContent; readonly evidence: readonly SourceRef[] }
  | { readonly type: "delete"; readonly id: string; readonly expectedRevision: string;
      readonly reason: string; readonly evidence: readonly SourceRef[] };
interface MemoryProposal {
  readonly id: string;
  readonly extractionRevision: string;
  readonly inputs: readonly SourceRef[];
  readonly operations: readonly ProposedMemoryOperation[];
}
```

```ts
const proposal = await memoryExtractor.propose({
  access: trustedAccess,
  input: { session: conversationId, branch: "main", throughRevision },
});
const decisions = await memoryApproval.review(proposal);
await memoryService.commit({
  access: trustedAccess, proposalId: proposal.id, decisions, idempotencyKey,
});
```

审批决策由可信宿主绑定不可变提案内容及版本、获批准的具体操作、目标作用域和相关目标版本；提案 ID 本身不构成审批证明。提交时从可信存储解析提案，核对决策绑定并重新授权、检查输入来源是否仍可使用，再以 `expectedRevision` 对更新和删除执行条件写入。提案或审批失效、内容或目标不匹配时拒绝提交；需要更改时重新提议并审核。

Writer 应声明事务边界、幂等键命名空间及保留期、结果查询和索引更新能力。仅对声明并实现幂等能力的适配器，在其保留期内，同一键同一规范请求返回原结果，同键不同请求冲突；不支持幂等的后端不能承诺透明重试。超时或断连可导致**提交结果未知**，宿主查询操作记录或协调，不能假定未提交后盲目重发。跨记忆库、会话存储和索引的事务、补偿与副作用由宿主协调。

删除外部记忆需要单独授权和明确写操作；底层对备份、索引和派生副本的擦除能力与保留规则由适配器声明，插件不自动承诺物理擦除。

## 插件、Hook 与顺序

插件 setup 只注册能力，不执行检索或写入；依赖、ID 和配置校验通过后冻结，热更新产生新配置版本，正在运行的 Build 沿用旧配置。Reader 是可替换能力；查询和结果调整仅通过受限 Hook 返回变更，由核心逐批原子验证。以下是插件专用 Hook 的示意，是否纳入公共协议及版本协商尚待决定。

```ts
api.hooks.on(hooks.memory.retrieve.before, {
  id: "project/refine-query", priority: 10, timeoutMs: 500,
}, event => ({ query: refineQuery(event.query), limit: Math.min(event.limit, 5) }));
```

允许在授权范围内调整 query、降低 limit 或收窄业务过滤；不可修改租户、授权、快照或扩大来源范围。结果 Hook 的新增内容仍须重新绑定来源并验证授权；删除只能引用本次结果且不能解除必需义务。按 05 的顺序和冲突规则串行执行修改 Hook；相同 ID 不同内容或来源失败，不采用最后写入覆盖。观察事件只携带最小安全信息和运行内序号，默认不包含正文、完整查询或凭据；观察者故障不改变 Build 终态。强制审计由宿主可信发送门禁承担。

## 多租户、缓存和撤销

插件实例不得使用可变全局 currentTenant。宿主依据可信 access 绑定每次读取与写入；存储、检索、缓存、报告和日志均执行相应作用域及主体权限检查，Material 或插件自报的 tenantId 不是授权证明。缓存键按适配器能力至少隔离租户、授权分区、作用域、查询和过滤、来源内容/索引版本、策略与检索器版本；读取前检查当前授权，命中后重评生命周期、来源绑定及最终约束。默认不跨主体共享；共享需宿主提供可验证的等价授权分区。

删除、过期或撤权后，新 Build 不应继续使用相应记忆；发送旧 View 时复核当前权限和有效性，派生摘要还需检查所有输入来源。依赖不再可用时应如实报告重放不足，不能恢复旧权限。

## 故障、版本与报告

默认来源失败终止 Build。只有宿主预先声明该来源非关键、不承担必需义务时，普通超时或依赖故障才可回退到该来源执行前的已验证状态，并记录降级诊断；授权失败、非法返回、必需项缺失、取消和最终安全失败不可忽略。子调用接收取消信号与期限，超时后的迟到结果不得改变当前运行；进程内不合作代码需宿主隔离。

一次 Build 报告配置版本、插件与检索器版本、实际来源、可用的内容和索引版本、计数、耗时及排除/降级原因。报告访问按作用域授权，默认遥测不含正文。插件与 Core API 兼容声明、精确版本锁定及升级回退策略仍须结合 14 的开放问题验证，不能假定已有完整版本协商。

## 待执行验收与开放问题

| 场景 | 必须验证的行为 |
|---|---|
| 两租户相同查询与并发请求 | 存储、索引、缓存和报告均不串用；越权返回终止 Build |
| 空结果、超时和必需来源缺失 | 分别报告空成功、按预声明降级或失败；必需义务不消失 |
| 检索期间数据或索引更新 | 使用固定版本或如实声明未固定；数据库与索引一致性可解释 |
| 撤权、过期、删除后使用旧 View | 发送前拒绝或重新构建；派生输入同样复核 |
| 多来源分数、相同文本与 ID 冲突 | 按声明算法融合；不跨来源和授权边界错误合并 |
| 提取建议和并发更新 | 不隐式写入；版本变化导致条件写冲突 |
| 写入响应丢失或重复请求 | 按声明的幂等和查询能力区分已提交、失败、未知 |
| 解绑来源 | 后续 Build 不再读取，外部原始数据保留 |
| Hook 非法变更和超时迟到 | 整批不生效；安全错误不可忽略，迟到结果被隔离 |

| 编号 | 开放决策 | 所需证据 |
|---|---|---|
| Q-17-01 | 首版只标准化 Reader，还是同时定义可选 Writer | 两种宿主的读写权限及能力需求 |
| Q-17-02 | 提取建议的审核、失效和保留策略 | 审批绑定、撤权及删除场景 |
| Q-17-03 | Memory 专用 Hook 是否成为公开协议 | 通用 Hook 能力覆盖及兼容演进样例 |
| Q-17-04 | 不同后端快照、索引一致性及幂等的最低支持矩阵 | 至少两个不同后端的契约原型和故障场景 |

这些问题尚待收敛，本文示例不代表已有兼容性保证。
