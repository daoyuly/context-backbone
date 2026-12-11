# 10 来源、诊断与可观测性

对应原文第 5.3、8.1、8.4、13 节，依赖 [02 公共模型](02-data-model.md)、[04 管线](04-pipeline.md)和 [09 安全隐私](09-security-privacy.md)，沿用 [05](05-plugins-hooks.md) 的只读观察事件。本文是设计提案，事件、投递和验收尚未实现或运行验证。

## 从资源决策追踪到实际请求

同一个运行关联目标与目录绑定、策略版本、模型能力版本、必需组完整性、可选证据缺口、补查次数和预算余额。每次补查、重排或压缩记录耗时与费用状态。证据在序列中的位置、重复占比和保留范围是可测布局指标，模型是否使用了它们需用任务结果验证。

宿主记录规范视图与发送体的绑定，以及发送前拒绝、开始传输、成功和送达未知等状态。生成评估分别核算实际输入、输出与辅助请求，避免把共用请求计费多次。默认事件只输出最小化引用、计数和原因码；不记录提示原文或检索词。 [最小事件原型](10-observability-implementation.md)

## 目标与信息层次

可观测性应回答：一次运行读取了什么版本，候选为什么进入或退出，哪些处理器改变了内容，最终模型输入是什么，以及后续宿主转换又改变了什么。它不凭日志证明事实真实、模型任务成功或跨服务恰好一次。

**D-10-01：完整结果、重放记录和遥测分别授权。** 02 的 ProvenanceRecord、Diagnostic、RunManifest 为结果与重放提供结构；默认观察事件仅输出字段白名单投影。候选正文、source.ref、路径、主体范围和完整 provider payload 不因为调试方便就进入普通指标系统。

| 层次 | 主要记录 | 用途与限制 |
|---|---|---|
| 编译内部 | 可信来源绑定、必需账本、阶段尝试 | 核心决策，权限证明不暴露给普通插件/观察者 |
| CompileResult | 规范消息、来源、预算、诊断和 manifest | 授权宿主消费，封存后不可修改 |
| 重放附件 | 不可变请求、授权记录、外部依赖、处理产物 | 有权限且依赖仍存在时复现编译，不保证模型输出 |
| 默认遥测 | 最小事件、计数、阶段、安全原因和假名标识 | 指标与排障，允许丢失时必须标记覆盖率 |
| 显式内容观测 | 获准保存的输入或实际 payload | 受控排障/评估，另设访问、脱敏与保留 |

## 逐项决策与变换 DAG

ProvenanceRecord 结构严格沿用 02，不新增相互冲突的同名 schema。记录以 runId、itemId 和 record.id 关联；parentRecordIds 形成无环决策链，inputItemIds 连接实际变换输入，outputMessageIds 连接最终规范消息。

**D-10-02：included 是阶段内决策，不能一律解释为最终发送。** collect 阶段的 included 表示接受为候选，outputMessageIds 可以为空。真正输出项要有 render/finalize 决策和有效消息映射；被排除项有 excluded 原因，变换输入有 transformed 记录并能到达派生项或最终排除。

| 步骤 | 示例记录含义 | 必须保留的信息 |
|---|---|---|
| collect e1 | e1 成为合法候选 | 原始 source、读取版本、阶段内 included |
| normalize e1 | 生命周期与范围通过 | 对应记录父边、核心原因；授权证明仅留内部 |
| process e1 → s1 | 原候选被摘要 | e1 的 transformed、新 s1、inputItemIds 与处理器版本 |
| budget s1 | 保留或移除整个组 | excluded 原因或继续选择；不删除已有变换记录 |
| render s1 → m4 | s1 进入最终消息 | included、outputMessageIds=[m4] 和消息 itemIds 反向映射 |

一条输出消息可由多个项组成，一个项也可分成多个消息。核对双向映射，拒绝虚构输入 ID、孤立消息、环、断裂父边和高权限正文借用合法 ID。映射完整只证明可追踪，内容保真与权限仍按 09 校验，不能用存在一条边代替事实核验。

精确去重需要保留每个原始来源与合并原因；不同源的相同文字不能只剩一份无来源的文本。工具组裁剪记录整组成员，必需项保持独立义务，不因为被摘要或去重就从审计分母消失。

来源记录只追加，不修改旧理由掩盖重试。预算反馈的每次 pass、钩子尝试和输入输出关联保存在运行附件中，公共记录通过阶段与原因连接必要决策；不能用最后一次成功结果覆盖先前丢弃和失败的尝试。

07 的 SummaryArtifact 和逐断言引用作为关联处理产物保存，公开 provenance 的 source 可引用受控产物位置；解析位置仍需授权。没有保存产物或依赖不可重新取得时标记 partial，而非仅凭 source 字符串宣称可重放。

## reasonCode 与诊断

**D-10-03：诊断是结构化解释，不是任意文本日志。** 使用 02 的 code/severity/stage/relatedIds/reasonCode/plugin。reasonCode 来自启动时注册表，例如 `core.lifecycle.expired`、`core.budget.required_items`、`core.authorization.source_denied`；实际字段值不拼入 code，避免泄密和无界标签基数。

| 来源 | 允许严重度与命名空间 | 语义 |
|---|---|---|
| 核心验证 | info/warning/error，core 命名空间 | 安全或最终约束 error 必须对应失败，不能成功返回仍自称忽略 |
| 宿主适配器 | 核心映射后的受控 code | 底层 SQL、异常 message 和查询原文不透传 |
| 插件普通/后置诊断 | 已注册插件命名空间，info/warning | 不能伪造核心通过、拒绝或业务完成 |
| 观察者投递失败 | 独立投递状态 | 不是阶段结果，也不改变已封存 diagnostics |

插件返回任意 reason 字符串时先按 05 注册表校验；未批准文本不成为默认日志。显示层通过受控文案表解释 code，可按操作者权限附加经脱敏细节。诊断 relatedIds、plugin.id 和版本同样需要审阅，不能把密钥藏在“标识符”字段。

成功中的 warning 可以表示获准的非关键来源降级或估算计数，不能表示跳过最终授权。错误返回保留安全定位和 retryable 建议；retryable 不等于允许重试模型或工具副作用。

## 最小观察事件

以下是新的遥测投影类型，不替换 CompileResult 或 RunManifest。runRef、scopeRef、versionRef、itemRef 均为对特定接收端生成的最小关联标识；不得直接填入未经批准的原始作用域、资源路径或授权摘要。

```ts
interface ObservationIdentity {
  readonly eventId: string;
  readonly runRef: string;
  readonly sequence: number;
  readonly scopeRef?: string;
  readonly versionRef?: string;
}

type ObservationEvent = ObservationIdentity & (
  | { readonly type: "compile.started" }
  | {
      readonly type: "candidate.collected";
      readonly stage: string;
      readonly itemRef: string;
      readonly count: number;
    }
  | {
      readonly type: "item.excluded";
      readonly stage: string;
      readonly itemRef: string;
      readonly reasonCode: string;
    }
  | {
      readonly type: "budget.applied";
      readonly pass: number;
      readonly inputTokens: number;
      readonly accuracy: "exact" | "estimated";
      readonly keptGroups: number;
      readonly excludedGroups: number;
    }
  | {
      readonly type: "stage.failed";
      readonly stage: string;
      readonly reasonCode: string;
    }
  | {
      readonly type: "compile.completed";
      readonly elapsedMs: number;
      readonly outputMessages: number;
      readonly inputTokens: number;
      readonly reproducibility: "replayable" | "partial";
    }
  | {
      readonly type: "compile.failed";
      readonly stage: string;
      readonly code: CompileErrorCode;
      readonly reasonCode: string;
    }
);

interface ObservationHandler {
  (event: Readonly<ObservationEvent>, signal: AbortSignal): Promise<void> | void;
}
```

04 的内部 runId 经 09 的隐私映射生成 runRef。事件在运行内使用递增 sequence，但并行投递可能乱序；消费者按 eventId 去重、按 sequence 重建观察顺序，不能从到达先后推断编译因果关系。映射表按接收端和租户隔离，并有独立保留期限。

compile.started 在运行输入与访问边界固定后发出；初始化更早失败时可只有 compile.failed，不能为补齐生命周期而泄露未验证 scope。compile.completed 仅在 seal 后产生，一次运行只有一个终态；stage.failed 可伴随显式非关键降级继续，不能单独解释为 compile 已经失败或恢复成功。

事件副本不含修改结果的返回通道。观察者的 void 返回、异常或超时均不能改变候选、吞掉阶段错误或批准权限。需要记录插件归属时，使用接收端批准的注册 ID 投影，不携带完整 HookEvent 和候选数组。

## 投递、丢失与背压

**D-10-04：遥测不加入编译事务。** 核心生成已校验事件，投递器使用有界队列、固定并发和超时。队列满、进程退出、网络失败或消费者取消都可能导致未投递，SDK 不承诺持久化、全量送达或恰好一次。

```ts
interface ObservationDeliveryState {
  readonly deliveryId: string;
  readonly eventId: string;
  readonly state: "queued" | "delivered" | "dropped" | "failed";
  readonly attempts: number;
  readonly reasonCode?: string;
}
```

投递状态属于独立宿主观测面。重试沿用 eventId，以 deliveryId 标识投递尝试/生命周期；具体重试与保留由宿主声明，不能让失败观察者递归收到自身失败事件。使用独立计数或受限健康通道报告投递故障，不复制底层异常原文。

队列溢出按预配置的采样/丢弃规则处理，记录 dropped 数与可判断的 sequence 缺口。不能为了指标完整性无界阻塞编译或占用内存；需要业务审计先落盘才能执行的宿主，应在可阻止模型的发送门禁确认审计状态，不能把普通观察者悄悄变成审批器。

seal 前已经发现的非关键遥测故障可以追加受控 warning；seal 后失败只能更新独立投递状态，禁止修改 CompileResult.diagnostics。发送门禁另行拒绝执行不改变“编译已经成功”的事实，应记录明确的宿主执行拒绝。

取消运行后可继续有限投递已经生成的最小失败通知，不接纳迟到处理器产生的新编译决策。投递排空、进程关闭和共享连接池由宿主管理；drain 的期限必须有限，不能因一个观察者永不返回使退出永久等待。

## 预算、时延与完整成本

BudgetReport 沿用 02/06：inputTokens 是完整规范请求，instructionTokens、messageTokens、toolTokens、overheadTokens 是不重叠解释性分摊；reservedOutputTokens 和 safetyMarginTokens 不算已消耗输入。整体 exact 不证明分项分别精确；分摊方法与 allocation 能力放在计数器配置/运行附件中。

时延使用宿主单调时钟测量阶段和端到端耗时，startedAt 只作运行和生命周期锚点，避免系统校时产生负时延。分别记录检索、处理、计数、重试与队列投递开销，P50/P95 的样本数、失败和取消包含规则由 13 定义。

摘要模型、目标模型和工具执行分别记账。编译预算不是最终账单，SDK inputTokens 不等于 provider 实际用量；失败或被取消的摘要请求也可能产生费用。缺失实际用量应标为 unknown/estimated 的观测状态，不能填零冒充无成本；不修改 02 的核心预算字段来塞入账单。

## 输入输出绑定与重放附件

02 的 RunManifest.inputBinding 记录 canonicalizationRevision、requestDigest、accessDigest，outputDigest 绑定最终 messages/tools/model。宿主保存与其对应的不可变请求和已验证授权记录；摘要非权限证明，不含内容档案，也不默认进入遥测。

requestDigest 覆盖原始请求，不代表初始化后 query/候选/工具收窄等钩子实际变换。重放附件关联有效变更顺序、配置、插件/处理器/计数器版本、外部输入、摘要产物和本次时钟；缺失依赖或非确定输出未固定时明确 partial。

不允许用任意调用者自报的相同摘要解释为“同一次可信编译”。发送门禁从可信保管的记录核对输入和规范输出，并检查当前授权、TTL 与版本适用性。删除依赖后的历史记录可以解释“为什么当时这么做”，不能继续承诺能够重新生成完全相同输入。

## 三个请求观测层

**D-10-05：分别观测 SDK 视图、宿主模型上下文和 provider payload。** 同一调用通过受控 requestRef/attemptRef 关联，避免把某个较早钩子的消息误当实际发送内容。

| 层次 | 观测位置与记录 | 可以支持的结论 |
|---|---|---|
| SDK 规范视图 | CompileResult.messages/tools/model、outputDigest 和来源 | 核心最终验证了什么 |
| 宿主 LLM 上下文 | 宿主消息转换、system/tool 配置完成后的输入 | 宿主是否重写、附加或丢弃 SDK 内容 |
| 实际 provider payload | 供应商参数构建或序列化完成、认证头剥离后的请求观测点，标明具体粒度 | 宿主准备发送的请求结构、角色/内容/schema 及复核预算；不能据此证明服务已收到 |

各层结构不同，不能直接比较摘要就判定相等；宿主记录明确转换版本和输入输出关系。某层无法观测时报告 missing/unsupported，不以 SDK 层日志代替。pi 对应真实位置和阻断限制由 [11](11-pi-integration.md)查证，本节不预先宣称插件接口已覆盖全部三层。

“已构建”“已尝试发送”“服务已接受”分别需要相应证据。发送前 payload 回调不证明网络送达；服务接收或接受请求还需传输、响应或服务端请求关联记录，且不能把供应商 SDK 后续添加的参数忽略为已经观测。

内容观测默认关闭。启用时仍排除凭据、认证头和未经授权的内容，限制存储访问与保留期。只保存长度或摘要可检查部分结构变化，但不能据此断言逐字内容未被修改；评估时必须说明证据粒度。

## 访问、并发与兼容

完整来源报告和重放附件的查询按当前主体授权，不能只拿 runId 就读取另一个租户的记录。字段级脱敏保护原始标识，假名化映射和摘要密钥独立控制；聚合指标限制维度和最小分组，避免通过细粒度计数推断敏感任务。

并发 run 分离来源图、sequence、诊断和缓冲；合并缓存装载事件不能把一个运行的内部信封或 call 项变成另一个运行的来源记录。克隆并行观察副本，消费者篡改自己的对象不影响其他接收端和已封存结果。

序列化事件采用独立版本信封；新增事件类型/字段需接收端声明兼容策略，未知事件不能成为编译失败恢复指令。核心安全 reasonCode 语义变化需要版本说明，不能静默把同一代码由“拒绝”改成“仅警告”。

## 验收方案（未执行）

| 场景 | 后续应采集的通过证据 |
|---|---|
| collect→摘要→裁剪→render | 每个候选有终局路径，最终消息双向映射完整，变换图无环 |
| 重复项和不同 ID 冲突事实 | 原始来源仍可追踪，排除原因不伪装成事实已核验 |
| 插件伪造 core.error 或在 reason 中放密钥 | 返回值被拒绝，默认遥测不含该文本 |
| observer 抛错、超时、重复、乱序及队列满 | 编译结果不被修改，去重/缺口和投递失败可定位 |
| compile.completed 投递失败 | 已封存 diagnostics 不变，独立投递状态失败 |
| schema/模型转换更改 system/tool 内容 | 三层记录显示转换关系，实际 payload 另行检查 |
| 相同版本但不同目标/授权，或消息封存后篡改 | 输入/输出匹配失败，不以版本相等放行 |
| 摘要取消仍有用量、provider 用量缺失 | 成本未知/估算明确，不记录为零费用 |
| 越租户查询完整报告、保留期删除依赖 | 访问拒绝；重放能力如实降级或报告缺失 |

## 开放问题

| 编号 | 当前提案与待决事项 | 所需证据与决策边界 |
|---|---|---|
| Q-10-01 | 默认最小事件与独立投递状态，未选统一遥测后端 | 首个宿主排障和丢失事件样例，决定接收端适配、采样及生命周期 |
| Q-10-02 | 完整来源图和断言 sidecar 默认由宿主保管 | 实际长任务记录体积、访问与删除要求，决定分段保存和查询协议 |
| Q-10-03 | 三层请求观测能力按集成声明 | pi 与至少一个 provider 的转换追踪原型，确认可取得的 payload 粒度及脱敏方式 |
| Q-10-04 | 假名映射、摘要及保留期限由宿主策略决定 | 数据分类和操作者角色评审，决定跨运行关联窗口和删除证明 |
| Q-10-05 | 审计落盘若为发送前置条件，由宿主门禁实施 | 宿主事务/审计可用性要求和故障实验，明确拒绝执行与编译终态的独立记录 |
