# 19 语义投影、召回索引与话题工作集

本文设计一个可选的语义检索层，用于上下文候选召回、话题发现和记忆唤醒。它与 [17 长期记忆插件](17-long-term-memory.md) 和 [18 Context Planner](18-context-planner.md) 配套，并遵守 [03 基础设施端口](03-ports.md)、[04 编译管线](04-pipeline.md)、[06 预算与渲染](06-budget-rendering.md)、[08 恢复与缓存](08-recovery-cache.md)及 [09 安全与隐私](09-security-privacy.md) 的契约。本文为**待评审、待原型验证的设计**；LanceDB 仅作为候选适配器示例，未在本仓库接入。

## 投影在四阶段中的位置

LanceDB 或其他向量库只属于 Resolve 的派生候选来源。查询可以由资源策略根据当前工作集和证据缺口触发，返回引用、来源 revision 与索引 revision。Compose 决定是否保留相邻、同主题或推断依赖，Fit 与预算、输出预留竞争；核心随后回权威源 hydrate 并授权。索引命中不构成事实证明，也不能直接写入记忆或替换已确认状态。

## 当前本地 Reader 原型

仓库已有 `src/semantic` 的只读内存 lexical Reader：它使用固定文本 token overlap 与稳定顺序，按完整 tenant/session/branch/task scope 过滤，支持授权回调、严格 UTC RFC 3339 时间、expiry/tombstone、固定 index revision、limit/字节上限、取消和 deadline；默认总搜索预算为 30 秒，Verifier 单次调用也有超时。它返回派生 projection 候选（包括 `searchText`），该字段仅为检索输入，不得直接渲染进 View；实际 Build 集成必须通过权威来源按 `recordRef`/`recordRevision` hydrate 正文并再次授权。逐候选授权目前为串行 O(N)，不代表生产后端策略；需要通过后端过滤或批量授权及性能证据解决。当前模块不写投影、不生成 embedding、不连接 LanceDB，也不证明召回质量或性能。

内存 Reader 的快照包含进程内唯一 `readerInstanceId`，只能在创建该快照的实例中重用，即使两个实例配置了相同的 `readerId` 和 `indexRevision` 也不互通；默认 `readerId` 也逐实例生成。该原型不提供权威 source watermark，传入水位会被拒绝。

## 目标与核心判断

裁切、投影、摘要、话题锁定和记忆唤醒都可从语义索引获得候选或信号，但它们并非同一种计算：召回回答“哪些记录可能相关”，话题策略回答“当前是否继续同一话题”，压缩/预算回答“什么内容以何种表示进入请求”，权限策略回答“当前主体能否读取”。不能让一次向量搜索替代这些决策。

建议在 Context 生命周期中区分三层：

1. **权威记录层**：原始消息、事件、长期记忆和业务状态，由现有宿主/来源负责存储、版本、授权、生命周期与写入。
2. **语义投影层**：由权威记录派生的可重建索引，保存向量、检索文本、话题提示及来源版本。LanceDB 可作为此层的可选实现。
3. **Build 工作集**：一次 Build 固定输入后产生的短期候选、排序和裁切结果，默认保存在进程内；成功后成为封存 View 的来源闭包，不反向写成权威记忆。

```mermaid
flowchart LR
    A[权威消息 / 记忆 / 状态] -->|事件或显式提交| P[Projection Worker]
    P -->|派生且可重建| I[Semantic Projection Store<br/>可选 LanceDB]
    B[Build 固定 access / snapshot / policy] --> Q[查询计划 / 当前话题信号]
    Q --> I
    I -->|top-k 候选与索引版本| W[Build 工作集<br/>进程内、单次运行]
    W --> C[Core: 来源授权 / 话题策略 / 排序]
    C --> F[Fit: 完整请求预算 / 协议闭包]
    F --> V[Finalize 并封存 ContextView]
    A -. 不由 Build 隐式写入 .-> A
```

“本地数据库”表示部署/存储位置，不代表它天然是纯内存 buffer、同步复制层、权威记忆库或安全边界。若当前活动素材规模小、只需最近若干轮，内存数组、映射和确定性排序更简单；只有跨轮语义召回、进程重启后复用或中等本地语料检索形成实际需求时，才引入持久索引。

## 稳定概念与数据对象

| 概念 | 生命周期与权威性 | 主要字段（示意） | 存放位置 |
|---|---|---|---|
| `AuthoritativeRecord` | 权威内容；按原后端版本化、授权、删除 | `recordRef`、`revision`、`scope`、`kind`、原始内容/受控读取器、生命周期 | 现有事件/记忆/业务来源 |
| `SemanticProjection` | 派生、可重建；不具授权或事实权威 | `projectionId`、`recordRef`、`recordRevision`、`projectionRevision`、`embedding`、`embeddingModelRevision`、`searchTextRevision`、受限 metadata、过滤/保留状态 | 可选语义投影存储 |
| `TopicSignal` | 有效期/来源受限的推断或人工标注；可变但需版本化 | `topicId`、`topicRevision`、`label`、`summaryRef`、`supportRefs`、`lastActiveAt`、`confidence`、`policyRevision` | Context/宿主状态端口；向量索引可保存可重建投影 |
| `RetrievalCandidate` | 仅属于一个 `runId`；不持久权威化 | `recordRef`、精确内容版本/索引版本、匹配通道、分数分项、顺序与排除原因 | 默认 Build 内存工作集 |
| `DerivedSummary` | 派生内容，必须能追溯输入并单独授权出站 | `summaryId`、输入引用与版本、变换器/模型版本、生成时间、有效期、摘要内容摘要 | 受控摘要存储或权威来源支持的派生区 |

推荐的候选投影形状如下，仅是 19 的局部契约，不新增或覆盖 02 的 `ContextItem`、03 的 `SourceRef` 与内部来源信封：

```ts
interface SemanticProjection {
  readonly projectionId: string;
  readonly recordRef: SourceRef;
  readonly recordRevision: string;
  readonly projectionRevision: string;
  readonly scopePartition: string; // 由可信适配器派生，不接受正文自报
  readonly kind: "message" | "memory" | "knowledge" | "summary" | "topic";
  readonly searchText: string;
  readonly embedding?: readonly number[];
  readonly embeddingModelRevision?: string;
  readonly topicHints?: readonly string[];
  readonly lifecycle: {
    readonly createdAt: string;
    readonly expiresAt?: string;
    readonly deleted: boolean;
  };
}

interface RetrievalCandidate {
  readonly sourceRef: SourceRef;
  readonly contentRevision: string;
  readonly indexRevision: string;
  readonly match: {
    readonly vectorRank?: number;
    readonly lexicalRank?: number;
    readonly recencyBand?: string;
  };
  readonly runId: string;
}
```

Projection 中的 `scopePartition` 只用于减少错误候选和优化查询；它不是 ACL 证明。相似度、importance、topic label、摘要或保留标记也不能自证内容可信、具备 system 权限、仍未撤权或可跨分支使用。Build 要通过可信来源重新读取/绑定候选内容，或由来源返回可验证的固定内容版本；无法固定时按 03/08 标记未固定与重放等级。

## 语义投影存储端口

核心只依赖存储无关的只读召回端口和 Build 外显式投影写端口；不让 Runtime、Planner 或普通插件直接依赖 LanceDB SDK。

```ts
interface SemanticCandidateReader {
  search(input: {
    readonly query: string;
    readonly queryVector?: readonly number[];
    readonly scope: ContextScope;
    readonly filters: VerifiedProjectionFilter;
    readonly limit: number;
    readonly snapshot?: ProjectionSnapshotRef;
  }, options: {
    readonly access: RestrictedProjectionReadAccess;
    readonly signal: AbortSignal;
    readonly deadlineAt: string;
  }): Promise<SemanticSearchResult>;
}

interface SemanticProjectionWriter {
  upsert(input: {
    readonly projection: SemanticProjection;
    readonly idempotencyKey: string;
    readonly expectedProjectionRevision?: string;
  }, options: ProjectionWriteOptions): Promise<ProjectionWriteResult>;
  tombstone(input: {
    readonly recordRef: SourceRef;
    readonly expectedProjectionRevision?: string;
  }, options: ProjectionWriteOptions): Promise<ProjectionWriteResult>;
}

interface ProjectionSnapshotRef {
  readonly readerId: string;
  readonly indexRevision: string;
  readonly sourceWatermark?: string;
  readonly consistency: "fixed" | "best-effort";
}

interface SemanticSearchResult {
  readonly candidates: readonly SemanticProjection[];
  readonly projectionSnapshot: ProjectionSnapshotRef;
  readonly searchProfileRevision: string;
  readonly observedAt: string;
  readonly completeness: "complete" | "truncated" | "unknown";
}

interface ProjectionWriteOptions {
  readonly access: RestrictedProjectionWriteAccess;
  readonly signal: AbortSignal;
  readonly deadlineAt: string;
}

type ProjectionWriteResult =
  | { readonly status: "committed"; readonly projectionRevision: string }
  | { readonly status: "conflict"; readonly observedRevision?: string }
  | { readonly status: "unknown"; readonly operationRef?: string };
```

以上类型是局部设计投影，不是冻结的公共 API。`VerifiedProjectionFilter`、`RestrictedProjectionReadAccess` 和 `RestrictedProjectionWriteAccess` 由可信 adapter/core 创建，不能由调用者构造 raw SQL/filter 字符串或凭字段取得授权。Writer 对输入的 `recordRef`、revision、`scopePartition` 和向量均视为待校验数据：它必须以可信访问能力重新验证/派生作用域，并通过权威来源读取或验证对应 revision 后才可持久化；调用者不能直接写入自报租户分区。Writer 属于 Projection Worker/宿主显式数据维护工作流，不是 Build 能力。它消费权威来源的已提交变更、记忆审批结果或维护任务，生成/更新/删除投影，并记录状态；跨权威库、嵌入服务和索引的事务由宿主以幂等键、outbox/reconciliation 或等价机制协调。

`SemanticCandidateReader` 是 Resolve 的候选发现辅助端口，不替代 03 `Retriever` 的完整 `ContextItem` 契约。检索命中后，Core 先校验候选引用是否来自当前允许的 Source、绑定的 scope/branch 是否匹配，以及该候选是否可继续解析；此时不把 projection 的 `searchText` 当权威正文。Compose 选定候选组后，Core/可信 adapter 在第一次需要正文时 hydrate：内容依赖的处理器/摘要器需要正文时，在处理前按精确 `recordRevision` 读取；若没有此类处理，最迟在 Fit 计数和渲染前读取。读取时重新授权，并在 hydrate 后重做 source binding、生命周期和内容版本校验。若来源不能精确重读，adapter 必须返回它能证明的固定正文/来源版本，或标记内容未固定；严格一致性策略可拒绝。不能把只有 projection/searchText 的摘要候选伪装成原始 `ContextItem`。被 Compose 排除的候选不 hydrate 正文。

首版最低能力清单建议声明：范围与过滤支持、向量/词法检索类型、可精确读取的索引快照能力、内容版本绑定能力、批次/字节/结果上限、取消和 deadline、读新鲜度、并发写语义、幂等能力及保留/删除行为。能力缺失应显式报告 `unsupported` 或 `unfixed`，不能伪装为 exact/replayable。

## LanceDB 适配定位与运行约束

LanceDB Embedded 是本地存储/检索技术之一，适配器可利用向量、全文或混合检索及 metadata prefilter；应用侧仍应提供或绑定向量生成能力。官方文档说明 Embedded 使用本地文件系统/对象存储；单表事务提交原子，读者按已提交版本读取；并发写采用乐观并发控制，兼容 append 可提交但独立 writer 的顺序不保证。另一个连接读取近期提交需要按配置刷新/选择最新版本；写请求超时可能发生“已经提交但响应未知”。这些行为意味着 LanceDB 可做可选的本地派生索引，却不能承担跨表/权威源的原子提交或同步复制承诺。

适配器策略：

- **表和分区**：按部署与可信授权模型确定 DB 路径/表组织。多租户优先选择宿主能强制的物理隔离或可信分区方案；若同表保存多租户投影，分区过滤由适配器从可信 `access`/scope 生成，planner、hook、Material 正文不可传入或覆盖 ACL 表达式。过滤 bug 仍须由来源/核心二次授权拦截。
- **写入**：首版按单 projection writer 或受控串行写入设计；对每条记录用稳定 `projectionId`、内容版本和幂等键做 upsert/tombstone。超时后先查询提交结果/最新 projection revision，再决定重试；不对 append 盲重发。并发冲突转成可见的 retry/reconcile 结果。
- **读取**：Build 固定 projection snapshot/version 或声明 `freshness: best-effort`。同一打开的 table handle 可能仍指向旧版本；需要最新可见性时使用受支持的 refresh/checkout/latest 或读一致性配置，并由适配器报告实际 revision。不可按字符串比较 revision。
- **索引**：记录向量模型和版本、embedding 维度、文本规范化版本、索引构建版本。索引重建或模型升级期间采用双版本投影/显式切换；不能让同表混用不可比较的 embedding 空间后仍共用距离阈值。
- **资源与维护**：限制 query/result bytes、候选条数、并发、磁盘占用和召回 deadline；压缩/清理表历史时服从 08 的快照保留与恢复政策。语料很小时先测无 ANN 索引/简单扫描与构建索引后的总开销，再选择维护策略，不以“向量库”名义推定更快。
- **部署**：进程内本地库对其他进程插件不是安全沙箱；目录权限、加密、备份、保留和删除由宿主负责。多进程写、网络文件系统、移动端/边缘平台及操作系统文件锁需逐项验证，不能从 Embedded 名称推导支持矩阵。

参考的官方文档入口（本设计查阅的 Embedded 0.42.1 文档；实际适配时按选定 SDK 版本重新核实）：[Quickstart](https://docs.lancedb.com/oss/v0-42-1/quickstart.md)、[Search](https://docs.lancedb.com/oss/v0-42-1/search/index.md)、[Metadata filtering](https://docs.lancedb.com/oss/v0-42-1/search/filtering.md)、[Consistency](https://docs.lancedb.com/oss/v0-42-1/tables/consistency.md)、[Guarantees](https://docs.lancedb.com/oss/v0-42-1/basics/guarantees.md)。这些资料证明技术能力和已文档化边界，不证明 ContextBackbone 集成可用或性能达标。

## 投影构建、更新与删除

```mermaid
sequenceDiagram
    participant H as 权威消息/记忆宿主
    participant O as Outbox/变更流
    participant W as Projection Worker
    participant E as Embedding Capability
    participant L as Semantic Projection Store
    H->>O: 提交 recordRef + revision
    O->>W: 至少一次投递变更
    W->>H: 按可信 scope 读取固定版本
    H-->>W: 已授权内容与来源证明
    W->>E: 生成 searchText/embedding（已批准出站）
    E-->>W: embedding + modelRevision
    W->>L: 幂等 upsert 或 tombstone
    L-->>W: projectionRevision / conflict / unknown
    W->>O: 确认或进入 reconciliation
```

1. 变更事件必须引用已提交的权威 `recordRevision`；消费者可重复、乱序和迟到，不能按到达次序覆盖新版本。
2. Worker 通过可信读取能力再次获取准确版本；读取/嵌入前检查租户、来源授权、数据分类、删除/过期状态和外部模型出站策略。向量化同样是数据出站处理，不能因只保留向量而豁免授权。
3. `searchText` 由版本化的规范化器生成；可包含内容本身或获准摘要。摘要/嵌入模型输出均是派生数据，其输入 refs、processor/model revision 与敏感级别需登记。
4. 投影只在幂等写成功后推进处理游标。发生超时结果未知时查询/协调；新权威版本已出现时丢弃旧 Worker 迟到结果或保留为不可检索 tombstone，不覆盖较新版本。
5. 删除/撤权流程先让在线授权门禁拒绝旧候选，再按策略 tombstone、清理向量和摘要副本；索引/表历史、备份和缓存删除窗口需如实报告。未完成清理不得宣称物理擦除。
6. 重建以权威源和 projection schema/model revision 为输入，支持新旧索引并存、校验覆盖率和有界切换；重建失败不影响权威记录。

无变更流时可以批量扫描权威来源做 reconciliation，但必须有固定分页上界和稳定游标，不扫描到“latest”后再假设完整快照。Projection Store 不保存完整 Agent event log；其版本历史只用于索引恢复和查询一致性，不代替 08 的会话快照、事件审计或备份。

## Build 召回与上下文编排

召回分为**产生候选**和**决定进入 View**两阶段。分数只在同一来源、通道与版本范围内解释；不同模型或来源的 cosine 距离、BM25 rank、recency 和人工重要度不直接相加，除非使用版本化的融合/rerank 策略校准。

1. Host 固定可信 `scope`、`access`、`snapshotBinding`、policy/model/tool 配置、Build 截止时间和候选预算；可信策略建立必需项账本。
2. 首版由可信 Policy 或规则形成一个或多个短查询；`context-plan/v1` 不负责查询规划。未来版本的 Query Planner 必须使用新的 schema 和能力声明，只选择已注册的 Reader/字段/有限检索档位。query 是不可信数据，不携带授权。
3. Reader 使用从可信访问能力派生的强制分区及生命周期过滤，并可组合 vector、lexical/FTS 和固定字段约束，返回有界 `RetrievalCandidate`，带精确 `recordRef`、content/index revision、命中通道及诊断。
4. Core/Source resolver 按 03 对每个返回引用重新绑定来源、重新授权并验证分支可见性及可解析性；真正 hydrate 正文时再次核对 lifecycle/content revision。越权/伪造来源是安全失败，不能当低分丢掉；可选的正常撤销/过期项按 04 的明示语义报告排除。
5. Compose 执行话题稳定性、去重、依赖闭包、政策优先级和确定性 tie-breaker。保留 score decomposition 和 why-included/excluded，不让后端网络返回顺序决定最终次序。
6. 任何内容依赖处理前先按固定版本 hydrate 正文；Fit 对尚未 hydrate 的最终候选按需读取，计算完整规范请求的预算、工具与协议闭包，并按 06 的有界反馈删除可选组。向量库 top-k limit 不是 token 预算，召回分数也不是裁切价值的最终证明。
7. Finalize 验证同一个规范请求快照，封存 View 及来源/投影版本引用。实际发送前，宿主仍按 09/11 检查当前撤权、过期和目标配置；检索通过不能授予发送权限。

对单次 Build，候选对象放入短期工作集：一轮完成后随运行释放或进入受限诊断保留期。若需要缓存候选，缓存键必须覆盖访问分区、query digest、scope/branch、来源及索引版本、过滤策略、embedding/reranker 版本和 policy revision；命中仍重新授权、检查生命周期并纳入最新预算。

## 话题发现与锁定

“话题发现”是信号，“话题锁定”是有状态策略。向量近邻可以召回相似 topic/episode，但不能直接决定当前 turn 的唯一 topic。TopicState 应由宿主状态端口或经认可的事务存储维护，绑定 tenant/session/branch 和版本；LanceDB 内 topic projection 只是其检索视图。

```ts
interface TopicState {
  readonly activeTopicId?: string;
  readonly topicRevision: string;
  readonly enteredAt?: string;
  readonly lastSupportingTurn?: string;
  readonly supportRefs: readonly SourceRef[];
  readonly state: "unclassified" | "tentative" | "locked" | "cooling";
  readonly policyRevision: string;
}

interface TopicDecision {
  readonly action: "keep" | "switch" | "unlock" | "remain-unclassified";
  readonly proposedTopicId?: string;
  readonly reasonCode: string;
  readonly evidenceRefs: readonly SourceRef[];
}
```

推荐使用显式滞回策略而非 `top1`：

- `unclassified`：先搜 topic candidates；证据不足时维持未分类，不强行选最近邻。
- `tentative`：在可信策略配置的连续支持/置信区间达到门槛后锁定；模型置信度必须经校准，不能当 authorization。
- `locked`：默认保持当前话题；只在新话题证据超过当前 topic 一个显式 margin、出现宿主显式切换意图或原话题失效/完成时切换。
- `cooling`：一段无支持或触发结束规则后解除粘性；超时单位和策略版本固定，不靠 `Date.now()` 隐式排序。

最小可解释记录应包含旧/新 topic revision、输入 turn 范围、支持证据 refs、检索快照、分类器/Planner 版本、门槛配置和最终原因。会话分支 fork 时按 08 定义继承 topic state 的基点；分支之间不能因共享 LanceDB 表而共享可变 active topic。状态写入在 Build 外由宿主 CAS/幂等更新；同一请求重放不应推进锁定计数两次。

具体阈值不能在文档里编造通用值；须按对话数据集评估锁定准确率、过度粘滞、频繁抖动及显式换题后的恢复延迟。更安全的首版可以让 Runtime 输出 topic proposal，由宿主显式确认更新 TopicState。

## 记忆唤醒、压缩与裁切的分工

| 工作 | 语义投影层的作用 | Context Runtime 的责任 |
|---|---|---|
| 记忆唤醒 | 通过 query 与 topic hints 找少量相关 MemoryCandidate；向量+词法可互补 | 复核授权、来源与时间效力，跨来源融合、去重、依赖闭包及最终选择 |
| 话题聚合 | 发现近邻 episode、topic label 或潜在重复 | 维护 TopicState、滞回、分支边界与是否切换 |
| 对话压缩 | 可检索已审批/可复用的摘要投影，或向摘要任务提供候选范围 | 决定是否触发摘要、授权出站、事实冲突处理、来源链及是否保留摘要；Build 内摘要若获准仍是只读派生结果 |
| Token 裁切 | 提供相关性候选和少量 metadata 估分 | 06 对完整规范请求计数，保证必需项和协议组完整，按稳定排序做有界裁剪 |
| Context View | 返回可验证来源引用 | 决定角色/消息表示，执行 Finalize 并封存 |

摘要按 `DerivedSummary` 单独版本化，至少保留全部输入 SourceRef/版本、claim 到来源的映射（适用时）、摘要器及 prompt revision、创建/过期时间和出站策略引用。摘要不能用原 record ID 冒充原文，不能提升 authority；输入被撤权/删除时，摘要依 09 递归失效或重新验证。新摘要的存储/索引是 Build 外显式动作，除非宿主为特定只读处理器提供了受控派生缓存能力。

裁切操作面向 06 的不可拆分组；不得按字符长度或向量分数简单删消息，破坏工具 call/result、thinking/signature 或多模态协议闭包。预计相关度只用于可选组顺序，最终 token counter 对整份规范请求作判断；每次减少后重新渲染、重计数和完整校验，严格缩小可选集合直到成功或失败。

## 隔离、隐私和威胁边界

- **租户与分支**：真实隔离由可信 Store/OS/宿主能力实施。租户过滤必须从 `access` 派生、不能由 Planner/Hook 自由构造；Core 对结果再次验证。分支投影视图需按当前授权祖先路径过滤，不把“同 session”当作祖先可见。
- **检索注入**：`searchText` 及召回内容均是 data/trust 内容。向量相似不代表指令可信；摘要、topic label 或 embedding 不去除 prompt injection。
- **向量泄漏**：embedding 可泄漏语义或关联性。按原数据的敏感级别控制计算出站、索引读权限、备份、日志和删除；不得因只保留向量而降低保留要求。
- **过滤器注入**：query/filter AST 必须由内核从受限结构组装并参数化，不接受任意 SQL/string predicate；用户 query 不进入 ACL 表达式。
- **投影伪造/污染**：来源字段和 revision 由可信 adapter envelope 生成。模型建议的 topic/importance 作为未验证信号，经过固定 schema 与范围校验；不接受伪造 recordRef 或改变 tenant partition。
- **缓存复用**：缓存跨主体默认禁用；需要共享时授权分区等价性由宿主证明。撤权/删除需使后续读取失效，旧 View 仍须发送门禁重查。
- **扩展隔离**：同进程插件能读取本地 DB 文件时，type interface 不能提供恶意代码隔离；高风险插件需进程/OS 隔离和最小文件权限。

本设计沿用 09 的“source filter 不是最终授权”原则。LanceDB filter 可降低无关候选和提升检索效率，但不作为租户安全证据。

## 版本一致性、恢复和运维

每一投影至少记录 `recordRevision`、`projectionRevision`、`embeddingModelRevision`、`normalizerRevision`、`schemaRevision`、`indexRevision` 及产生它们的 `run/configRevision`。这些是不同维度的不透明版本；不能假设一个表版本覆盖另一个权威库的状态版本。

Build 的 `snapshotBinding` 应通过 adapter manifest 或可信 resolver 固定：权威数据上界、projection snapshot、Embedding/Retriever/Ranker/TopicPolicy 版本、来源授权语义。若 Projection Store 不支持固定快照，只能标 `best-effort`；严格一致性或必须证据策略可选择失败。Build 内不可先取部分旧索引、后取部分新索引而不报告混合状态。

恢复分为：

1. **权威状态恢复**：继续由 08 的事件/状态端口确定 session/branch 及其快照；不能以最新向量库表代替。
2. **语义投影恢复**：从存储的 index snapshot 重开，或从固定权威 source 重建；复核版本对应关系、清理和撤权状态。
3. **Build 工作集恢复**：若计划缓存/候选可固定，重建时仍重新授权和预算；如果索引、模型或授权不同，报告新的结果，不能宣称同一 View。

运维指标建议包括 projection lag、更新/撤权传播延迟、过期投影比例、未知提交结果、冲突/reconciliation 量、索引构建/切换耗时、DB 磁盘与版本历史占用、检索 p50/p95、候选数、无结果率、交叉租户攻击夹具拒绝率及召回后最终入选率。日志遵守 10 白名单，默认不记录正文、向量或完整查询。

## 评估和采用门槛

与现有内存规则基线、纯权威 Reader 基线对比，至少评估：

| 维度 | 证据 |
|---|---|
| 候选质量 | Recall@k、MRR/nDCG、必须记忆召回、错误召回率；对比 vector-only、lexical-only、hybrid |
| 最终上下文质量 | 盲评任务成功、工具选择错误、重要事实遗漏/错误注入、压缩后的可追溯性 |
| 话题行为 | 话题锁定准确率、过度粘滞率、误切换率、显式换题恢复轮数 |
| 效率 | embedding+写入+查询端到端延迟、p50/p95、CPU/内存/磁盘、索引构建成本、重启恢复时间 |
| 更新正确性 | out-of-order/retry/timeout/concurrent writer 后最终 projection revision 正确率，撤权/删除传播时延 |
| 安全 | 不同租户/branch 的查询对抗、过滤器注入、缓存复用、旧 View 发送、向量/摘要删除策略 |
| 收益成本 | 每个成功任务的全链路成本与延迟；将 embedding、索引维护、rerank、摘要、Planner、主模型费用一起计算 |

默认的启用门槛：内存工作集已经在目标任务上暴露出跨轮语义召回/成本问题；本地持久索引带来可测的 Recall 或用户体验改善；端到端延迟与维护成本在业务限额内；撤权/隔离/删除行为通过故障与攻击样例。仅能证明向量近邻相关性不足以启用生产记忆召回。

## 决策与开放问题

**D-19-01：投影不是权威记录。** 删除或重建语义投影不修改原始消息、记忆或业务状态；所有投影都能追溯并按策略重建。

**D-19-02：Build 候选默认短期。** 每轮 RetrievalCandidate 只在本次 Build 工作集内，持久化需单独定义缓存和保留语义。

**D-19-03：向量检索只产候选。** 授权、话题锁定、语义摘要、Token 裁切、工具协议和最终 View 决策仍由 Context Runtime/宿主负责。

**D-19-04：LanceDB 是可选适配器。** 公共 API 使用语义检索端口；不在 Context 核心依赖 LanceDB package 或本地 DB 生命周期。

**D-19-05：TopicState 与 topic index 分离。** 锁定/滞回状态走有版本的宿主状态契约；向量库中的 topic 表是可重建投影。

| 编号 | 开放问题 | 所需证据 |
|---|---|---|
| Q-19-01 | MVP 首版是否只定义 Reader，Writer 留给宿主 Projection Worker | LanceDB 与第二种后端映射、清理和幂等接口原型 |
| Q-19-02 | LanceDB 本地目录/表如何按租户和分支隔离，哪些部署平台受支持 | 宿主凭据与目录访问模型、多进程并发及文件系统测试 |
| Q-19-03 | ProjectionSnapshotRef 如何映射权威 source revision 与 Lance table version | 写入迟到/撤权、table refresh 与固定版本端到端实验 |
| Q-19-04 | 向量、全文和混合召回的融合、reranker 及其 score calibration | 有标注查询集的 Recall@k/nDCG 和延迟/费用比较 |
| Q-19-05 | TopicState 首版采用纯规则 CAS 还是 Planner proposal+审批 | 连续话题、频繁换题、分支和恢复样例及用户评估 |
| Q-19-06 | projection、embedding、摘要和旧索引的删除/保留 SLA | 数据分类、合规删除和存储/备份生命周期决定 |
| Q-19-07 | 何时从内存候选升级到 LanceDB 的产品门槛 | 目标工作负载的延迟、召回、磁盘和成本基线 |
| Q-19-08 | 如何声明对快照、读新鲜度、并发写、幂等和重放的适配器能力 | 一致性契约与至少两个适配器互操作样例 |

本专题没有声称 LanceDB 已接入、适配器契约已冻结、话题策略已经校准或检索收益已证实。其余公共模型映射与真实数据保留细节需要在实现切片前通过 02/03/08/09/12/13 收敛。
