# Context Engineering SDK 设计

## 1. 定位与范围

Context Engineering SDK（下称 SDK）是用于构建模型工作视图的开源库。它提供统一的数据模型、可扩展编译管线、生命周期和验证契约，让应用能够从事件、状态、检索结果和策略生成可解释的模型输入。

本文是总体设计。四个公开 Build 阶段、扩展权限和评估口径以[详细设计索引](context-engineering-sdk/README.md)为入口，概念类型用于讨论。可运行入口及参数见[Context 实现](context-engineering-sdk/15-context-implementation.md)。

SDK 不绑定数据库、消息队列、检索引擎、模型厂商或 Agent 框架。宿主应用负责提供基础设施适配器、业务状态、模型调用和工具执行环境。SDK 负责上下文编译和可观察性，不自行认定任务完成，也不提供操作系统沙箱。

## 2. 设计目标

1. **统一表达**：以一致的数据结构表达指令、状态、历史、证据和摘要。
2. **按需生成**：基于当前目标、阶段、状态版本和预算生成工作视图。
3. **可扩展**：通过接口、插件、阶段钩子和可选基类替换或扩展处理逻辑。
4. **可解释**：记录上下文项的来源、版本、变换和进入或退出原因。
5. **可恢复**：支持会话、分支、快照和事件重放，恢复后重新编译。
6. **可验证**：对授权、生命周期、预算和消息协议建立可执行契约。
7. **可移植**：以端口接入现有事件、存储、检索和模型系统。

非目标：实现通用 Agent 状态机、保证模型输出正确、实现通用安全沙箱、要求宿主迁移现有基础设施或承诺跨系统恰好一次执行。

## 3. 设计理念

**模型机制 + Context Engineering + 认知资源管理**构成产品的顶层理念。后两项共同构成 Context Harness。工程层回答哪些素材在当前租户、快照和授权下可用，资源策略回答一次推理该保留哪些前提、给输出留多少空间、是否值得再查一次。模型机制可由规则、学习排序器或小模型提供。模型输出的选择须经 Harness 验证。 [整体评审](context-engineering-sdk/25-model-harness-architecture-review.md)

### 3.1 上下文是编译结果

上下文并非事件日志的别名。一次编译读取指定版本的状态和事件，收集相关证据，经策略、选择和预算处理后生成目标模型的消息视图。编译默认只读；完成步骤、写入业务状态和调用模型由宿主显式执行。

### 3.2 事实、指令权限和信任分离

来源描述信息从哪里来；指令权限描述其能否约束模型；信任级别描述内容如何处理。工具输出或检索结果即使包含准确事实，仍可能包含恶意指令，不能自动提升为系统指令。结构化状态可能过时，摘要通过 schema 校验也不证明事实正确。

### 3.3 组合优先，继承可选

核心以端口和组合提供扩展点。插件注册来源、检索器、处理器和策略；可选抽象类只提供复用能力，不要求用户通过继承才能集成。SDK 不在全局可变状态中保存任务信息，避免并发运行互相污染。

### 3.4 可调整与可约束并存

宿主可通过管线钩子调整阶段输入和输出、替换指定阶段或终止编译。核心负责验证每次变更，并在必要边界重新执行授权、预算和协议检查；不可信插件无法自行授予更高权限。

## 4. 系统架构与责任边界

```mermaid
flowchart LR
    App[宿主应用] --> Engine[Context Engine]
    Engine --> Manager[Context Manager]
    Engine --> Pipeline[Resolve → Compose → Fit → Finalize]
    Policy[认知资源策略] --> Pipeline
    Mechanism[匹配 排序 受约束计划] --> Policy
    Plugins[插件和自定义阶段] --> Pipeline
    Pipeline --> Ports[基础设施端口]
    Ports --> ES[事件读写]
    Ports --> SS[状态和快照存储]
    Ports --> RS[检索服务]
    Ports --> TC[Token 计数]
    Pipeline --> Result[消息 来源 诊断 预算]
    Result --> App
    App --> Model[模型调用]
    App --> Tools[工具执行与权限环境]
```

| 职责 | SDK | 宿主 |
|---|---|---|
| 数据与管线 | 定义模型、阶段、扩展协议与检查 | 配置阶段并提供业务扩展 |
| 事件和状态 | 定义版本、作用域和读写契约 | 提供实现、并发控制和持久化 |
| 检索 | 定义查询、结果和授权检查点 | 提供数据源、索引及访问控制 |
| 编译 | 生成视图、来源、预算报告 | 提供调用目标和快照版本 |
| 执行 | 暴露上下文和允许动作的描述 | 调用模型和工具，执行权限与隔离 |
| 评估 | 输出诊断和可验证记录 | 提供基准数据、真实结果和评审 |

## 5. 核心数据模型

### 5.1 作用域与版本

```ts
interface ContextScope {
  tenantId?: string;
  sessionId: string;
  branchId: string;
  taskId?: string;
}

interface SnapshotRef {
  eventRevision: string;
  stateRevision: string;
  policyRevision: string;
}
```

读取和缓存都必须绑定作用域及版本。分支标识的实际含义由宿主适配器定义；事件与状态版本来自同一一致性边界，或由宿主明确标记为非原子快照。

### 5.2 上下文项

```ts
interface ContextItem {
  id: string;
  kind: "instruction" | "state" | "message" | "evidence" | "summary";
  content: ContextContent;
  source: { type: string; ref: string; revision?: string; observedAt?: string };
  authority: "system" | "developer" | "user" | "data";
  trust: "trusted" | "untrusted";
  lifecycle: {
    scope: "session" | "phase" | "step" | "call";
    phaseId?: string;
    stepId?: string;
    expiresAt?: string;
  };
  priority?: number;
  required?: boolean;
  metadata?: Record<string, unknown>;
}
```

`source` 是可追踪引用，不要求复制原始内容。`authority` 由宿主策略分配；插件不能将检索数据升级为高权限指令。消息中的工具调用与结果还需携带关联标识，作为预算裁剪和消息校验的整体处理。

### 5.3 请求与结果

```ts
interface CompileRequest {
  scope: ContextScope;
  snapshot: SnapshotRef;
  goal: string;
  phase?: string;
  step?: string;
  model: { id: string; contextWindow: number; reservedOutputTokens: number };
  systemInstructions: ContextItem[];
  tools: ToolDefinition[];
  query?: string;
}

interface CompileResult {
  messages: ModelMessage[];
  tools: ToolDefinition[];
  model: ModelTarget;
  provenance: ProvenanceRecord[];
  budget: BudgetReport;
  diagnostics: Diagnostic[];
  snapshot: SnapshotRef;
  reproducibility: "replayable" | "partial";
}
```

`ContextContent`、`ModelMessage` 和报告类型应在 API 设计阶段明确为具名联合类型。结果表示 SDK 生成的模型输入；宿主或供应商后续转换出的实际请求需要在对应边界另行观测。

## 6. 基础设施端口

```ts
interface EventStore {
  read(input: {
    scope: ContextScope;
    after?: string;
    until?: string;
  }): AsyncIterable<StoredEvent>;
  append(input: {
    scope: ContextScope;
    events: StoredEvent[];
    expectedRevision: string;
    idempotencyKey: string;
  }): Promise<{ revision: string }>;
}

interface StateStore {
  load(scope: ContextScope, revision: string): Promise<StateSnapshot>;
  save(input: {
    scope: ContextScope;
    state: TaskState;
    expectedRevision: string;
  }): Promise<{ revision: string }>;
}

interface Retriever {
  search(input: RetrievalRequest, signal: AbortSignal): Promise<RetrievalResult[]>;
}

interface TokenCounter {
  countRequest(input: {
    modelId: string;
    systemInstructions: ContextItem[];
    messages: ModelMessage[];
    tools: ToolDefinition[];
  }): Promise<{ tokens: number; accuracy: "exact" | "estimated" }>;
}
```

事件追加需要有序、幂等键和乐观并发语义。状态与事件跨存储写入时，事务、outbox 或失败后的补偿由宿主提供；SDK 不承诺跨系统恰好一次执行。写入接口供宿主管理工作流使用，`compile` 本身不调用写接口。

检索请求携带租户、分支和授权范围；访问控制在数据源检索时执行，并在内容进入工作视图前再次检查。Token 计数覆盖完整请求，并报告精确值或估算值；估算时由宿主配置安全余量并根据实际用量校准。供应商转换可能增加开销，宿主或供应商适配器应在转换后再次检查；无法精确计数时不能承诺绝不超限。

## 7. 编译管线

```mermaid
flowchart TD
    A[固定作用域与快照] --> B[收集候选项]
    B --> C[标准化和生命周期检查]
    C --> D[按授权范围检索]
    D --> E[选择 去重 处理]
    E --> F[预算分配]
    F --> G[渲染模型消息]
    G --> H[最终授权 预算 协议校验]
    H --> I[返回消息 来源和诊断]
    H -->|不满足约束| J[返回结构化错误]
```

Resolve 固定候选和保留义务，Compose 在同一作用域、快照和资源上限内组织候选，允许策略在证据有缺口时追加至多一次检索。Fit 检查完整强制组后拟合可选内容，Finalize 封存规范视图。宿主在 Dispatch 复核实际映射请求。

收集来源包括事件、结构化状态、配置和检索结果。处理阶段可以排序、去重或生成摘要，但必须保留转换来源；过期内容不进入视图，原始日志是否保留由宿主策略决定。

预算包含系统消息、工具 schema、消息和预留输出。必要项放不下时返回 `BudgetExceeded`，不能静默移除。工具调用和结果成组裁剪，并校验目标模型的消息角色及协议。最终授权、预算和协议检查是核心强制边界，插件不能跳过。

## 8. 事件、插件和管线调整

### 8.1 两种事件

| 类型 | 用途 | 是否可修改结果 |
|---|---|---|
| 管线钩子 | 在阶段前后调整输入、输出或流程 | 可以，返回受控变更 |
| 观察事件 | 记录指标、审计和调试 | 不可以 |

主要钩子包括 `compile.before`、`collect.before/after`、`retrieve.before/after`、`select.before/after`、`process.before/after`、`budget.before/after`、`render.before/after`、`validate.before/after` 和 `compile.after`。最终校验后的 `validate.after` 和 `compile.after` 只允许追加诊断和非安全元数据，不能更改消息、预算或权限决策。阶段失败产生只读的 `stage.failed` 通知；错误恢复通过显式策略处理，避免观察者悄悄吞掉错误。

观察事件包括 `compile.started`、`candidate.collected`、`item.excluded`、`budget.applied`、`compile.completed` 和 `compile.failed`。通知默认只包含运行 ID、作用域、版本、计数和原因，不包含内容原文或凭据。

### 8.2 类型化变更

```ts
interface PipelineHandler<Event, Change> {
  (event: Readonly<Event>, context: HandlerContext): Promise<Change | void> | Change | void;
}

interface CollectChanges {
  add?: ContextItem[];
  remove?: Array<{ id: string; reason: string }>;
}

interface RetrieveChanges {
  query?: string;
  limit?: number;
  filters?: Record<string, unknown>;
}
```

事件提供只读阶段输入。核心暂存一个 Hook 的整批建议，验证成功后一次应用。新增内容重新验证来源、授权和生命周期。删除当前强制组或放宽已有 ACL 的建议使构建失败。

### 8.3 阶段控制和注册

```ts
type StageDecision<Result> =
  | { action: "continue" }
  | { action: "skip"; reason: string }
  | { action: "replace"; result: Result; reason: string }
  | { action: "abort"; reason: string };

interface ContextPlugin {
  id: string;
  version: string;
  requires?: string[];
  setup(registry: PluginRegistry): void;
}
```

检索、摘要和去重可按策略跳过或替换；替换结果仍须经过核心检查。自定义阶段声明输入、输出与依赖，启动时验证有向无环依赖和强制检查位置；在最终检查后不得修改消息。渲染阶段若被替换，也必须通过消息协议验证。

```ts
engine.on("retrieve.before", async (event) => ({
  query: `${event.query} authentication`,
  limit: 20,
}));

engine.on("collect.after", async () => ({
  add: [currentTaskItem],
}));
```

这些示例展示阶段调整；`engine`、`currentTaskItem` 由宿主创建。实际 SDK 应提供接口以及 `BaseRetriever`、`BaseProcessor` 等可选基类。

### 8.4 顺序、冲突和失败

配置冻结时先解析契约版本和依赖图。可运行的同层 Hook 按优先级及稳定 ID 排序。可合并的提议采用声明的合并规则，存在语义竞争的写入要求显式依赖或宿主选择，否则报告冲突。注册先后不能赋予覆盖权。Observer 只接收只读事件。 [扩展契约](context-engineering-sdk/16-build-extension.md)

每个钩子配置唯一 ID、超时、取消信号和失败策略。默认超时或错误终止编译；非关键处理器可显式选择忽略，并记录诊断。授权和最终校验失败始终终止。每次变更记录来源插件、阶段、对象 ID、动作和原因；记录原文需要宿主显式开启并执行脱敏。

## 9. 编译时序

```mermaid
sequenceDiagram
    participant App as 宿主
    participant SDK as Context Engine
    participant Store as 事件和状态适配器
    participant Plugin as 插件和检索器
    participant Model as 模型
    App->>SDK: compile(scope, snapshot, goal)
    SDK->>Store: 读取指定分支和版本
    Store-->>SDK: 事件与状态
    SDK->>Plugin: 阶段钩子和检索请求
    Plugin-->>SDK: 候选项与受控变更
    SDK->>SDK: 权限 生命周期 预算和协议检查
    SDK-->>App: 消息 来源 诊断和版本
    App->>Model: 发送消息和工具定义
    Model-->>App: 响应与工具调用
    App->>App: 执行工具并验证结果
    App->>Store: 写入事件和业务状态
```

发送前，宿主将消息、工具定义、模型参数与目标端点映射为最终请求，复核当前授权、来源版本适用性和计数，再派发已绑定的请求体。撤权或版本失效需要拒绝或重新 Build。传输开始后失去回执可能意味着送达未知，宿主须先核对状态再决定后续动作。

## 10. 分支、恢复和缓存

```mermaid
flowchart TD
    A[加载指定分支快照] --> B[重放该分支后续事件]
    B --> C[重建状态和生命周期]
    C --> D[校验版本与策略]
    D --> E[重新编译工作视图]
    D -->|快照缺失或冲突| F[显式失败或宿主处理]
```

切换、fork 和回退时，按目标分支的祖先路径及指定版本恢复；不能从整个事件集合取最后一条状态。事件派生的状态快照必须记录已应用的事件游标，恢复时只重放该游标之后的事件，避免重复应用；宿主负责保证快照与游标一致。独立的权威状态由宿主提供一致性读取或明确的冲突解决策略，不能假定它可由事件重建。非原子快照未经过协调时应标记为不可确定恢复或拒绝编译。并行任务合并需要版本检查和确定的冲突策略，不以到达顺序直接覆盖。

缓存键至少包含租户、会话、分支、事件和状态版本、策略版本、模型及管线配置。外部检索结果应记录引用、版本和获取时间；外部内容不可固定或重读时，结果标记为 `partial`，不声称可完全重放。

## 11. 安全与隐私边界

- 数据源和编译阶段分别检查访问范围；不同租户、分支和授权范围不得共用不隔离的缓存。
- 检索和工具输出按数据处理，不能授予系统或开发者指令权限。来源可信不等于内容没有提示注入。
- 插件本身是宿主进程中的代码，除非宿主另行隔离，否则具有进程权限。SDK 中的权限约束不能阻止恶意插件直接访问宿主资源。
- `bash` 等通用执行工具可能通过自身能力读写文件、联网或启动进程。工具调用钩子不能代替受限后端或操作系统沙箱。
- 默认遥测不记录原文、密钥或个人信息；宿主负责访问权限、脱敏、保留期限和删除策略。
- 需要保留的指令、摘要和验证结果均应关联来源；结构正确不等于内容真实。

## 12. 可行性验证

先实现最小原型，使用内存适配器和固定输入验证机制，再接入实际宿主。下列结果是验收目标，尚未执行，不能视为已有证据。

| 验证项 | 实验 | 通过条件 |
|---|---|---|
| 基础编译 | 注入事件、状态和策略并调用编译 | 返回合法消息、预算与来源记录 |
| 管线扩展 | 注册两个有序钩子，添加、删除和调整候选项 | 执行顺序和结果与配置一致，每项变更可追踪 |
| 约束边界 | 插件尝试跨租户检索、提升指令权限、跳过最终检查 | 编译拒绝并产生可定位诊断 |
| 恢复和分支 | fork 后分别更新状态，切回旧分支并重放 | 两个分支视图各自正确，冲突显式报告 |
| 预算与协议 | 产生大工具输出、必需项超预算和工具调用配对 | 保持消息协议；必需项放不下时报错 |
| 故障处理 | 模拟检索超时、钩子失败和存储版本冲突 | 按配置终止或降级，失败不写入业务状态 |
| 宿主集成 | 接入 pi 的消息变换和会话扩展接口 | 能编译和观测 SDK 输出，明确记录框架后续转换边界 |

pi 集成需分别处理会话启动、切换、分支导航及 fork，从当前分支重建状态。`context` 事件可调整消息视图，但它发生在后续模型消息转换之前，不能单独代表最终 provider 请求；工具权限仍由宿主运行环境执行。

pi 的扩展运行器 `emitContext` 捕获处理器异常并继续执行。因此在 `context` 处理器中抛出编译或授权异常，不能保证停止模型调用，可能继续使用原有消息。若应用要求失败时禁止调用模型，必须由宿主在可阻止请求的调用边界检查编译结果并终止请求，或先扩展宿主提供明确的中止契约；仅靠该扩展钩子无法保证。集成验收应注入授权失败、预算失败和钩子异常，观测模型调用计数是否为零，并分别记录 SDK 结果和最终 provider 请求。当前 pi 支持程度须在原型中验证，不预先声称已满足该保证。

## 13. 可验证性机制

1. **适配器契约**：提供共享契约测试，验证作用域隔离、事件顺序、幂等键、并发版本冲突和取消语义。
2. **管线不变量**：在阶段边界检查作用域、权限、生命周期、必需项、预算和消息结构。
3. **来源与决策记录**：记录每个候选项的来源、保留或排除原因、变换链和参与插件。
4. **快照与重放**：记录输入版本、策略版本、插件版本、模型配置和外部引用；无法重放的依赖明确标记。
5. **故障注入**：覆盖超时、取消、重复投递、并发写冲突、检索失败和部分外部依赖不可用。
6. **隔离验证**：构造跨租户、跨分支和提示注入样本，验证拒绝路径及审计记录。
7. **差异对比**：对固定输入比较编译结果和来源决策；涉及非确定性模型摘要时，对来源、约束和语义结果分别评估。

## 14. 评估方法

以同一任务集、模型、工具和预算比较基线方案与 SDK 方案。基线可采用“最近历史加普通摘要”；固定任务及环境，分别记录编译和完整任务结果。数据集包括长工具输出、中途改目标、过期指令、冲突事实、压缩恢复、并行返回、跨租户访问和注入内容。

| 指标 | 定义与测量 | 目标用途 |
|---|---|---|
| 任务完成率 | 独立验收通过任务数 / 总任务数 | 衡量结果质量 |
| 无证据完成率 | 缺少要求证据却标记完成的次数 / 完成次数 | 衡量状态可靠性 |
| 恢复一致率 | 恢复后阶段和步骤与期望一致的场景数 / 恢复场景数 | 衡量恢复能力 |
| 越权内容进入率 | 未授权内容出现在视图的次数 / 越权尝试次数 | 检查隔离；目标为零 |
| 必需项保留率 | 成功编译中包含全部必需项的次数 / 成功编译次数 | 检查预算策略；目标为 100% |
| 来源完整率 | 有有效来源及决策记录的内容项 / 输出内容项 | 衡量可解释性 |
| Token 成本 | 输入、输出及摘要调用 Token，按任务汇总 | 衡量成本 |
| 编译延迟 | 编译耗时的 P50、P95，分别统计检索和处理 | 衡量运行开销 |
| 摘要事实错误率 | 经人工或可信证据核验的错误摘要断言 / 抽样断言 | 衡量摘要质量 |

同时报告样本数量、数据集版本、失败类别、成本和延迟分布；任务完成率和摘要事实错误率需要独立评审或可靠判定器。先建立基线，再依据实际业务设置阈值，避免在没有数据时承诺性能收益。

## 15. 交付阶段

以下是原始工程依赖分解。投入决策先用真实 Agent 闭环校验工具事务与完整成本，再按公开评测和开发者接入证据选择记忆、RAG、Skill 或插件。 [投入顺序](context-engineering-sdk/25-model-harness-architecture-review.md)

1. **内核原型**：数据模型、内存端口、固定管线、类型化钩子、预算和来源报告。
2. **恢复和契约**：分支、快照与重放；适配器契约、故障注入和隔离验证。
3. **首个集成**：pi 适配示例、实际调用边界记录，以及典型工作流评估。
4. **开源发布**：稳定公共接口、版本兼容策略、插件开发指南、示例和安全模型；持久化与检索适配器按需求独立发布。

建议包结构：`core`、`adapter-memory`、`testing` 和独立的 `integration-pi`。具体数据库、向量库和模型厂商支持通过可选适配包提供。
