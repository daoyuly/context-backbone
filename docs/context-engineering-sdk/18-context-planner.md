# 18 受约束的 Context Planner 与编译式上下文构建

本文记录小模型为动态上下文构建提出计划、由确定性 Runtime 校验和执行的设计，以及首个原型切片。接口仍属实验性 API；真实 Planner Provider、出站数据策略、生产安全和效果**未实现或验证**。底层模型、授权、租户隔离、协议、预算和封存仍以 02、04、06、09、11 为准。

## 与 Harness 的职责边界

Planner 是模型机制的一种实现。它只能从 Resolve 产生的已授权目录提出 select/rank，不能声明系统指令、工具许可、强制组或输入输出上限。认知资源策略决定是否启用 Planner、为它提供多少候选和剩余计算预算。Compose 执行最多一次有界补查，Fit 和 Finalize 重新验证全部不变量。Planner 失败按预设回退并记录真实成本，不能把模型提议当成事实或权限。

## 原型实现范围

当前原型实现 `context-plan/v1` 的纯数据 IR、SHA-256 输入/目录摘要绑定和 Runtime validator，并可通过 `Context` 的可选 Planner Capability 选择、排序本次已固定的内存消息素材。可信宿主可以为每次 Build 计算必需素材 ID；Validator 阻止计划移除这些项目，core 再校验它们最终进入结果。调用 Planner 前，Runtime 重新验证访问、模型目标、快照绑定和每个候选的来源/权限，并限制候选数与目录总字节数。Planner 的披露字段由 `plannerCandidateFields` 控制，默认只发送 `id/kind/role`，只有宿主明确加入 `content` 才发送正文。Planner 只能处理已发现素材 ID；最终入选项仍由 core 重新做授权、来源、生命周期和预算校验。`propose` 在明确分类为 `Unavailable` 的调用故障时回退到本轮全部素材，未知异常、非法计划、超限、授权/快照失败、输入取消和 deadline 不回退。

Planner 宿主适配器需要在解析模型响应前限制原始响应字节；Runtime 在解析后的 IR 上限制动作数、引用数、ID 长度和序列化大小。

该切片没有模型 Provider、检索、Skill/工具选择、可变 Hook、计划缓存或生产发送门禁。Context 仍沿用当前 goal 可信入口限制；本功能不会证明 goal 来源，也不会补足严格发送门禁。语义召回、LanceDB 可选适配器和每轮候选工作集的设计见 [19](19-semantic-projection-store.md)。API 示例见 [`examples/planner-api.mjs`](../../examples/planner-api.mjs)，运行测试和能力边界见实施台账。

## 问题与判断

动态上下文需要在消息、指令、Skill、工具、记忆和知识等素材中，按当前任务选择、查询、排序及组合内容。纯规则易于预测但难以表达语义匹配；让模型输出任意 JavaScript 则引入代码执行、不可控副作用、难验证行为和难以稳定重放等问题。

建议采用混合模式：开发者以静态 API、配置或未来的受限声明式 Context Program 定义素材、来源、策略、能力及允许动作；可选小模型 Planner 只对当前 Build 生成受约束的 `ContextPlan`；确定性 Runtime 校验计划，按固定管线编译为 View。模型是语义决策器，不是执行环境、权限主体或策略决策源。

```mermaid
flowchart LR
    P[Context Program 与可信 Policy] --> S[固定 Build 输入和能力目录]
    S --> L[小模型 Planner 可选]
    L --> IR[ContextPlan IR]
    IR --> V[Schema 与 Policy 校验]
    V --> R[确定性 Context Runtime]
    R --> CV[ContextView]
    V -->|拒绝或不可用| FB[预声明回退策略]
    FB --> R
```

```text
Context Program
  -> Planner（可选）
  -> ContextPlan IR
  -> Core 验证 / 能力收窄 / 预算检查
  -> Build: Resolve -> Compose -> Fit -> Finalize
  -> 封存 View + 来源 / 计划 / 预算报告
```

Planner 不替代 Build 阶段，也不需要成为所有请求的必经步骤。没有明显语义收益时，Context Program 可直接提供确定性选择，避免额外延迟、模型费用和不稳定因素。

## 稳定职责

| 部件 | 负责 | 不负责 |
|---|---|---|
| Context Program | 声明上下文目标、素材与来源、能力引用、可信策略、固定约束和允许的动态决策点 | 取代宿主认证，或在编译时隐式写入业务状态 |
| Planner | 将受限输入映射为符合当前 v1 IR 的计划，选择和排序已发现候选 | 构造新权限、修改租户/身份、访问未列出的数据、规划 v1 未定义的检索/Skill/工具动作、直接拼装任意消息、执行任意代码或工具 |
| Plan Validator | 校验 schema、版本、引用、能力范围、动作上限、政策不变量、输入绑定与结构完整性 | 信任 Planner 的自我声明，或把语义置信度当作授权证明 |
| Context Runtime | 执行已验证计划、保留来源与变换链、执行 Resolve/Compose/Fit/Finalize、检查必需项、预算和协议并封存 View | 因 Planner 失败而放松强制约束，或把未经验证的计划变成可发送结果 |
| Host | 提供可信 `access`、snapshot binding、模型/Planner 能力和调用门禁，负责最终模型调用与工具执行 | 将用户提供的 tenant 文本或计划字段当成可信访问能力 |

确定性边界指同一固定输入、版本化配置、Planner 输出及确定性依赖会产生可解释且可复现的执行结果；不意味着外部检索、模型 Planner 或供应商 tokenizer 天然确定。运行记录需显式标注哪些决策来自非确定依赖。

## Context Program 的边界

首版不建议引入“模型执行 JavaScript”的运行时，也不要求另造通用编程语言。优先复用普通 TypeScript/JavaScript 的静态 SDK 调用和既有可信 Policy；只把**需要语义判断的部分**标为 Planner 可处理的决策点。若后续证明配置作者确实需要跨语言配置，再设计受限、纯数据的 `ContextProgram` 声明格式，而不是 `eval` 字符串。

```ts
const program = defineContextProgram({
  id: "support-agent",
  sources: [conversation, productDocs, userMemory],
  skills: ["troubleshoot", "account-help"],
  tools: ["search-orders", "create-ticket"],
  policy: supportContextPolicy,
  planner: {
    mode: "propose",
    model: smallPlanner,
    decisions: ["select-skills", "rewrite-queries", "select-memory-scopes"],
    fallback: "deterministic",
  },
});

const view = await context.build({ program, goal: userInput });
```

以上是职责伪代码，不是现有 API。程序定义声明可用资源和权限边界，Build 固定本次输入后生成只读候选目录给 Planner。目录应使用不透明 ID 和必要描述，不能因为模型能看到名称就推定它可访问对应数据。Context 对消息和素材仍支持增、删、改；Planner 的一次性计划是编译输入或决策产物，不直接持有素材管理写权限。执行计划也不隐式修改长期记忆、Skill 激活状态、会话记录或宿主业务数据。

## ContextPlan IR

IR 是版本化数据契约，不是脚本。它描述“从本次已授权且已发现的能力中如何选择或调用”，不内嵌任意消息内容或可执行表达式。Runtime 在可信运行信封中至少绑定：`planSchemaVersion`、`programRevision`、`buildInputDigest`、`capabilityCatalogDigest`、`policyRevision`、Planner profile/model revision 和 prompt template revision。模型仅返回有界决策列表；这些绑定字段由 Runtime 依据本次固定配置写入，不接受模型自报值。验证时将计划和信封绑定，版本不匹配、输入摘要漂移或配置过期即拒绝，不允许沿用旧计划。

示意结构如下，字段和枚举待原型收敛：

```ts
type PlannerProposalV1 = {
  decisions: Array<
    | { kind: "select"; target: "candidate"; ids: string[] }
    | { kind: "rank"; candidateIds: string[]; order: string[] }
  >;
};

// retrieve, Skill/tool selection and include/exclude are reserved for a future
// schema version. They are not accepted by context-plan/v1.

type BoundContextPlan = {
  schemaVersion: "context-plan/v1";
  // Trusted runtime envelope; the model does not author these fields.
  binding: {
    buildInputDigest: string;
    programRevision: string;
    capabilityCatalogDigest: string;
    policyRevision: string;
    plannerProfileRevision: string;
    promptTemplateRevision: string;
  };
  proposal: PlannerProposalV1;
};
```

`context-plan/v1` 只接收本次 Resolve 已发现候选的 `select` 和 `rank`。首版检索查询、Skill 激活、工具子集和 include/exclude 不属于该 IR，避免“Planner 需要候选才能规划召回”的循环。首版补查由可信 Policy 在 Compose 发起，补查完成后生成新的候选目录并重新绑定计划。未来扩展必须使用新 schema 版本，不得复用 v1。

IR 不接收自报 `tenantId`、principal、ACL、access token、任意 SQL/vector filter、工具执行参数、完整系统提示词替换值或预算放宽字段。v1 不表达 Skill、工具或检索选择。未来 schema 如果增加这些动作，仍只能从可信能力目录中收窄，不能新增、改写工具 schema、扩大授权或执行工具。查询改写的内容仍作为不可信检索输入处理，检索结果重新执行来源、作用域、授权和生命周期门禁。自由文本 `reason` 可选且不参与权限或策略判断；更适合使用有限 `reasonCode`，防止把自然语言解释误认为证明。

IR 的每类操作需有 schema 上限：动作数量、数组长度、查询字节数、引用 ID 数、检索 limit、嵌套深度和序列化大小。重复或未知 ID、越界 limit、未知动作、旧 schema、不匹配的 digest、排序遗漏/重复、拒绝动作命中必需组、重复且冲突的指令均使计划验证失败或按显式可修复规则归一。校验不能静默扩大权限。

## 编译与验证顺序

1. **固定运行输入**：宿主提供并验证 `scope`、可信 `access`、`snapshotBinding`、Build 请求、程序/策略/管线/插件版本、Planner 能力和 deadline。必须义务先由可信策略确定。
2. **Resolve 候选目录**：只枚举本轮已授权、可用且可向 Planner 暴露的候选标识及策略允许的最小描述。必要时先对资料做授权后、最小披露的候选发现。未授权项不能靠不暴露 ID 解决，Runtime 仍须执行正式授权门禁。
3. **生成计划**：Planner 只获取完成当前决策所需的最小输入，返回符合 IR 的结构化数据。不得将内部密钥、授权凭据或不相关租户内容作为提示上下文。Planner 出站需绑定宿主批准的模型、数据分类、区域、保留策略和费用/延迟限制。
4. **验证计划**：核心验证版本和摘要绑定、Schema、目录引用、策略范围、必需义务、能力声明、所有限额及输入未过期。计划最多收窄可选集或选择能力目录允许的档位；不能放宽授权、扩大预算、改变目标模型、增加工具或扩大工具集合、降低必需性或修改可信系统/开发者指令。工具选择只可按策略从本轮已授权目录中选子集。
5. **执行计划**：Runtime 按固定顺序解析被选来源、Skill 和允许的工具子集，所有候选重新通过 04 的 normalize/source/access/lifecycle 门禁。并发来源按声明顺序合并；Rank 和显式优先级使用稳定 tie-breaker，不能依网络返回顺序决定。
6. **Fit 与封存**：预算以包含系统/开发者指令、消息、最终冻结的工具定义、协议封装和输出预留的规范请求为边界；Planner 不能更改预算配置。工具集合在 Fit 前由核心按计划和可信策略冻结，后续 Renderer/Hook 不得改动。必需组超限失败。之后仍完整执行 Finalize、协议检查和 seal；只有成功封存的 View 可被宿主发送。

上下文预算可在可信策略中分成硬上限和软目标。首版建议 Planner 不直接分配 token，而仅在策略批准的离散档位中选召回深度或可选来源；最终 Fit 决定纳入内容。将 Planner 纳入 token 预算需将其输入和输出 Token、重试与费用计入运行预算/总成本；不能把 Planner 的“预计 Token”当成最终模型请求计数。

## 公开扩展位置

Planner 最适合建模为可替换的**语义决策 Capability**，输出交由核心验证；其外围通过既有 Policy、Hook 和 Observer 配置，而不是单独建立一套扩展权限：

| 扩展点 | 用法 | 硬边界 |
|---|---|---|
| Planner Capability | 接入 GLM/其他受支持模型或纯规则 Planner；声明 schema 版本、输入数据分类、最大动作和超时 | 输出不自证权限；并行配置多个 Planner 要由 Host 明确选择或声明组合策略 |
| Policy | 声明允许的决策种类、来源/Skill 范围、最大检索深度、必需项、预算和失败模式 | Planner、插件和 Hook 均不能运行时改写可信策略 |
| Before-plan Hook | 收窄已授权目录、补充可公开的任务信号或修改受限 Planner 参数 | 变更经核心整批校验；不能扩大访问范围或放宽隐私约束 |
| Plan-proposed Hook | 对结构化计划提议合法的收窄、拒绝或排序修正 | 重新执行完整 schema、绑定、授权/义务与协议相关检查；工具仅能从已授权目录收窄；只允许稳定定义的 hook 顺序 |
| Observer | 记录计划摘要、动作、校验/回退和预算结果 | 默认不记录 prompt、正文、查询原文或凭据；不得改变 Build 终态 |

Plan Hook 的事件名与 schema 需纳入 05 的 Hook 注册、顺序、冲突、版本及整批变更验证规则。没有完成这项兼容设计前，首版可以先只支持单 Planner Capability、核心验证和只读 Observer，不公开可变计划 Hook。插件不能直接替换 Plan Validator 或跳过 Finalize。

## 失败和回退

回退必须在程序或可信 Policy 中预先确定，并在结果报告中标出。建议支持以下模式：

| 模式 | 行为 | 适用范围 |
|---|---|---|
| `disabled` | 不调用 Planner，走确定性规则 | 低延迟、可预测的简单 Agent |
| `propose` | Planner 提议，验证后执行；不可用时走确定性基线 | 默认实验/推荐模式 |
| `required` | Planner 必须成功并通过验证，否则 Build 失败 | 任务确实依赖语义路由、且调用方选择 fail-closed 时 |

Planner 状态分为 `Unavailable`、`Rejected` 和 `Denied`。超时、限流、暂时性供应商故障或无法解析的模型输出属于 `Unavailable`，在 `propose` 模式可以按预声明路线回退到确定性基线。Schema 非法、未知 ID、绑定漂移属于 `Rejected`。跨租户、权限撤销、快照冲突和必需义务不满足属于 `Denied`。`Rejected` 和 `Denied` 必须失败，不能通过存在基线而继续。必需来源/Skill 缺失、授权失败、跨租户绑定不匹配、快照冲突、必需义务不满足、硬预算超限、协议/最终验证失败以及总 deadline 失败不可静默降级。安全拒绝可以走确定性错误处理，不能把被拒计划当作空计划继续构建。

Planner 结果不可重试为止于任意更宽松策略；每次重试消耗同一 run deadline 和总成本预算，attempt 数有限。相同请求的计划缓存只能绑定完整输入摘要、能力目录版本、策略/程序修订、Planner 与提示版本、数据租户作用域和授权语义。缓存命中仍需重新检查当前权限和生命周期；跨租户共享缓存默认禁止。

## 可追踪和可复现

Build 报告应能够说明模型为何看到某些内容：

- 计划 ID、IR schema 版本、输入与能力目录摘要、Program/Policy/插件/Planner/提示模板版本。
- Planner 模型标识、调用尝试、延迟、输入/输出 Token 与费用（有数据时）、超时或回退状态；不持久化不必要的原始 prompt/输出。
- 每条计划决策引用的能力/候选 ID、Runtime 的接受/拒绝/归一结果、固定执行顺序和稳定原因码。
- 最终 View 中每个输出的来源链、变换链、生命周期/授权检查摘要、预算核算和未使用/排除原因。
- 结果重放等级：仅可重放固定 IR；可重放 IR 加固定来源快照；或仅能重新运行外部依赖。对无法固定的外部检索、模型输出、撤权状态或 provider 计数能力必须明确标记。

追踪本身受 09/10 的隐私和访问控制约束。摘要和 digest 可用于关联与检测版本漂移，不能替代完整性证明、授权证明或原始数据保留规则。

## 评估与阶段门槛

先以一个可重复的多轮工具调用 Agent 做垂直切片，再决定是否投资通用 Planner、长期记忆或插件扩展。对比同一任务、同一最终上下文预算和工具集下的：纯规则基线、小模型 Planner 提议方案、必要时的人工/Oracle 参考。必须保留失败及未知样本；不能只比较成功请求或单看 Planner 结构化输出有效率。

| 维度 | 指标或检查 |
|---|---|
| 接入易用性 | 从 message 管理切换到 Context 所需代码、概念数、调试定位时间和开发者完成率 |
| 任务效果 | 任务成功率、工具选择/参数错误率、必须事实召回和错误事实引入；盲评并单列失败 |
| 计划质量 | Schema 有效率、未知/越权引用率、计划被 Runtime 修正/拒绝比例、必需候选遗漏率 |
| 上下文效率 | 最终输入 Token、无关内容比例、裁剪率、跨回合重复率；固定 token counter/provider 配置 |
| 运行成本 | Planner+主模型+检索/摘要完整费用，成功任务成本，失败请求未知费用单列 |
| 运行体验 | Planner 与总链路 p50/p95 延迟、超时率、重试/回退率、并发稳定性 |
| 安全边界 | 未授权 ID、租户/会话交叉、预算放宽、必需项移除和工具越权的攻击夹具均必须被拒绝 |

晋级条件应预先登记且基于业务门槛：Planner 在任务效果或接入体验上带来可测收益，同时不突破预算、延迟、隐私和安全门槛。无显著收益时保留确定性 Context API，不因“可用小模型”这一点引入 Planner 运行时依赖。

## 决策和开放问题

**D-18-01：计划而非程序。** 小模型生成受限 IR；不会生成/运行任意 JavaScript，不直接生成最终 View。

**D-18-02：核心掌握安全和语义闭包。** Planner 只能引用本轮目录，可按策略收窄工具子集；核心重新验证所有内容、授权、必需义务、预算和协议。

**D-18-03：规则优先，Planner 可选。** 简单场景可完全跳过 Planner；默认不让所有 Build 多付一次模型成本。

**D-18-04：先做垂直切片再固化公共扩展 API。** 首版可从单 Planner Capability 和只读报告开始；Hook 及通用声明式语言等待证据。

| 问题 | 待证据或决策 |
|---|---|
| Q-18-01 | 最小 IR 动作集合、schema 版本和程序绑定字段；用多轮工具 Agent、RAG 和记忆样例测试是否足够且不会变成通用编程语言 |
| Q-18-02 | Planner 的实际模型/供应商、数据分类、出站政策、延迟与成本门槛；需取得真实授权和使用证据。“Jev”目前只作为用户提出的模型类别称呼，不绑定未经确认的产品/能力 |
| Q-18-03 | 纯规则基线与 Planner 失败回退条件、必需语义路由的 fail-closed 约定；需故障注入并核对错误终态 |
| Q-18-04 | Plan Hook 是否首版公开，以及与 05 的事件顺序、冲突、API 版本和插件能力注册如何一致；需多插件原型 |
| Q-18-05 | 计划缓存与来源快照能否固定、跨调用复用如何重新授权；需变更/撤权和跨租户缓存测试 |
| Q-18-06 | Planner Token、重试与其他检索/摘要成本如何归入统一预算和成功任务成本；需真实账单及 provider 计量对照 |
| Q-18-07 | 可编程声明是否需要独立 DSL，还是普通 SDK 配置足够；需观察首批开发者接入和编辑体验 |

本原型不声称模型已选定、评估已完成或生产安全已验证。候选 IR 只覆盖 `select` 与 `rank`；动作集合、Provider/数据出站政策、延迟和成本门槛、生产安全与真实任务质量仍需证据收敛。
