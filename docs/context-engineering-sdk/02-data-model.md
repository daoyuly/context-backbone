# 02 公共数据模型与 API 契约

对应原文第 5 节；依赖 [01 架构](01-architecture.md)。本文是详细设计提案，以下 TypeScript 用于评审契约，不代表已有包导出。全文统一约定见 [README](README.md)。本节是公共类型的权威定义；其他主题新增类型应引用本节，或明确标成局部投影。

## 素材、计划与视图的绑定

开发者管理的对象称为**素材**（兼容类型名 `ContextItem`）。消息、Skill 正文、记忆和证据均携带作用域、来源版本与生命周期；系统指令的权限、工具定义的可用范围另由宿主绑定。引用使用「来源标识、对象标识、该来源 revision」，跨来源证据允许有各自的 revision。

构建时另记录两类关系：可信策略声明的保留义务可形成原子组，缺失会使 Build 失败；相邻、同主题、时间接近或模型推测的依赖携带来源与推断属性，参与可选预算。ContextPlan 引用本轮目录 ID。ContextView 封存本轮选择及来源，素材的更新、删除通过新快照影响后续构建。当前受限计划的声明见 [Context 类型](../../src/context/index.d.ts)。

## 目标与增补范围

原文保留了内容、模型消息和报告的占位类型。本节将它们具体化，并补足成功结果的模型/工具绑定、可信访问上下文、快照一致性和运行错误。它不定义业务 TaskState 的字段，也不把供应商 SDK 类型引入 core。

**D-02-01：公共数据采用可序列化、可校验的具名结构。** 不接受函数、类实例、循环对象、任意可变 Map 或带凭据的服务对象作为内容。运行时端口和 AbortSignal 仅存在于选项或配置，不进入持久化请求记录。

```ts
type JsonValue = null | boolean | number | string | JsonValue[] | JsonObject;
interface JsonObject { readonly [key: string]: JsonValue }

interface ContextScope {
  readonly tenantId?: string;
  readonly sessionId: string;
  readonly branchId: string;
  readonly taskId?: string;
}

interface SnapshotRef {
  readonly eventRevision: string;
  readonly stateRevision: string;
  readonly policyRevision: string;
}

type SnapshotConsistency =
  | { readonly kind: "atomic"; readonly boundaryRef: string }
  | { readonly kind: "coordinated"; readonly proofRef: string }
  | { readonly kind: "nonAtomic"; readonly reasonCode: string };

interface SnapshotBinding {
  readonly scope: ContextScope;
  readonly snapshot: SnapshotRef;
  readonly consistency: SnapshotConsistency;
}
```

版本是不透明标识，只能相等比较或交给对应适配器解析；不能对版本字符串排序。`SnapshotBinding` 必须由宿主可信读取路径提供，并与 request.scope / snapshot 完全匹配。引用 proofRef 只是定位证明；核心通过宿主配置的验证能力检查它，不能看到任意字符串就认定已经协调。

`sessionId` 与 `branchId` 必填，空字符串非法。`tenantId` 缺省只用于显式单租户配置。`taskId` 若参与存储分区或访问控制，适配器必须声明；不能有些阶段忽略、有些阶段使用。时间字段采用 UTC RFC 3339，解析失败属于 `InvalidRequest`。

## 内容、消息和工具

**D-02-02：内容类型与消息角色分别建模。** 结构化数据保持数据身份；把 JSON 序列化成文本不能让它成为 instruction。图片引用只是内容载体，读取时仍受访问控制，实际字节或不可变版本应被固定，否则只能部分重放。

```ts
interface TextBlock { readonly type: "text"; readonly text: string }
interface DataBlock { readonly type: "data"; readonly value: JsonValue }
interface ImageBlock {
  readonly type: "image";
  readonly ref: string;
  readonly mediaType: string;
  readonly digest?: string;
}
type ContentBlock = TextBlock | DataBlock | ImageBlock;

interface ProtocolOrigin {
  readonly provider: string;
  readonly api: string;
  readonly modelId: string;
  readonly modelRevision: string;
}

type OpaquePayload =
  | { readonly storage: "inline"; readonly encoding: "base64"; readonly data: string }
  | { readonly storage: "reference"; readonly ref: string; readonly revision: string };

interface OpaqueProtocolData {
  readonly origin: ProtocolOrigin;
  readonly formatRevision: string;
  readonly source: SourceRef;
  readonly payload: OpaquePayload;
  readonly digest: string;
}

interface OpaqueProtocolBlock {
  readonly type: "opaqueProtocol";
  readonly kind: "thinking" | "redactedThinking" | "providerBlock";
  readonly protocol: OpaqueProtocolData;
}

interface ToolCallBlock {
  readonly type: "toolCall";
  readonly callId: string;
  readonly toolName: string;
  readonly arguments: JsonObject;
  readonly protocolMetadata?: OpaqueProtocolData;
}

interface MessageIdentity {
  readonly id: string;
  readonly itemIds: readonly string[];
  readonly groupId?: string;
}

type ModelMessage =
  | (MessageIdentity & {
      readonly role: "system" | "developer";
      readonly content: readonly TextBlock[];
    })
  | (MessageIdentity & {
      readonly role: "user";
      readonly content: readonly ContentBlock[];
    })
  | (MessageIdentity & {
      readonly role: "assistant";
      readonly content: readonly (ContentBlock | ToolCallBlock | OpaqueProtocolBlock)[];
    })
  | (MessageIdentity & {
      readonly role: "tool";
      readonly callId: string;
      readonly toolName: string;
      readonly content: readonly ContentBlock[];
      readonly isError: boolean;
    });

type ContextContent =
  | TextBlock
  | DataBlock
  | ImageBlock
  | { readonly type: "message"; readonly message: ModelMessage }
  | {
      readonly type: "summary";
      readonly text: string;
      readonly inputItemIds: readonly string[];
      readonly method: "deterministic" | "model" | "stored";
    };

interface ToolDefinition {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: JsonObject;
  readonly schemaRevision: string;
}
```

这些是规范消息，不保证任何供应商直接接收。供应商不支持 developer、data 或某类图片时，适配器必须声明受支持转换；不能无提示地丢弃内容或把 data 升为 system。消息协议和工具配对以 [06](06-budget-rendering.md) 为准。

**D-02-07：协议专属内容以带来源的不透明制品保真往返。** `OpaqueProtocolBlock` 是 assistant 有序内容数组中的一个块；其 payload 保存由已注册适配器定义的原始有序编码，包括适用的 thinking 内容和签名，`formatRevision` 固定编码及提取规则。工具调用自带的供应商签名或专有字段由该调用的 `protocolMetadata` 承载，不移动到另一调用；两者的 origin、source 和 payload 都纳入结果封存与摘要。inline 数据使用 base64 表达原始字节；reference 必须指向受控、不可变版本的同一字节。digest 对解析得到的原始字节计算，引用地址本身不是内容或完整性证明。

这些类型是提案，不宣称 pi 当前已支持 redactedThinking 或任意未知块。已查证 pi thinking 类型保存 thinkingSignature，Anthropic 转换在有签名时回传 thinking 与签名；实际支持类型和格式由版本化适配器能力清单逐项声明。接入时由可信宿主记录响应来源、原始块顺序及关联消息，核心建立来源信封；插件自报 origin/source/digest 不构成可信证明。协议块按敏感内容处理，默认不进入遥测，不单独展示或复制到摘要，受原来源及宿主数据保留策略约束。

读取 reference 时先通过本次授权能力解析固定版本，再核对原始字节摘要、来源、块顺序及所属消息；缺失、篡改、来源不符或不能保证协议闭包时拒绝该请求。摘要只用于检查保存内容一致性，不能证明供应商签名真实、响应确实来自该供应商或内容可信；核心不承诺可本地验证供应商签名，最终签名与格式接受由供应商决定。数据删除或引用不可重读时不能声称可重放。

默认仅允许经适配器明确声明兼容的同来源 provider/API/model 与格式进行保真回传，并固定所有关联块顺序、签名和工具调用关系；具体兼容矩阵以协议及原型为准，不能假定不同模型、端点或版本互通。跨模型/供应商时只能使用显式批准且记录损失的转换，目标协议不支持或语义/签名无法安全转换时失败，不静默降级为普通文本。未知块只有在具备可信捕获、完整原始编码、精确版本、明确往返能力及安全约束时才可透传；否则拒绝或在整个可选协议闭包允许删除时按 06 整组裁剪，不能声称未知块普遍可无损处理。

工具名称在一次请求中唯一；inputSchema 必须通过所声明 JSON Schema 子集的验证，schemaRevision 固定解释版本。core 不替工具执行参数授权。模型生成的调用参数仍由宿主在实际执行前验证。

## 上下文项与生命周期

```ts
type InstructionAuthority = "system" | "developer" | "user" | "data";
interface SourceRef {
  readonly type: string;
  readonly ref: string;
  readonly revision?: string;
  readonly observedAt?: string;
}

type ItemLifecycle =
  | { readonly scope: "session"; readonly expiresAt?: string }
  | { readonly scope: "phase"; readonly phaseId: string; readonly expiresAt?: string }
  | {
      readonly scope: "step";
      readonly phaseId: string;
      readonly stepId: string;
      readonly expiresAt?: string;
    }
  | { readonly scope: "call"; readonly expiresAt?: string };

interface ContextItem {
  readonly id: string;
  readonly kind: "instruction" | "state" | "message" | "evidence" | "summary";
  readonly content: ContextContent;
  readonly source: SourceRef;
  readonly authority: InstructionAuthority;
  readonly trust: "trusted" | "untrusted";
  readonly lifecycle: ItemLifecycle;
  readonly priority?: number;
  readonly required?: boolean;
  readonly metadata?: JsonObject;
}
```

`id` 在一次编译作用域内唯一。只有同 ID、同已验证来源绑定、同规范内容及全部权限、信任、生命周期和必需约束一致时才可按策略去重，并记录重复观察；同 ID、不同内容、来源绑定或约束必须失败，不能采用最后到达者覆盖。变换后的派生项使用新 ID，并通过来源记录连接输入，不覆写原项的事实身份。

**D-02-03：类型校验之外还执行语义校验。** instruction 只接受文本，summary 只接受 summary 内容；state/evidence 不能包含可直接渲染成 system/developer 的 message。message 项的角色、authority 和宿主来源分配必须一致；assistant/tool 的历史角色不代表指令权限，默认为 data。合法 TypeScript 对象仍可能越权，不能凭 authority 字段自行授予权限。

ContextItem 本身不携带可自证的租户或权限。核心为每个已验证来源建立内部候选信封，至少绑定 originScope、runId、sourceBindingRef 和授权决策引用；这些绑定来自宿主来源注册与适配器读取上下文，不接受插件在 metadata 中自报，也不把插件返回的同名字段当作证明。插件新增项必须经过来源绑定再获得信封。公开的 source 只负责追踪，不能替代该授权绑定。信封的具体内部类型由 04/09 细化，不进入公共 ContextItem。

`call` 作用域在收集时绑定本次 runId；不得把上一运行的 call 项反序列化后直接当作新调用指令。`phase` 与 `step` 以请求中的同名值匹配。生命周期检查使用固定编译开始时间，实际发送较晚时宿主仍需按策略复核到期边界。

必需项义务由核心从可信宿主策略按本次作用域和阶段/步骤/调用实例确定，并独立于候选存在；已验证输入可补充本次适用的义务，但插件不能凭自报制造、解除或改变宿主义务。历史中属于已正常结束 phase、step 或 call 实例的条件义务退出当前账本，不能因它仍留在事件历史中而阻止新阶段。相反，本轮仍适用的必需项即使缺失、过期、未授权、来源失效或被插件删除、改 required=false、更换 ID，义务也不会消失，必须失败；不能先过滤再报告成功。跨阶段硬约束由可信宿主策略明确保持，不能借旧阶段结束将其退出。宿主可经可信控制路径批准有效替代并重新编译，但不得复活过期项或让未授权内容进入视图。适用范围、状态转换与证据细化见 [07](07-lifecycle-processing.md)。

## 可信访问上下文与请求

```ts
interface AccessContext {
  readonly principalRef: string;
  readonly authorizationRevision: string;
  readonly scope: ContextScope;
  readonly grantRefs: readonly string[];
}

interface ThinkingConfiguration {
  readonly mode: "disabled" | "adaptive" | "budgeted";
  readonly effort?: string;
  readonly budgetTokens?: number;
}

interface ModelRequestConfiguration {
  readonly revision: string;
  readonly maxOutputTokens: number;
  readonly thinking: ThinkingConfiguration;
  readonly toolChoice: JsonValue;
  readonly promptCachePolicy: JsonObject;
  readonly sampling: JsonObject;
  readonly providerOptions: JsonObject;
}

interface ModelTarget {
  readonly provider: string;
  readonly api: string;
  readonly id: string;
  readonly modelRevision: string;
  readonly endpointRef: string;
  readonly endpointRevision: string;
  readonly contextWindow: number;
  readonly reservedOutputTokens: number;
  readonly capabilityRevision: string;
  readonly requestConfiguration: ModelRequestConfiguration;
}

interface CompileRequest {
  readonly scope: ContextScope;
  readonly snapshot: SnapshotRef;
  readonly goal: string;
  readonly phase?: string;
  readonly step?: string;
  readonly model: ModelTarget;
  readonly systemInstructions: readonly ContextItem[];
  readonly tools: readonly ToolDefinition[];
  readonly query?: string;
}

interface CompileOptions {
  readonly signal?: AbortSignal;
  readonly deadlineAt?: string;
  readonly access: AccessContext;
  readonly snapshotBinding: SnapshotBinding;
}
```

**D-02-04：权限和一致性证明从 options 的可信宿主路径注入。** access.scope、snapshotBinding.scope 与请求必须一致，grantRefs 指向宿主授权策略可验证的授权集合。它们不允许由 compile.before 钩子更改。`authorizationRevision` 与 `policyRevision` 分别描述主体授权与编译策略，不能混用。

相对原文，ModelTarget 增加 provider/API、不可变模型和端点身份、能力版本及请求配置，避免同一模型 ID 在不同出口或输出策略下错误复用；CompileOptions 增加授权和快照绑定，不改变原文三版本语义。宿主创建 Engine 时提供时钟，运行开始时固定 startedAt；调用者不能通过随意设置时间让过期项重新有效。deadlineAt 只限制执行，不改变生命周期时钟。

`endpointRef`/`endpointRevision` 由可信宿主解析到实际出站端点、区域、路由和安全策略的不可变记录；它们不能包含 URL 中的凭据、认证头或秘密。字符串不自证端点真实身份，发送门禁需用同一可信注册表重新解析并核对实际连接目标和当前授权。代理和负载均衡若无法识别实际出站或版本漂移，严格端点绑定能力应标记不支持，不能仅比较 URL 前缀。

`requestConfiguration` 固定有效请求而非未展开的 SDK 默认值：最大输出、thinking 模式及预算/effort、工具选择、prompt 缓存策略、采样参数，以及版本化供应商选项。上述 JSON 值使用该 provider/API 的受控 schema，拒绝未知或可能改变请求、权限、计数而未建模的选项；不得含密钥、认证头或任意未审查的 metadata。各 provider 的输出限额与 reasoning token 语义需经 capabilityRevision 解释，验证配置合法且与 reservedOutputTokens 的映射一致；不能假定所有供应商拥有同一字段或计算口径。发送后续层增加的字段、默认值、beta、转换器版本及 provider SDK 自动调整须由目标能力清单明确固定或在 provider 边界重新验证；无法观察时不得宣称严格最终请求已绑定。

`requestDigest`/`outputDigest` 使用同一 canonicalizationRevision 覆盖完整 ModelTarget 与有序 messages/tools；providerOptions 的字段顺序、缺省/显式值、数值和引用解析具有规范表示。端点和模型配置记录本身的不可变版本及其内容需由可信宿主保存并校验，不能靠同名 revision 字符串推导内容一致。目标任一配置变更需新请求并重新预算、授权和校验；缓存键同样包含完整绑定，见 08。最终 provider 参数仍需在发送前按实际转换结果复核，摘要不代表网络已送达。

goal/query 作为当前用户任务数据处理，不直接并入 system 字段。systemInstructions 仅表示候选入口，项的实际 authority 仍由宿主策略验证；参数名不能替代权限检查。

## 报告与完整结果

```ts
interface PluginRef { readonly id: string; readonly version: string }
type ItemDecision = "included" | "excluded" | "transformed";

interface ProvenanceRecord {
  readonly id: string;
  readonly runId: string;
  readonly itemId: string;
  readonly source: SourceRef;
  readonly decision: ItemDecision;
  readonly stage: string;
  readonly reasonCode: string;
  readonly inputItemIds: readonly string[];
  readonly parentRecordIds: readonly string[];
  readonly outputMessageIds: readonly string[];
  readonly plugin?: PluginRef;
}

interface Diagnostic {
  readonly code: string;
  readonly severity: "info" | "warning" | "error";
  readonly stage: string;
  readonly relatedIds: readonly string[];
  readonly reasonCode: string;
  readonly plugin?: PluginRef;
}

// Target design. The current runtime does not yet emit this field.
interface ResourceLedger {
  readonly owner: "context" | "tenant" | "run";
  readonly reservationId: string;
  readonly inputTokens: number | "unknown";
  readonly outputTokens: number | "unknown";
  readonly auxiliaryTokens: number | "unknown";
  readonly retrievalCalls: number;
  readonly plannerCalls: number;
  readonly reservedCost: number | "unknown";
  readonly actualCost: number | "unknown";
  readonly status: "reserved" | "settled" | "released" | "unknown";
}

interface BudgetReport {
  readonly inputTokens: number;
  readonly instructionTokens: number;
  readonly messageTokens: number;
  readonly toolTokens: number;
  readonly overheadTokens: number;
  readonly contextWindow: number;
  readonly reservedOutputTokens: number;
  readonly safetyMarginTokens: number;
  readonly accuracy: "exact" | "estimated";
  readonly counterRevision: string;
}

interface InputBinding {
  readonly canonicalizationRevision: string;
  readonly requestDigest: string;
  readonly accessDigest: string;
}

interface RunManifest {
  readonly runId: string;
  readonly startedAt: string;
  readonly scope: ContextScope;
  readonly snapshotBinding: SnapshotBinding;
  readonly authorizationRevision: string;
  readonly inputBinding: InputBinding;
  readonly outputDigest: string;
  readonly configurationRevision: string;
  readonly pipelineRevision: string;
  readonly plugins: readonly PluginRef[];
  readonly externalInputs: readonly SourceRef[];
}

interface CompileResult {
  readonly messages: readonly ModelMessage[];
  readonly tools: readonly ToolDefinition[];
  readonly model: ModelTarget;
  readonly provenance: readonly ProvenanceRecord[];
  readonly budget: BudgetReport;
  readonly resourceLedger?: ResourceLedger;
  readonly diagnostics: readonly Diagnostic[];
  readonly snapshot: SnapshotRef;
  readonly reproducibility: "replayable" | "partial";
  readonly manifest: RunManifest;
}
```

`BudgetReport` 描述单次规范 View 的 Token 计数。`ResourceLedger` 描述 Planner、检索、压缩、Provider 和派发 attempt 的跨阶段资源生命周期。预算 owner、reservation、actual 和 unknown 状态必须由可信宿主或账本服务提供，不能由插件自报。

**D-02-05：成功结果是完整、封存的规范请求包。** 原文 CompileResult 增加 tools、model 和 manifest，防止宿主发送另一份工具或模型配置而继续使用旧预算报告。system/developer 指令已经在 messages 中，不能再将原请求 systemInstructions 叠加发送。结果的 tool 定义可以是宿主授权后收窄的集合，实际集合必须参与计数和协议检查。

inputTokens 包含 instructionTokens、messageTokens、toolTokens、overheadTokens 四个不重叠分项；instructionTokens 是 messages 中 system/developer 部分，messageTokens 是其余消息。分项若供应商只能整体精确计数，应由计数器声明分摊方法，不能把估算的分项冒充独立精确值。预算成功条件及不可加性处理详见 06。

ProvenanceRecord 记录排除和变换，不只记录输出；多次变换通过 parentRecordIds 连接，形成无环图。relatedIds 和 source.ref 可能含敏感标识，完整报告不是默认遥测事件。Diagnostic 不含原文、任意错误 message 或凭据，展示层按 reasonCode 映射安全文案。

RunManifest 是重放所需依赖清单的基本投影；外部输入缺少不可变版本、不可重读或处理器非确定且未固定输出时标记 partial。replayable 不保证业务状态可完全恢复，更不保证重调目标模型得到同样回答。恢复和缓存的扩展记录见 08。

**D-02-06：相同版本不代表相同请求。** 初始化在可信宿主路径建立 InputBinding：requestDigest 覆盖规范化后的完整原始 CompileRequest，包括 goal、query、phase、step、指令内容及顺序、tools/model 和可选字段的存在性；accessDigest 覆盖已验证的 principalRef、完整 scope、authorizationRevision 及规范授权范围/决策绑定。不能仅对不透明 grantRefs 名称取摘要而忽略其实际范围。canonicalizationRevision 固定域分隔、字段排序、数值/空值规则、字符编码和摘要方法。

宿主保留对应的不可变请求与授权记录；摘要用于一致性匹配，不是权限凭证、内容存档或授权真实性证明，也不默认进入遥测。初始化后的 query/候选等钩子变更需进入来源及重放记录；不能以原始 requestDigest 代替实际变换依赖。封存时 outputDigest 绑定最终有序 messages、实际 tools 与 model，供宿主核对要发送的规范包，避免同一输入绑定下混用另一结果。规范包及访问绑定是否由可信核心产生仍由宿主能力边界保证，不能凭调用者自报 digest 放行。

08 的缓存和 11 的发送门禁引用上述同一绑定；安全缓存仍需额外包含时间、配置和外部依赖并重新授权。模型供应商转换后应核对转换关系及实际请求，不能直接比较与规范包不同形状的 payload 摘要。完整重放必须能取得原始记录及依赖，只有 hash 时不得标记为可重放。

## 错误与调用行为

```ts
type CompileErrorCode =
  | "InvalidRequest" | "ConfigurationError"
  | "SnapshotUnavailable" | "SnapshotConflict"
  | "AuthorizationDenied" | "LifecycleViolation" | "RequiredItemViolation"
  | "BudgetExceeded" | "ProtocolViolation"
  | "HookFailed" | "StageFailed" | "DependencyFailed"
  | "Cancelled" | "DeadlineExceeded";

interface CompileError {
  readonly code: CompileErrorCode;
  readonly runId: string;
  readonly stage: string;
  readonly reasonCode: string;
  readonly retryable: boolean;
  readonly diagnostics: readonly Diagnostic[];
}

type CompileOutcome =
  | { readonly ok: true; readonly result: CompileResult }
  | { readonly ok: false; readonly error: CompileError };
```

正常的请求、授权、取消及依赖故障通过失败分支返回，不携带 messages 或可发送的半成品。`retryable` 只建议重新编译，不授权重试模型调用或工具副作用。进程崩溃、内存耗尽及宿主代码自身异常不受该返回承诺保证；宿主调用边界仍应捕获未预期异常并禁止发送。

取消前已进入外部服务的摘要或检索请求不一定能够撤回。取消后迟到的值不得影响已返回结果。Readonly 是编译期约束，实现必须深拷贝或隔离可变引用；对于不可信对象还要拒绝 getter、原型及非 JSON 值，而不能只递归 freeze 原对象。

## 生命周期、兼容与验收方案（未执行）

公共对象的处理顺序为解析未知输入 → 结构校验 → 作用域及版本匹配 → 权限分配 → 生命周期校验 → 受控变换 → 最终校验 → 封存。反序列化数据必须经过同一校验路径，不能因为它来自“旧 SDK 缓存”而直接信任。

新增必填字段属于 API 兼容性变化。首版原型可以采用显式 schemaVersion 的序列化信封，但不在既有 ContextScope 中暗塞版本。旧原文示例迁移时由适配层补入 capabilityRevision、可信 access 和 snapshotBinding；不得自动生成假的原子性证明。

| 场景 | 期望结果 |
|---|---|
| 同一 ID 的两项内容不同 | 明确冲突诊断，不按到达顺序覆盖 |
| evidence 包含 system 角色消息 | 语义校验拒绝，不提升权限 |
| 插件伪造租户 metadata、来源或授权决策引用 | 核心不采用自报绑定；来源不可验证则拒绝 |
| 已结束 phase/step/call 实例的条件 required 项仍在历史中 | 经可信阶段状态确认后正常退出当前义务；保留审计，不阻断新阶段 |
| 本轮仍适用的 required 项缺失、过期或被插件删除、降级标记 | 编译失败，必需项义务不因候选过滤消失；跨阶段硬约束不能随旧实例退出 |
| scope、access、binding 任一租户不同 | 授权或请求失败，无成功结果 |
| 相同快照但 goal/phase/主体/授权范围不同 | 对应输入绑定不同，缓存与发送门禁不能串用 |
| 同模型 ID 跨 provider/API/端点，或 thinking/输出/工具选择/缓存参数变化 | 目标绑定及相应输入/输出摘要变化；旧结果不可作为新目标的许可 |
| Claude thinking→工具调用→工具结果→下一请求 | 固定有序块、签名及来源经适配器保真往返；目标 provider 实际接受与行为均须未来实验 |
| 不透明块的签名/原始字节或来源被改、引用不可读；跨 provider 未声明转换 | 本地完整性/来源核验失败或 ProtocolViolation；不能靠 hash 宣称签名真实 |
| step 项缺少 phaseId，或时间非法 | InvalidRequest / LifecycleViolation，可定位字段类别 |
| 调用后修改输入数组、工具 schema 或嵌套 metadata | 已封存消息、工具、预算和来源不变化 |
| 编译失败或取消 | outcome 仅含 error，宿主不能取部分 messages |
| 指令出现在 systemInstructions 与 messages 转换路径 | 规范结果只保留一次，计数与实际发送一致 |
| 外部图片无法固定版本 | 标记 partial，不声称完全重放 |

## 开放问题

| 编号 | 当前提案与待决事项 | 所需证据 |
|---|---|---|
| Q-02-01 | 多模态首版仅定义 image 引用，音频/视频不隐式按文本处理 | 首个宿主真实内容样例、供应商转换和计数能力，决定是否扩充联合类型 |
| Q-02-02 | ToolDefinition.inputSchema 使用 JsonObject，首版 Schema 子集未锁定 | 至少两个工具集及供应商支持对照，确认引用解析、递归与大小限制 |
| Q-02-03 | 不向插件暴露完整 grantRefs；具体只读授权能力形状待 09 收敛 | 跨租户及权限收窄实验设计，证明无能力升级路径 |
| Q-02-04 | RunManifest 的可移植持久化格式、schemaVersion 与签名不作为首版定案 | 恢复原型与两个适配器的往返样例，决定兼容迁移和完整性校验格式 |
