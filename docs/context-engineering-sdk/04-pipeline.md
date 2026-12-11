# 04 编译管线与运行控制

对应原文第 7、9 节，依赖 [02 公共模型](02-data-model.md)和 [03 端口](03-ports.md)。本文为设计提案，阶段、配置和内部类型尚未实现验证。钩子注册细节见 [05](05-plugins-hooks.md)，预算算法见 [06](06-budget-rendering.md)。

## 四个宏阶段如何约束内部步骤

| 宏阶段 | 核心输出 | 资源策略可以决定什么 |
|---|---|---|
| Resolve | 固定目标、授权范围和快照，解析本轮适用的保留义务，装载并校验可用候选 | 在已批准来源中选择检索通道和候选上限 |
| Compose | 核验本轮目录的 select/rank 计划，组织工具事务和可选证据关系 | 根据未完成事项、证据缺口和余量选择工作集 |
| Fit | 对系统提示、工具 schema、消息协议和预留输出计数；保留完整强制组 | 对可选组排序、提取有出处的原句或丢弃重复项 |
| Finalize | 复核生命周期、权限、来源、协议和总预算，封存视图及 trace | 记录决策原因和未补足的证据 |

Compose 可请求至多一次补查。核心以相同租户、快照、授权和剩余预算重新执行 Resolve 的读取检查，为新候选绑定其来源版本；若重新规划，须使用新目录的绑定。禁止递归触发下一次补查。普通证据不足留诊断，当前强制组缺失或无法装入必须失败。该路径是目标设计，v1 Plan 只接受 select/rank。Dispatch 在宿主发送边界执行。 [公开扩展](16-build-extension.md)

## 目标与运行边界

管线把固定版本的输入转成可发送的规范请求包，同时保证任何扩展结果都不能绕过权限、生命周期、必需项、预算和协议约束。它只生成输入，不调用目标 Agent 模型或工具，也不推进业务步骤。

**D-04-01：每次调用建立独立运行。** 在任何异步读取前固定 runId、startedAt、作用域、快照绑定、可信访问上下文、模型配置、管线与插件版本。引擎中途重配置、当前分支变化或后台读结果不得改变这些值。宿主如需最新版本，应终止本次运行并创建新请求。

```mermaid
flowchart TD
    I[initialize 固定版本与能力] --> C[collect 读取与候选投影]
    C --> N[normalize 结构 生命周期 授权]
    N --> R[retrieve 数据源权限检索]
    R --> S[select 排序 去重 选择]
    S --> P[process 受控变换]
    P --> B[budget 候选组预算]
    B --> M[render 规范消息与工具]
    M --> V[validate 最终授权 预算 协议]
    V -->|仅可裁剪预算不满足且仍有次数| B
    V -->|通过| A[只读后置钩子 校验诊断追加]
    A --> Z[seal 封存返回]
    V -->|安全 协议 必需项失败 或预算无解| F[结构化失败]
```

图中的 normalize、最终 validate 和 seal 属于核心强制边界。检索、去重、摘要等业务阶段可以按策略替换或跳过，但核心检查不能随它们一起跳过。

## 只读运行上下文与受控状态

下面是内部设计投影，引用 02 的公共类型。它不作为插件可构造的公共 API；只读钩子视图省略授权凭据、来源证明和核心账本。

```ts
interface PipelineRunContext {
  readonly runId: string;
  readonly startedAt: string;
  readonly scope: ContextScope;
  readonly phase?: string;
  readonly step?: string;
  readonly snapshotBinding: SnapshotBinding;
  readonly access: AccessContext;
  readonly model: ModelTarget;
  readonly configurationRevision: string;
  readonly pipelineRevision: string;
  readonly plugins: readonly PluginRef[];
  readonly signal: AbortSignal;
  readonly deadlineAt?: string;
}

interface CandidateEnvelope {
  readonly item: ContextItem;
  readonly originScope: ContextScope;
  readonly boundRunId: string;
  readonly sourceBindingRef: string;
  readonly authorizationDecisionRef: string;
  readonly provenanceRecordIds: readonly string[];
}

interface RequiredObligation {
  readonly id: string;
  readonly expectedSourceItemIds: readonly string[];
  readonly applicabilityDecisionRef: string;
  readonly representation: "original" | "hostApprovedEquivalent";
  readonly approvedEquivalentIds: readonly string[];
  readonly policyDecisionRef: string;
}

interface CandidateView {
  readonly item: ContextItem;
  readonly provenanceRecordIds: readonly string[];
}
```

**D-04-02：信封由核心构造，类型形状不是权限证明。** collect 从受信任来源注册和 03 的绑定端口取得原始值，经结构与来源验证后才签入当前运行。插件提供的同名信封对象、source.ref、tenant metadata、decisionRef 一概不能自证授权。sourceBindingRef 的解析能力只在核心和宿主验证器中，不向可修改钩子暴露完整凭据。

phase/step 从固定的原始 CompileRequest 复制，省略状态也保留其含义；不能从后续状态猜测、被钩子改写或随宿主当前阶段改变。

ContextItem 不直接携带租户，故最终检查必须保留并使用内部 originScope 和授权决策绑定，不能只看已渲染文本。跨来源合并及摘要的派生信封记录全部输入绑定，访问范围取已授权输入范围的交集或宿主明确批准的组合；插件不能通过换 ID 洗掉限制。

合法祖先事件是 03 定义的目标分支可见投影：适配器验证祖先路径成员关系与继承授权，原始存储身份通过 source 保留。信封 originScope 若指向原始祖先分支，核心根据该投影证明确认其对本次目标 scope 可见，不能简单要求 branchId 字符串完全相等而误拒合法历史；也不能接受插件自行改写 scope 伪造投影。租户边界和显式禁止继承的权限仍不可跨越。

Manager 独占本次候选表、必需项账本、来源图、阶段尝试计数、诊断缓冲与资源句柄。处理器收到复制后的 CandidateView；阶段结果先进入隔离暂存区，验证完成才原子替换本阶段输出。一个变更批次失败不留前半批变更。

## 必需项账本

**D-04-03：当前适用义务独立于候选数组。** initialize 在 collect 及任何可修改钩子之前，依据可信、版本化宿主策略和固定 scope、phase/step 实例、runId、快照与请求，确定本轮适用的义务清单及预期来源/表示。清单与策略版本绑定，能够在候选完全缺失时仍检测缺失；预期来源可以是可信策略声明的来源集合或义务身份，不能由插件或候选自行证明。`RequiredObligation` 是该已判定适用义务的内部投影，其预期项可由策略解析，空数组不表示义务自动满足。

历史条目的 `required` 只表示其原适用期内的义务，不自动扩大至当前运行。来源收集后，核心依据可信来源和原实例绑定核对条目；已结束的旧 phase/step/call 项记录退出原因，可被排除，但它们不能消除宿主独立声明的仍适用的跨阶段义务。动态来源若可引入新义务，其规则及适用条件必须事先由可信宿主策略声明；核心核验来源后按规则登记，不能把插件自报的 `required` 当作撤销或授权依据。只有核心可登记与核销，插件删除候选、改 required=false、重命名 ID 或跳过阶段均不改变已适用义务。

| 事件 | 处理 |
|---|---|
| 历史 phase/step/call 义务已按可信实例结束，且当前没有独立跨期义务 | 记录 `phase_mismatch`、`step_mismatch` 或 `call_mismatch` 并排除旧项，不激活旧义务 |
| 当前适用义务的候选缺失、过期或作用域不符 | RequiredItemViolation / LifecycleViolation，不先过滤再成功 |
| 当前适用义务的候选未授权或来源失效 | AuthorizationDenied / RequiredItemViolation，停止 |
| 必需项被删选或摘要替换 | 仅已预授权等价表示可满足；否则 RequiredItemViolation |
| 必需项属于工具调用组 | 整组闭包进入预算与协议检查，不能只留下孤立结果 |
| 已批准等价项仍无法容纳 | BudgetExceeded，宿主调整任务或模型 |

TTL 是候选内容有效期，不自行决定业务义务是否结束：当前义务仍适用而候选在 `startedAt >= expiresAt` 到期时失败。宿主要撤销或改变义务，须通过可信控制路径提交明确、版本化的撤销/替代决定并以新快照重新编译；只有策略确认适用期已结束才可退出。本轮不接受插件临时批准新的等价表示；已获宿主事先批准的替代仍须当前有效、获得授权并满足同一义务。普通摘要 schema 验证不能证明语义等价。

## 阶段输入、输出与检查

所有阶段输出都携带来源记录增量及结构化诊断。表中“检查”由核心执行，不依赖阶段作者自觉调用。来源记录只能追加可验证链路，不能覆盖前序记录。

| 阶段 | 输入 → 输出 | 强制检查与典型失败 |
|---|---|---|
| initialize | request/options/配置 → 固定运行上下文、能力门面与当前适用义务清单 | scope 三方匹配、快照证明、可信策略/阶段实例、模型与工具配置；InvalidRequest / ConfigurationError / SnapshotConflict |
| collect | 固定事件上界、状态版本、指令 → 原始候选及信封 | 精确版本、流完整性、来源注册、重复 ID；SnapshotUnavailable / DependencyFailed |
| normalize | 原始候选 → 标准候选与排除记录 | 结构、authority 分配、originScope、时间/phase/step、必需账本；AuthorizationDenied / LifecycleViolation |
| retrieve | 规范候选、受限查询 → 新候选及外部依赖 | 数据源 ACL，结果重新走 normalize 门禁；越权返回失败，空数组与检索故障区别 |
| select | 全部有效候选、义务 → 有序候选组 | 去重冲突、稳定排序、必需项及调用组闭包；RequiredItemViolation / StageFailed |
| process | 已选候选组 → 变换后候选组 | 新 ID、来源链、权限不提升、生命周期不延长、义务满足；StageFailed / AuthorizationDenied |
| budget | 候选组、工具、模型 → 暂定保留集合 | 预留输出、安全余量、必要组可容纳；BudgetExceeded |
| render | 保留集合与映射 → messages/tools/model | 角色能力、完整来源映射、数据身份、工具闭包；ProtocolViolation / AuthorizationDenied |
| validate | 完整规范请求与内部绑定 → 通过或失败 | 最终授权、生命周期/义务、整体计数、协议及来源完备；安全失败不可降级 |
| seal | 已验证结果、受控后置诊断及内部绑定 → CompileResult；严格发送模式另建立门禁句柄 | 取消/期限、诊断白名单、复制封存、清除共享可变引用；严格模式还须封存最终依赖闭包并绑定 runId/outputDigest，失败则不可派发；Cancelled / DeadlineExceeded / 结构化封存失败 |

collect 可在固定输入之间并发读取事件与状态；合并使用配置声明的来源顺序和存储顺序，不能以网络返回先后排序。任何一项读取不完整都不产生伪完整视图。非关键可选来源降级必须在配置中预声明，且不涉及必需义务或安全失败。

normalize 对合法但过期的非必需项及已结束实例的历史条件义务记录排除原因；它不会删除原日志。当前适用义务即使无候选也不能因此退出；非法 schema、伪造来源和越界数据不视为“普通过期”，默认失败，以免隐藏适配器或安全缺陷。后续任何 add/replace 输出都重新执行同一门禁。

retrieve 的 query/limit/业务 filters 可以受控修改，但可信范围与 ACL 在核心保持独立。替换检索器或检索结果仍要绑定来源和固定依赖。retrieve 的可选性不能削弱宿主规定的必要证据：必要证据缺失时按义务失败。

process 默认执行确定性排序、去重和投影。模型摘要必须由宿主显式配置摘要能力，独立限制输入授权、出站数据、预算、超时和成本；处理器没有目标模型执行和工具能力。摘要输入或输出未固定时标记 partial，不因一次编译成功而宣称完全重放。

## 钩子、替换与强制重查

**D-04-04：先应用受控变更，再检查其全部下游影响。** 每个修改钩子的批次完成后，核心验证变更合法性并重新验证受影响候选；后续钩子才看到已应用结果。不能先把未验证对象放入共享候选表，再指望最终阶段清理。

| 操作 | 必须重查的边界 |
|---|---|
| add / replace ContextItem | 来源、作用域、结构、权限、生命周期、必需账本 |
| remove / select / summarize | 必需义务、工具组闭包、来源链 |
| 改 query 或 filters | 权限范围不扩大、大小/数量/期限限制 |
| budget 前可信策略收窄工具集合 | 宿主授权、能力匹配；冻结实际定义和顺序后进入 budget 并整体计数 |
| replace render | 所有消息映射、来源权限、整体计数、角色和工具协议 |
| skip 检索、去重或处理 | 以已检查输入透传或明确空结果，重新检查义务；不跳过核心检查 |

scope、访问上下文、snapshot、时间和目标模型配置不属于钩子可变字段。工具只允许由可信策略在首次进入 budget 前于宿主预授权集合内收窄，随后冻结实际集合、定义和顺序；渲染钩子及替换阶段不能再修改工具，预算预检、所有反馈 pass 和 outputDigest 使用同一集合。模型切换必须重新请求；不能仅修改渲染角色后继续沿用另一个模型的预算。

观察事件是只读副本，可并行投递；观察者抛错不改变编译结果，只记录遥测投递失败。stage.failed 不是错误恢复钩子。失败恢复只来自启动时可审阅的显式策略，且不能忽略授权、生命周期必需项、最终预算或协议失败。

05 定义完整事件表、优先级与冲突语义；本节只规定它们进入管线时必须经过的核心边界。

## 有界预算与渲染反馈

**D-04-05：整体计数以最终渲染为准，反馈次数有上限。** budget 可以先按估算挑选，render 生成完整规范消息后，validate 必须对消息、工具和已声明封装整体重新计数。messages 已含指令，不再叠加 systemInstructions。

图片等外部内容先通过宿主为本次运行授权的 resolver 固定版本或字节，再提供计数所需描述。计数器不能自行把 ImageBlock.ref 当任意 URL 发起网络读取；resolver 的访问限制、出站规则和迟到结果处理与其他依赖一致，无法固定时明确标记重放限制。

Engine 配置声明正整数 `maxRenderPasses`、最大候选数、内容字节数、工具数、变换产出数和阶段期限。它们是资源限制，不伪装为性能承诺；数值应由原型和宿主负载决定，未给出经过测量的默认值时拒绝缺失的必需配置。

只有“计数超过预算且仍有可移除非必需组”的情况允许从 validate 回到 budget：

1. 保持 request、快照、访问范围和工具授权不变；不重新收集或重新检索。
2. 记录当前尝试编号、计数、被移除组及原因，保留前次来源记录。
3. 严格减少保留的非必需候选组；不得增加内容、反复摘要或重新引入已排除组。
4. 每次重新 render 后重新执行完整 validate，不只检查 Token 数。
5. 无进展、必要组仍超限或达到 maxRenderPasses，返回 BudgetExceeded，原因分别标记为 no_progress、required_items 或 pass_limit。

排序、去重或摘要不能由反馈循环隐式再次运行；需要重新处理内容时，应由宿主创建新的编译请求和明确策略。预算阶段与渲染钩子的调用记录包含 pass 编号；非幂等插件不得假设每次编译只调用一次这些钩子。

协议错误、权限变化、必需项消失和来源断裂不进入裁剪重试循环。候选减少不保证最终 Token 严格单调减少，因此还需尝试上限；不能以“再试一次也许更短”无界执行。

## 最终验证与真正封存

**D-04-06：校验成功与结果可变之间没有隐藏窗口。** render 后，核心构造只读规范请求包并保留内部绑定，validate 使用同一对象快照。验证后 message、tools、model、budget、provenance、安全决策与 reproducibility 均不可被后置钩子修改。

validate.after 和 compile.after 只能返回追加的 Diagnostic 及 05 声明的非安全元数据。核心检查白名单、数量和大小，拒绝安全状态、消息、计数或权限字段；这类非法修改默认 HookFailed，不“尽力应用”。后置钩子拿不到原始可变结果引用，也不能把对象引用埋入追加 metadata。

seal 在受控追加完成后再做最终取消/期限检查，复制封存完整 CompileResult。严格发送模式还须由可信 `SendGateService` 封存用于发送时重新检查的受限最终依赖闭包，并将非公开 `SendGateHandle` 与本次 runId、outputDigest 绑定；句柄经可信宿主侧通道交付，不放入公开 CompileResult 或可修改插件视图。闭包的范围、绑定及发送时验证见 [09](09-security-privacy.md) 和 [11](11-pi-integration.md)。仅公开结果封存成功不足以使严格模式进入可派发成功：闭包不完整、句柄缺失或服务封存失败时，本次运行返回结构化失败，不对外发布可派发成功结果，清理已创建的临时门禁记录。所有必需封存步骤完成后才原子推进为 succeeded；具体跨组件原子性由实现保证，不能用类型声明代替。若钩子超时、取消或异常发生在 seal 前，返回失败，不返回曾经验证通过的半成品。seal 后的只读观察者投递不能修改成功包；其投递失败由独立遥测状态记录。

实际实现可以优化复制次数，但必须用引用篡改和迟到任务场景证明等价隔离。Readonly 和 Object.freeze 只解决受控对象的可变性，不隔离恶意同进程插件。

## 状态、取消与资源释放

| 状态 | 允许后继 | 规则 |
|---|---|---|
| created | initializing、failed | 尚无候选，可处理预先取消 |
| initializing | running、failed | 固定全部可信运行字段 |
| running | validating、failed | 每次阶段调用有独立 attempt ID |
| validating | running、postValidating、failed | 仅预算可按有界反馈返回 running |
| postValidating | succeeded、failed | 只能追加受控非安全字段 |
| succeeded / failed | 无 | 终态不可被迟到结果改变 |

取消信号由宿主 signal、总 deadline 和单阶段期限合成。调用开始前及 await 返回后都检查状态；run 终态后不再应用候选、计数或诊断变更。父取消传播到所有活跃阶段，不传播到其他 run 或共享 Engine。

单阶段超时先中止该次子信号，再按配置处理：默认停止；仅非关键依赖允许回退到已检查输入并记录降级诊断。总期限到达始终终止，不因单阶段声明可忽略而继续。安全失败与资源限制不能当作普通后端超时吞掉。

finally 路径关闭事件迭代器、释放本次分页/临时句柄、解除信号监听并封闭暂存区；不关闭宿主共享连接池。异步端口不合作时忽略迟到值，但这不能保证它停止 CPU、联网或外部摘要计费，需宿主隔离和限额。

所有已识别失败映射为 02 的 CompileOutcome 失败分支；底层错误仅以安全 reasonCode 和关联 ID 报告。用户可见的错误不包含可发送的部分消息、查询原文或凭据。宿主仍须捕获进程异常等非正常拒绝并禁止发送。

## 并发、恢复与宿主边界

同一分支可并发执行只读编译，但每次绑定自己的快照。版本发生变化不会修改正在编译的状态；宿主发送门禁决定是否拒绝旧结果。最终编译授权只证明固定运行上下文下的决策，不替代发送时检查当前撤权、TTL 和实际工具配置。

缓存命中也要验证作用域、访问范围、配置、模型能力及生命周期，并重建本次运行的有效来源绑定；缓存不能直接注入已封存的旧 run 成功结果。具体命中粒度、重新授权和重放规则见 08。

宿主调用模型和更新业务状态在编译之外；compile 的失败不会触发 StateStore.save、EventStore.append 或补偿事务。业务完成需要工具证据与宿主验证，不由阶段名称或 CompileResult.ok 推导。

## 验收方案（未执行）

| 场景 | 将来应采集的证据 |
|---|---|
| 指定旧版本同时发生新提交 | 所有读取停在固定 until/stateRevision，结果仍标注原版本 |
| 插件新增伪来源或跨租户候选 | 来源绑定或授权拒绝，模型与业务写调用数为零 |
| planning 必需项留在历史，进入 executing；step 变化或上一 call 结束 | 已结束实例的条件义务正常退出并有来源/原因；执行期当前义务仍完整验证 |
| 当前适用必需项缺失、到期、被删除或降级 required 标记 | 账本仍检测并失败，不先过滤后成功；TTL 恰等 startedAt 已到期 |
| 跨阶段硬约束的旧表示到期或宿主撤销/替代 | 仍适用且未有效替代时失败；仅可信版本化决定后新请求可按新义务编译 |
| replacement render 改 data 为 system | 核心权限/协议检查拒绝，不能依赖原渲染已通过 |
| 钩子反复增加文本导致预算不收敛 | 达到有界次数或无进展即失败，保留尝试原因 |
| 校验后钩子试图更改工具或预算 | 拒绝变更，无成功半成品返回 |
| seal 前取消与检索迟到返回同时发生 | 唯一终态为失败，迟到值不进入任何结果 |
| 严格发送模式下最终依赖闭包不完整、句柄缺失或门禁服务封存失败 | 不返回可派发成功结果，临时记录被清理，provider 调用数为零 |
| 两个租户并发、一个阶段超时 | 无共享候选/诊断污染，另一运行继续 |
| 编译成功后撤销授权或工具改变 | SDK 门禁拒绝时 provider 入口数为零；若 provider 参数门禁才拒绝，入口可已调用，受覆盖的传输尝试数为零 |
| 默认流程与可选模型摘要流程 | 默认无模型/工具/业务写调用，摘要仅显式能力且单独记账 |

以上均为后续原型方案。本次文档编写没有运行这些实验，不能据此宣称运行时保证已经成立。

## 开放问题

| 编号 | 当前提案与待决事项 | 所需证据与边界 |
|---|---|---|
| Q-04-01 | maxRenderPasses 与资源上限由宿主必填，尚无统一默认值 | 固定候选、长工具输出和不同模型封装的原型记录，决定合理上限及默认配置 |
| Q-04-02 | 来源绑定引用暂为内部能力，不稳定公开结构 | 两个来源适配器与摘要变换链样例，验证组合绑定和访问范围交集足够表达 |
| Q-04-03 | 非关键读取失败允许预声明降级，依赖分类尚需宿主确认 | 真实任务证明该来源不承担必需证据、安全约束或状态恢复职责，再允许降级 |
| Q-04-04 | seal 的复制/冻结优化不先承诺零复制 | 嵌套引用、getter、超时任务和并发篡改的隔离实验，决定可接受实现与开销 |
