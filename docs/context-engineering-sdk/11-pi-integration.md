# 11 pi 集成与请求阻断边界

**历史查证范围：**本文对 pi 的源码路径、行号和行为描述来自此前参考工作区的静态查证。相关源码不在当前工作区，现不能就地复验；实施集成前必须针对实际宿主版本重新核对，不能将本文视为当前版本的支持保证。

对应原文第 9、12 节，依赖 [02 公共模型](02-data-model.md)、[04 管线](04-pipeline.md)、[05 插件](05-plugins-hooks.md)、[06 预算](06-budget-rendering.md)、[08 恢复](08-recovery-cache.md)、[09 安全](09-security-privacy.md)和 [10 观测](10-observability.md)。本文区分历史源码查证与集成提案；尚未编写集成代码、运行原型或验证模型调用阻断。

## 目标、范围与集成等级

集成应从当前分支恢复业务状态，使用 SDK 生成模型视图，并在 SDK 失败时拒绝对应目标请求。拒绝不应退回原消息继续调用，也不应让 Agent 永久等待。工具执行、真实权限及文件/网络隔离继续由宿主管理。

**D-11-01：按调用边界声明支持程度。** 扩展能改写消息不代表已经提供发送门禁；阻止一个 Agent 请求不代表覆盖进程内全部模型调用。

| 模式 | 当前事实 / 提案 | 可以评估的保证 |
|---|---|---|
| context 扩展投影 | 现有接口可改写 AgentMessage 数组；异常被捕获 | 尽力调整与观察，不能单独保证失败即阻止模型调用 |
| 目标 Agent 门禁 | 提案：宿主包装 streamFn，逐次编译并核对完整绑定 | 拒绝该 Agent 的下游调用，且错误事件流正常结束；待原型验证 |
| provider 最终参数门禁 | 提案：在转换完成、传输开始前执行可等待的检查 | 实际参数的预算、协议、授权与输出配置复核；需按 provider 实现/验证 |
| 全部模型出站控制 | 宿主统一能力/网络后端覆盖所有调用路径 | 还需覆盖压缩、分支摘要、插件直连与独立服务，非 streamFn 包装自动提供 |

宿主必须显式选择“SDK 接管目标请求视图”的模式。默认 pi 行为不能因为安装一个观测扩展就被静默替换。首个原型只支持可完整解释的消息/扩展组合，遇到不可追踪的变换应拒绝或声明该组合不受支持。

## 已查证的现状

以下行号用于定位当前工作区源码，属于静态查证；升级时重新核对，不作为永久 API 承诺。

| 位置 | 当前实现事实 | 设计影响 |
|---|---|---|
| [runner.emitContext](../../src/core/extensions/runner.ts)，675、691、704 行 | 克隆初始消息，串行调用处理器，catch 后 emitError 并继续，最终返回当前数组 | 处理器 throw 不能保证停止请求；先原地修改再 throw 也不能假定数组未变 |
| [runner.emit](../../src/core/extensions/runner.ts)，539–570 行 | 生命周期处理器异常同样被捕获 | 恢复失败不能只靠抛异常阻止后续执行 |
| [CreateAgentSessionOptions](../../src/core/sdk.ts)，41–72 行 | 高层选项没有 transformContext、convertToLlm、streamFn 注入字段 | 不能写成已有 `createAgentSession({ streamFn })` API |
| [AgentOptions](../../../agent/src/agent.ts)，35–63 行 | 低层 Agent 支持上述三个选项 | 可作为受控集成入口，但需自行处理会话、扩展及错误契约 |
| [Agent.streamFn](../../../agent/src/agent.ts)，117、132 行；[AgentSession](../../src/core/agent-session.ts)，214–215 行 | streamFn 为 public 可变字段；session 暴露 agent、sessionManager 的 readonly 引用 | 会话建立后包装字段在形状上可行；可靠生命周期组合仍是集成提案 |
| [sdk 转换](../../src/core/sdk.ts)，249、287、294–300 行 | 高层创建 Agent，调用 emitContext，再通过 convertToLlm；blockImages 设置可动态替换图片 | SDK 需纳入实际转换和设置版本，不能只比较 context 数组 |
| [agent-loop](../../../agent/src/agent-loop.ts)，213、218、221、233 行 | transformContext → convertToLlm → 组装 Context → streamFn | streamFn 拿到转换后的 systemPrompt/messages/tools，不是原始 AgentMessage |
| [StreamOptions](../../../ai/src/types.ts)，82 行 | onPayload 为同步 `(payload: unknown) => void` | 不能假定框架等待异步计数或把它泛化为可靠阻断协议 |

高层 SDK 的 transformContext 包装在 296 行只接收 messages，没有继续传递底层提供的 AbortSignal。集成自己的编译/恢复任务需使用宿主控制器和 streamFn 调用 signal；不能声称 context 处理器已经自然获得完整取消传播。

## 三层输入与真实调用链

现有调用链及本提案的门禁插入点如下：

```mermaid
sequenceDiagram
    participant S as AgentSession 与扩展
    participant A as Agent loop
    participant G as 宿主 streamFn 门禁提案
    participant P as provider
    S->>A: AgentMessage 历史及当前系统/工具配置
    A->>S: transformContext / emitContext
    S-->>A: 处理后的 AgentMessage 数组
    A->>A: convertToLlm 并组装 pi Context
    A->>G: model, Context, options
    G->>G: 新调用记录 固定输入 编译 绑定与转换核验
    alt 拒绝
        G-->>A: 正常结束的 error 事件流
    else 通过且支持发送边界
        G->>P: 封存转换后的 Context 与输出配置
        P->>P: 构建实际参数并执行 provider 复核
        P-->>A: 目标模型事件流
    end
```

| 观测层 | 内容与身份 | 不可作出的推断 |
|---|---|---|
| SDK 规范视图 | CompileResult.messages/tools/model、inputBinding、outputDigest、来源 | 不是默认 pi 的 Message 类型，也不直接等于 provider 参数 |
| pi LLM Context | 独立 systemPrompt、user/assistant/toolResult 消息及工具定义；记录转换版本与段级关系 | 已把 custom/bash/摘要变成 user 文本，不能无损反推原事件与业务状态 |
| provider 参数 | 供应商构建完成的请求参数及其后续封装说明 | 参数已构建不证明网络已发送或服务已收到 |

[messages.convertToLlm](../../src/core/messages.ts) 的 148–194 行把 bash、自定义消息、分支摘要及压缩摘要转换为 user 消息。SDK 的 source/trust/生命周期仍需单独的可信来源记录，不能从 user 角色恢复这些语义。

[OpenAI Completions](../../../ai/src/providers/openai-completions.ts) 的 107–109 行、[OpenAI Responses](../../../ai/src/providers/openai-responses.ts) 的 92–97 行、[Anthropic](../../../ai/src/providers/anthropic.ts) 的 238–240 行均在构建参数后调用 onPayload，随后调用供应商 SDK；Anthropic 后续还有对象展开。它们能定位准备发送的参数，不能等同完整网络字节或服务接收证据。

## 宿主组成与兼容策略

**D-11-02：高层包装由宿主掌控，不依赖某个 context 处理器最后运行。** 在会话可接收 prompt、steer/follow-up、生命周期处理器主动发起请求之前，安装唯一的 streamFn 包装，保留原下游函数的私有引用。绑定、重载和导航都通过同一宿主控制路径，防止重复包装及绕过。

包装字段是现有能力；安装/拆卸、并发门禁、导航锁及可信运行记录是本提案要新增的集成职责。插件若可任意改写 public 字段或直接联网，仍有宿主进程权限，不能用该包装隔离恶意插件。

低层 Agent 路径可在构造时显式注入完整转换链及包装后的 streamFn；它不自动获得 AgentSession 的持久化和扩展行为。高层路径不能通过不存在的构造选项替换私有 convertToLlm/transformContext，先采用受控包装原型，能力不足时再提出宿主 API 扩展。

| 已有宿主输入或变换 | 接管模式的处理提案 |
|---|---|
| 当前 systemPrompt 与 before_agent_start 修改 | 固定实际提示、可信来源配置、扩展版本及已应用顺序；作为已验证指令来源纳入，不丢弃或重复追加 |
| 当前 active tools | 固定实际定义和顺序，映射到 SDK ToolDefinition；首次 budget 前冻结，发送及宿主执行配置保持一致 |
| 当前用户目标、阶段、步骤 | 从可信 task 记录和获准输入取得；不让上下文散文或旧摘要替代权威状态 |
| context 的选择/改写 | 由受支持扩展适配器提供有效变换记录，并核对捕获 Context；未知或无法解释的变化严格模式拒绝 |
| blockImages 等动态设置 | 固定设置版本并纳入能力与转换策略；被禁图片不能被 gate 重新注入，必要图片无法表达则失败 |
| pi 额外消息及摘要 | 保留原类型/entry 来源和数据身份；无法恢复来源时不编造来源或声称完全重放 |

普通 context 事件不提供完整扩展变换来源协议，before_agent_start 也可能组合多个提示修改。因此首个原型应限定支持的扩展集合，由可信适配器逐项描述约束、来源和顺序。不能仅把最终文本冠以“宿主来源”就声称保留了所有必需约束；承担安全职责的扩展还需有可核验的成功记录，异常被吞时门禁应拒绝。

## 每次目标调用的门禁事务

以下为 integration-pi 内部提案类型，引用 02 的公共契约；它不是现有 pi 导出，不把调用许可塞入模型可见消息。

```ts
interface PiCallIdentity {
  readonly sessionId: string;
  readonly navigationGeneration: number;
  readonly attemptId: string;
}
type PiCallRecord =
  | { readonly status: "pending"; readonly call: PiCallIdentity }
  | {
      readonly status: "compiled";
      readonly call: PiCallIdentity;
      readonly outcome: Extract<CompileOutcome, { readonly ok: true }>;
      readonly sendGateHandle: SendGateHandle;
      readonly conversionRevision: string;
      readonly piContextDigest: string;
    }
  | {
      readonly status: "blocked";
      readonly call: PiCallIdentity;
      readonly reasonCode: string;
    };
```

**D-11-03：每次 streamFn 调用都创建新 pending，不能借用上次成功。** 工具执行后的下一次调用、steering、follow-up 和自动重试都必须走同一路径。记录保存在可信宿主闭包/服务中，不能接受插件 metadata、自然语言标记或自报 digest 作为 compiled 证明。

1. 门禁入口立即创建 attemptId 和 pending 记录，捕获调用参数的只读副本、当前导航代次及受支持转换配置；缺少初始化、恢复中或已经取消时直接 blocked。
2. 从可信 SessionManager、分支目录和 task 记录固定 scope/snapshot/goal/phase/step，并与当前调用的历史、系统和工具来源对应。不能只从已转换 Context 反序列化业务状态；未持久化的本轮输入/工具结果需有宿主受控的暂存来源及一致性绑定。
3. 在宿主短期串行读取屏障内取得快照与原始引用，完成后可以释放屏障并编译；外部独立状态仍需 02 的一致性证明。固定版本不因后续 append 被改成 latest。
4. 调用 SDK compile，保存本次成功或失败 outcome。严格发送模式经可信内部通道同时取得 [09](09-security-privacy.md) 的 `SendGateHandle`；封存依赖闭包失败、句柄缺失或不能关联成功结果时一律 blocked。异常也转为 blocked；context 钩子先前运行过不授权跳过这一步，失败时不发送捕获的旧 Context。
5. 只接受可信 SDK 成功结果，核对 02 的 requestDigest/accessDigest/canonicalizationRevision 及原始不可变记录，核验 outputDigest 对应完整有序 messages/tools/model。摘要匹配不替代当前权限和来源验证。
6. 将规范包通过已批准、版本化的适配器转成 pi Context；提取系统指令一次，映射 tool→toolResult、callId→toolCallId，并保留来源 sidecar。不支持的 developer、thinking/多模态或工具 schema 转换按 06 拒绝，不能静默降级。
7. 对比捕获的实际输入、可信扩展变换记录及拟发送转换包，解释所有增删改。接管视图可按明确策略过滤历史，但不得无记录地丢掉 before_agent_start/其他 context 的必需约束。无法解释则 blocked。
8. 使用本次 `sendGateHandle` 调用 09 的可信 `verifyForDispatch`：验证封存结果与完整目标/访问绑定，重新检查最终贡献项及派生输入闭包的当前授权、生命周期/TTL、来源版本和分支继承。宿主同时核验导航代次、版本接受策略、实际工具定义及输出配置；异步检查返回后再次检查取消和代次。模型 ID 字符串相同不足以证明目标相同。服务不可用、句柄过期或不匹配、闭包缺失时 blocked 或重新编译，不能只比 digest 放行。
9. 原型要求 SDK 实际工具集合与捕获的宿主活动集合一致。需要收窄时，宿主先在受控边界更新活动工具后重新编译，不在渲染或 gate 中偷偷改变执行配置。输出额度按 06 映射并等待 provider 最终复核。
10. 条件满足才把本次记录消费为一次下游派发，传递封存转换包及取消信号；之后的失败不复用该许可。发送记录与 compiled 事实分开，编译成功不代表已经发送。

门禁可在每次调用内部完成编译，避免通过 context 事件传递一张容易陈旧的“许可”。捕获的 Context 是核对宿主实际变换的证据，不是可信快照的替代品；输入缺少必要来源时，即使文本看起来完整也不能放行。

对给定分支的多个恢复/编译任务使用独立 attempt。单个 Agent 的发送串行化，重复进入或重入默认拒绝/排队到明确边界；不同会话的记录不共享。一个 pending 超时不会留下可以被下一调用捡到的 compiled 状态。

句柄由可信宿主持有，不作为模型可见消息或插件可复制的授权令牌；全部配置的门禁完成并开始传输，或拒绝、取消、导航后按 09 释放。SDK 门禁消费的是一次 provider 入口资格，不妨碍同一 attempt 在 provider 参数门禁用同一有效句柄再次复核；该复核不能产生第二次入口资格。进程重启后默认失效；仅在可信服务完整恢复绑定并再次授权的情况下允许继续，否则重新编译。provider 参数门禁需另核对参数关系；复核不能消除到传输之间的所有时间差。

PiCallRecord 仅描述编译资格，发送侧另外维护派发记录；不能把其 compiled 状态当作完整调用状态机。发送侧提案采用以下边界：

| 发送侧状态 | 允许的后续动作与记录 |
|---|---|
| 等待检查 | 可以取消或拒绝；尚未调用下游，不产生发送事实 |
| 已消费资格 | 在本地串行边界标记 attempt 已消费，再开始下游调用；相同 attempt 不可再次派发 |
| 下游已开始 | 传播 AbortSignal，采集传输证据；不能再承诺取消一定阻止服务接收 |
| 已终止 | 区分本地拒绝、取消、下游成功和下游失败，结束事件流并释放本地资源 |
| 结果未知 | 连接中断或宿主崩溃导致无法证明远端结果；保存已有证据，不自动复用资格 |

本地“消费后派发”的顺序只能防止同一可信进程路径重复使用资格。消费后、下游开始前崩溃可能导致没有请求；下游开始后崩溃可能留下结果未知。跨进程恢复和 provider 内部重试不能据此宣称恰好一次，重试必须使用新 attempt，并按原文的结果未知边界处理。

导航取消发生在发送前时，应等待本地检查任务结束或使其迟到结果失效；取消已经开始的传输时，只能报告本地取消及已知传输阶段。工具副作用仍由宿主工具执行器独立授权和记账，模型请求取消不回滚已经执行的工具。

## 拒绝时的正常错误收尾

**D-11-04：拒绝应返回完成协议的错误流，不能只 throw。** [agent-loop](../../../agent/src/agent-loop.ts) 的 37–52、81–89 行以异步 IIFE 运行循环，未在该 IIFE 附加 catch；141 行直接等待 streamAssistantResponse。静态上不能把 transformContext/streamFn 的 reject 当作已验证的正常收尾路径，存在未处理拒绝或事件流不结束的风险。

[Agent](../../../agent/src/agent.ts) 的 450–550 行虽有外层 try/catch/finally，但它消费的是返回的事件流；不能据此认定内部 IIFE 的拒绝一定传播到外层 catch。本次未执行悬挂实验，风险仍需原型验证。

[AssistantMessageEventStream](../../../ai/src/utils/event-stream.ts) 的 68–86 行已有 error/done 终态及工厂；[消息事件类型](../../../ai/src/types.ts) 的 208–220 行定义 error 事件携带 AssistantMessage。[agent-loop](../../../agent/src/agent-loop.ts) 的 271–288 行消费该终态，144–148 行在 error/aborted 时产生 turn_end、agent_end 并结束循环。

门禁拒绝的适配器应返回一个有效 AssistantMessageEventStream，构造无工具调用的 assistant 错误消息，push 一次 error 终态并结束流；result() 和异步迭代都必须完成。普通拒绝使用 stopReason=error，真实取消使用 aborted；具体开始事件是否需要发送以该事件协议和消费路径为准，不伪造模型文本或工具成功结果。

目标 provider 未被调用时，这次目标调用的 usage 可以为零，并在宿主记录中标为本地拒绝。此前摘要或其他出站费用仍单独记录，不把整项任务成本填零。错误正文采用固定安全文案，例如 `SDK_SEND_DENIED`；真实分类和详细原因保存在受控门禁记录，不能把密钥、路径或底层异常原文送入模型历史。

该错误流只是已查证接口上可实现的提案，尚未证明所有消费者、UI、RPC 和自动处理分支都正常结束。转换、鉴权解析等发生在 streamFn 入口之前的异常也不由此包装自动覆盖；完整集成需要宿主补充可靠的前置错误收尾契约，或明确限制支持范围。

## 重试、压缩与其他模型出站

[AgentSession._isRetryableError](../../src/core/agent-session.ts) 的 2083–2094 行按 errorMessage 的正则识别重试，2165 行重新调用 agent.continue。安全拒绝不能把包含 `connection error`、`500`、`rate limit` 等词的底层错误直接放入该字段，也不能把 SDK 的 `retryable` 当成目标模型重试许可。

首个受控原型显式关闭自动重试并记录设置；现有 `setAutoRetryEnabled` 位于 2205 行。后续需要重试时，宿主应以结构化错误分类决定，不为一轮临时修改共享设置来竞态绕过分类。每次重试仍重新进入 gate、固定新 attempt，并检查撤权和导航代次。

门禁本地预算拒绝不应匹配 provider 的上下文超限文案，否则可能意外触发压缩。初始原型还应禁用自动压缩，并限制会主动生成摘要的导航路径；`setAutoCompactionEnabled` 位于 1758 行。这些是原型运行配置要求，本次没有修改用户设置。

[generateSummary](../../src/core/compaction/compaction.ts) 的 557 行、同文件 795 行的 turn 前缀摘要，以及 [generateBranchSummary](../../src/core/compaction/branch-summarization.ts) 的 321 行直接调用 completeSimple，未经过该目标 Agent 的 streamFn。插件还可能直连模型。因此“拒绝时零调用”必须注明统计的是**该目标请求的下游 provider 调用**；要约束全部模型出站，宿主须另外统一摘要能力/传输后端或禁止这些入口，分别记账并验收。

## provider 最终参数门禁的剩余缺口

**D-11-05：onPayload 是现有观察点，不直接作为通用异步门禁。** 已查证的三个 provider 在同步回调后发起供应商 SDK 调用；同步 throw 在这些代码位置可能阻止该次调用，但这不是跨全部 provider、传输和重试路径的公共阻断契约，仍需逐项原型验证。

异步 onPayload 返回的 Promise 不会因为 void 类型而被框架等待。需要远端精确计数、异步权限/审计检查时，应由宿主增加“构建参数→await 最终检查→封存→发送”的 provider 适配层或正式中止契约。不能先启动发送，再等待一个观察者得出拒绝。

检查还要位于所有会修改参数的回调之后；原有 onPayload 接收可变参数，不能在检查后继续让其他回调改正文或 tools。必要时拒绝不受控回调组合。不同 provider 的 schema、system 身份附加项、输出限制及内部重试要分别记录能力，尚无验证的 provider 不标记已支持严格最终请求门禁。

验收使用两个明确的计数边界：SDK/目标 Agent 门禁拒绝时，目标 provider/下游 streamFn 的入口数为零；provider 最终参数门禁在构建参数后才运行，provider 入口可以已经调用，此时拒绝要求所覆盖的网络传输尝试数为零。传输计数必须覆盖相关 provider 内部重试及旁路，缺少有效观测则为不可判定，不能凭没有日志填零；对应错误流仍须正常结束。

10 的三层观测通过受控 attemptRef 关联，按配置保存脱敏内容或摘要。参数构建、传输尝试、服务接受分别采集对应证据；onPayload 本身不证明服务收到。秘密鉴权头不进入普通 payload 日志。

## 会话、分支与业务状态恢复

**D-11-06：恢复读取 manager 的选中祖先路径，发送许可随导航失效。** 宿主在执行 new/switch/fork/navigateTree/reload 前先关闭旧门禁、递增 navigationGeneration 并取消旧恢复/编译；操作完成后固定新目标，恢复成功才重新进入可编译状态。仅在事后事件里抛错误无法替代这一流程。

| 事件/操作 | 当前源码时序 | 恢复要求 |
|---|---|---|
| session_start | [bindExtensions](../../src/core/agent-session.ts) 1767–1784 行触发；不是所有创建方式都自动执行一次 | 宿主初始化显式执行；处理幂等，不重复追加状态 |
| reload | 同文件 2058–2071 行重建运行器，在存在 bindings 时再发 session_start | 清除旧运行和版本缓存，不能依赖事件必定到达；包装安装检查幂等 |
| session_switch / resume | 2348 行载入新 manager，2356 行发事件，2365 行才 replaceMessages，之后还恢复模型 | 读 manager，不读仍可能旧的 agent.messages；待宿主操作整体完成后编译并核对最终模型 |
| session_switch / new | 1153–1180 行 abort/reset、新 session、可选 setup 后发事件 | 不继承旧 task 的运行许可，按新目标选择初始权威状态 |
| session_fork | 2443–2464 行以选中 user 的 parent 建立新会话，发事件后按配置 replaceMessages | 选中 user 内容用于编辑重发，不在继承路径中；处理首条 user 的空路径和 skipConversationRestore |
| session_tree | 2621–2658 行移动 leaf/可能加摘要与标签，replaceMessages 后发事件 | 使用事件实际 newLeafId/current manager，不能直接把 UI 选中项当最终 leaf |

SessionManager 的 [appendCustomEntry](../../src/core/session-manager.ts) 886–897 行把状态条目挂到当前 leaf 并推进 leaf；扩展 appendEntry 在 [AgentSession](../../src/core/agent-session.ts) 1911 行绑定到它。故 leaf 是变化的位置，不能直接当逻辑 branchId。`branch()` 在 1111 行只移动 leaf，不删除旧条目；createBranchedSession 在 1156 行复制目标祖先路径并于 1166 行生成新 sessionId，标签还可能改变最终 leaf。

| pi 数据 | SDK 映射提案与限制 |
|---|---|
| getSessionId() | 对应 sessionId；fork 后重新取得，不继续使用旧值 |
| 当前 leaf/目标祖先路径 | 作为事件位置及固定读取依据，不是永远不变的 branchId |
| 逻辑分支 | 宿主分支目录记录稳定身份、父路径和 fork 基点，按08验证成员与继承授权 |
| 自定义状态 entry | 携带显式 schema/业务状态版本；原始 entry 身份作为来源，不自动等于事件应用游标 |
| policy/authorization/config 版本 | 由宿主可信配置管理，不从聊天摘要或文件修改时间猜测 |

恢复先验证目标 leaf 存在及完整祖先链，再调用 [getBranch](../../src/core/session-manager.ts)（1021 行）获取该路径。按顺序扫描获准 customType，验证 schema 和来源，取得该路径有效的权威状态，或按 08 的 appliedEventCursor/reducer 重建派生状态；不能扫描整个 getEntries 后取最后一个自定义条目。

custom entry 在 [类型说明](../../src/core/session-manager.ts) 86–99 行明确不参与 LLM 上下文；buildSessionContext 的 307–414 行解析路径上的模型、压缩和消息，不是业务 TaskState reducer。压缩 firstKeptEntryId 不代替业务已应用游标，摘要也不能复活失效状态或证明步骤完成。

buildSessionContext 在 322 行对显式 null 返回空上下文，但 329–331 行在找不到非空 leaf 时会回退到最后一条 entry；getBranch 的未知起点也可能返回空路径。适配器须先区分合法空 root、缺失位置与真实空历史，未知目标直接 SnapshotUnavailable，禁止利用这些便利回退模拟精确版本读取。

compile 只读，恢复处理器不为“补充初始化”自动 appendEntry。宿主真正提交状态时，沿用 03 的并发/提交结果未知边界；pi JSONL 的形状相近不证明它已经满足 EventStore 原子批次、幂等键或跨存储一致性契约。首个只读适配原型须明确缺少的写能力，不声称完整端口兼容。

## 原型路径与验收门槛（全部未执行）

原型按固定内存输入与 mock 下游流开始，再接入受控会话及一个明确 provider。先限定扩展、消息类型、模型/输出配置，关闭自动重试/压缩和其他未受控模型入口；逐项增加能力，不能将 mock 的零调用结果直接外推到真实传输。

| 场景 | 后续必须同时采集的证据 |
|---|---|
| 编译授权失败、预算失败、钩子异常或未知 outcome | 当前目标下游调用数=0，error/result/迭代完成，Agent 产生终态且不悬挂 |
| context 抛异常或在抛错前修改数组 | 不因 runner 继续而用旧消息发送；捕获变化无法解释则门禁拒绝 |
| 工具后第二次调用、steer、follow-up、重试 | 每次新 attempt，旧 compiled 不复用，消息/工具/输出配置匹配 |
| 编译中切分支、撤权、TTL 到期或工具变更 | 迟到结果不得派发；导航代次与当前权限失败时该目标调用数=0 |
| system/context 必需约束、动态 blockImages、未知转换 | 支持的来源与顺序可核验；不能静默丢失约束或重新注入禁用图片 |
| 两分支各自更新状态、返回旧分支/root | 状态仅来自所选路径；合法空 root 不读其他分支，未知 leaf 显式失败 |
| fork 首条/普通 user、skipConversationRestore、switch/reload | session/branch/版本映射准确，处理幂等，不读旧 agent.messages |
| provider 附加 system/schema、thinking 改输出及参数回调篡改 | provider 入口可已调用；最终可等待检查先于传输，拒绝时受覆盖的传输尝试数=0，分别记录入口、传输与三层观测 |
| 检索结果或摘要输入封存后撤权/TTL 到期，或句柄过期/存储不可用 | 09 服务逐项复核拒绝或重新编译；SDK 门禁拒绝时目标 provider 入口数=0；不能只凭 outputDigest 放行 |
| gate 内异常、入口前转换/鉴权异常、取消或下游流异常 | 区分包装可收尾与宿主剩余缺口，不预先宣称所有路径正常；各路径不得无限等待 |
| compaction/branch 摘要和插件直接调用 | 独立统计与门禁；目标 Agent 的零调用不冒充所有模型出站为零 |

只有真实支持路径按拒绝发生的层次分别证明 SDK 门禁零 provider 入口或 provider 参数门禁零传输尝试，并验证正常流收尾、绑定匹配、分支恢复和最终参数检查后，才能声明该配置支持相应集成等级。当前产物只是方案；12 将把这些门槛编为可行性与故障验证计划。

## 衔接、兼容与开放问题

SDK 公共类型使用02，插件变换使用05，预算和协议使用06，分支/缓存使用08，可信能力与发送撤权使用09，三层观测使用10。integration-pi 依赖固定宿主能力版本；升级 pi/provider、启用新扩展或改变消息转换都需重新声明兼容范围，不把内部字段可访问性当长期稳定 API。

| 编号 | 当前提案与待决事项 | 所需证据与决策边界 |
|---|---|---|
| Q-11-01 | 高层 streamFn 包装与 gate 内逐次编译为首个受控方案 | 真实 session 的初始/工具后/导航/取消调用追踪，确认可靠安装及全部目标路径覆盖 |
| Q-11-02 | 业务 branchId 与变化 leaf 由宿主目录映射 | fork、root、标签、状态 append 与跨 session 恢复样例，决定稳定目录持久化格式 |
| Q-11-03 | 普通事件缺少强制失败和完整变换来源契约 | 必需扩展失败及组合顺序原型，决定增加正式中止/来源接口还是限制支持扩展 |
| Q-11-04 | 错误事件流可据现有类型构造，但正常收尾尚未验证 | Agent/UI/RPC 和入口前异常实验，确认是否需修补宿主异步异常传播/终态契约 |
| Q-11-05 | provider 最终异步门禁不是 onPayload 的现有保证 | 至少一个真实 provider 的构建/检查/发送与重试追踪，再决定公开可等待门禁 API |
| Q-11-06 | 首版关闭自动重试/压缩，其他模型出口另控 | 类型化拒绝分类、独立摘要能力和实际出站清单，决定可安全开放的自动化配置 |
