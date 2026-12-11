# 当前实现可用性评估

评估日期：2026-12-10。本文依据当前仓库源码、公开类型、示例和实施台账做静态评估；没有运行测试或模型调用。设计文档描述的目标能力不计为已实现能力。

## 结论

**当前实现适合作为内部 API/安全契约原型和受控本地 PoC，不适合作为真实 Agent Loop 的可直接替换层，也不能作为生产 SDK 使用。**

核心编译路径有较严的输入检查、作用域/快照绑定、授权回调、预算验证和结果封存；Planner、语义候选 Reader、状态/快照/事件端口和 dispatch 各有受限原型。整体仍缺少一个由 SDK 自身贯通的真实 Agent 闭环：接收可信输入、组装并裁切上下文、映射 Provider 协议、执行工具循环、发送前复核授权、处理失败与恢复。

| 使用目标 | 判断 | 依据 |
|---|---|---|
| 本地查看编译结果、研究数据模型和失败边界 | 可用 | `createEngine().compile()` 和示例能展示只读编译；结果标记为 `partial`。 |
| 在固定单进程应用里验证 API 概念 | 有条件可用 | 宿主需自行提供授权、快照、模型验证和计数回调；状态与素材能力有限。 |
| 做真实 Agent 的产品对照实验 | 首个有限垂直切片已完成 | `examples/vertical-slice/agent.mjs` 每次 GLM 调用前使用 Context Build/Planner 选择完整历史组，工具协议与执行由宿主处理；已有 8 对重复运行记录，但仍属于示例级小样本，不是跨任务正式验收。 |
| 把现有 message manager 换成 ContextBackbone | 仍不可用 | 垂直切片证明 SDK 可参与每次上下文选择，但缺少原生工具协议、Provider adapter 和 SDK 内工具循环；Context facade 仍拒绝非空 tools。 |
| 生产、多租户、长期记忆或 RAG 服务 | 不可用 | 没有生产授权后端、持久化语义索引、撤权闭环、真实 tokenizer/provider 适配和发送门禁。 |

## 开发者接入体验

### 已经可用

- Node ESM 包结构和子路径导出已经建立，最低运行时声明为 Node `>=20`。
- Core 有结构化编译结果和错误码；输入 JSON、模型配置、快照、访问对象、素材 authority/trust、必需项、计数能力等都有运行时检查。
- `createContext()` 提供 `add()` / `build()` 的简化外观，支持单进程内写入文本用户/助手消息并编译。
- Planner 接受受限 `context-plan/v1` 计划，校验候选 ID、必需项、动作种类及大小限制；Propose 模式可以在 Planner 调用故障时回退。
- Semantic Reader 提供固定快照的 lexical/recency 候选排序、范围检查、投影授权、取消/截止和大小限制。
- 声明文件与 package exports 类型导入有静态检查覆盖；本轮台账记录 117 项测试和 `npm run check` 通过。此处引用既有记录，没有在本轮重跑。

### 阻碍顺滑接入的因素

1. **“替换 message manager”尚未达到一站式 API。** Context 创建时要传入 scope、snapshot、access、model、计数器和多项授权/验证函数（见 [`src/context/index.js`](../../src/context/index.js)）。每个回调都属于宿主安全边界，示例中的回调只是演示夹具。
2. **Context facade 的覆盖范围很窄。** 当前公开操作只有 `add()` 和 `build()`，没有素材更新、删除或动态维护系统提示词的入口；`build()` 对非空 `tools` 输入直接拒绝。tool 消息、复杂多模态素材、Skill 动态加载和长期记忆写入没有完整接入路径（见 [`src/context/index.js`](../../src/context/index.js)、[`02-public-api.md`](02-public-api.md)）。
3. **接口形态仍偏底层。** 初次接入者需要理解 access、snapshotBinding、模型 capability revision、授权回调和计数能力等概念，且要自己搭配多个模块；还没有一个可直接用于主流 Agent Loop 的 adapter。
4. **20 个生命周期示例主要是设计/生命周期演示。** 它们能说明预期组合方式，不能当作 20 个已验证宿主集成。

## 功能闭环和运行能力

### 编译闭环：局部成立

Core 对候选做校验、授权、选择、消息构建、计数和封存，并产生 manifest、provenance、budget、diagnostics。它是可审查的本地编译原型，不表示结果可直接发送给模型。当前只允许受限文本指令/消息，非空工具定义被拒绝；工具授权和 Provider 转换尚未实现。

默认编译按顺序纳入可渲染候选，超预算时返回 `BudgetExceeded`，不会自动裁切或压缩。可选 Planner 可以选择和排序候选，但当前不会按预算自动制定选择方案（见 [`src/core/index.js`](../../src/core/index.js)）。

### Agent 闭环：SDK 内不存在

- SDK 没有调用模型 Provider 的运行时。
- SDK 没有执行 tool call 的循环，也没有把工具结果回写 Context 并重新 Build 的公共闭环。
- 当前 GLM 垂直切片在每次请求前调用 `createContext().build()`，由 SDK 选择素材并决定恢复哪些完整历史轮次；脚本自行维护 GLM 协议与工具执行。它验证的是有限 API seam 和单次任务可行性，不是通用 Provider adapter 或生产 SDK。

### 出站和授权闭环：未成立

`createSendGate()` 检查 SDK seal、绑定摘要并签发一次性本地 receipt，再提供状态转换接口；实现注释明确说明不调用 Provider，也不授权网络发送（见 [`src/dispatch/index.js`](../../src/dispatch/index.js)）。真实 provider 请求前的最终检查、撤权复核、依赖闭包、provider payload 校验和真实的零派发/错误收尾证据均缺失。

### 召回、持久化与预算：只有窄原型

- Semantic Reader 是进程内确定性 lexical/recency 检索；没有 LanceDB、embedding、混合检索、reranker 或召回质量基准。返回的是派生 projection candidate，权威正文仍需宿主读取并重新授权。
- memory、state 和 snapshot 目前是受限内存/固定快照端口，不提供多租户持久化、崩溃恢复或跨端口事务证明。
- Core 要求宿主提供完整计数器能力。示例用 synthetic counter；垂直切片使用字符启发式作为裁切预算，不能视为 Token 预算、Provider 精确 payload 大小或安全边界。
- 长期记忆、Skill 插件、Build hooks/plugin 扩展和互操作 Import/Export 尚未形成可用实现。

## 可用性评分（按当前代码，而非设计目标）

| 维度 | 评分 | 说明 |
|---|---:|---|
| API/数据契约原型 | 3/5 | 核心结构、错误、校验和类型已有一定完整度。 |
| 本地编译与失败边界实验 | 3/5 | 可用于受控输入，但宿主能力大量依赖回调，且仅覆盖文本子集。 |
| 初学者接入体验 | 1/5 | 配置项和安全概念多，没有低摩擦的真实 Agent adapter。 |
| 真实 Agent Loop | 2/5 | SDK 接入的 GLM 切片可每轮选择历史并执行真实工具循环；Provider 请求和工具执行仍是示例宿主逻辑，且没有重复评估。 |
| 生产安全与多租户 | 1/5 | 有拒绝式本地契约；无可信 Goal 来源绑定、真实授权后端或发送门禁证据。 |
| 持久记忆/RAG/扩展生态 | 0/5 | 关键 store、插件和生产适配器没有交付。 |

评分仅用于描述成熟度，不是运行质量或安全认证。

## 主要风险分级

### P0：对外可用性声明风险

- **编译成功容易被误解成“可安全发送”。** 现有 dispatch receipt 是本地流程记录，不具备网络派发授权能力。
- **Goal 信任来源没有绑定。** `CompileRequest.goal` 由调用方直接传入；digest 只能绑定值，不能证明值来自可信用户/宿主入口。
- **有限 GLM demo 可能被误认为生产 SDK 的端到端证明。** SDK 负责候选选择与编译，工具协议、Provider 请求和工具执行仍由宿主处理；工具和输入数据也是静态 fixture。

### P1：无法投入目标工作流

- 工具协议、Provider 适配、tool loop、严格发送门禁缺失，阻断真实 Agent 替换接入。
- 持久化、租户后端隔离和撤权一致性缺失，阻断多租户与长期记忆/RAG 生产服务。
- 预算基于宿主计数能力，当前没有真实 Provider/tokenizer 与复杂工具/多模态计数证据。

### P2：评估证据不足

- 真实 Agent 对照切片尚未形成可重复配对结果；现存 GLM 运行记录有超时和不完整配对，不能据此宣称质量、成本或延迟收益。
- 没有性能基准、召回真值集、跨租户隔离实验或生产运行数据。

## 当前 Go / No-Go

- **Go：**继续内部原型、接口演进、失败模式验证；将当前 SDK 接入的 GLM 切片用于产品验证；在固定单租户/进程内场景中研究编译与 planner 契约。
- **No-Go：**生产发布；声称可直接替换现有 message manager；将 dispatch receipt 当作发送许可；用于真实多租户记忆/RAG；将字符预算或 synthetic counter 宣称为 Token 预算。

## 建议的下一投资顺序

1. **把当前垂直切片变成可重复评估。** 固定任务、模型和工具，重复运行 baseline 与 Context 模式，保留所有成功/失败和 usage，独立评估任务质量、完整成本、延迟及开发者接入时间。当前单次运行显示最近优先裁切会丢失不可由工具重建的旧事实。
2. **把可信输入和发送边界放进同一条运行链路。** 为 Goal 建立宿主可验证来源绑定；将 compile result 绑定到实际 Provider payload；在发送前执行最终授权/快照/模型复核，并验证取消、失败和未知结果终态。
3. **用重复切片结果确定投资方向。** 取得足够的答案质量、工具调用正确性、完整成本/延迟和开发者接入证据，再决定长期记忆、Skill、RAG 或插件体系的先后。
4. **之后扩展持久化与多租户。** 先定义可测的租户隔离、撤权、删除和恢复要求，再接入 LanceDB 或其他索引；检索返回仍需基于权威源重授权和 hydrate。

## 证据和限制

- 实施事实以 [`IMPLEMENTATION-STATUS.md`](IMPLEMENTATION-STATUS.md)、[`GAP-CLOSURE.md`](GAP-CLOSURE.md) 与源码为准；方案文档中的能力不当作完成证据。
- 本轮为静态评估，没有运行测试、示例、GLM 调用、性能测试或安全攻击测试。
- 既有实施台账记录：117 项测试、`npm run check`、Semantic/Dispatch 示例通过。它们证明本地实现/契约可执行，不证明真实 Provider 集成、业务质量、生产安全或发布可用性。
- 自动安全审查拦截导致 Goal trusted binding 尚未实现；台账中已有记录，本评估不推断其根因或替代批准路径。
