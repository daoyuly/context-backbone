# SDK 实施状态

更新时间：2026-12-10（Asia/Shanghai）。本台账于 11-16 初始化；当前是本地原型与契约逐层补齐阶段，SDK 尚未达到生产交付门槛。缺口收敛矩阵见 [GAP-CLOSURE.md](GAP-CLOSURE.md)，规则见 [IMPLEMENTATION-LOOP.md](IMPLEMENTATION-LOOP.md)，设计复查与既有 Q 编号见 [PROGRESS.md](PROGRESS.md)。

## 2026-12-10 设计与证据更新
## 2026-12-10 设计 Review 修订

本轮将 `context-plan/v1` 收窄为候选 `select/rank`，首版补查由可信 Policy 发起；Planner 的 `Unavailable` 可在 propose 模式回退，`Rejected/Denied` 必须失败。Hook 对无显式依赖的竞争写入统一报冲突。预算设计新增跨阶段 `ResourceLedger`，生产发送设计新增共享状态绑定的 `SendGateHandle`。当前运行时尚未实现完整账本、跨实例门禁或 v2 Planner。


[整体评审](25-model-harness-architecture-review.md)采用模型机制、Context Engineering 和认知资源管理三项职责。当前可运行文本 add/build、有限 select/rank、进程内 Reader 与绑定发送；原生工具协议由示例宿主映射。评测结论限于相应配置与样本。完整认知资源策略、生产 ACL、持久记忆、通用 Skill 与可发布插件协议仍待实证。

已有 [GLM 多轮配对记录](../../examples/vertical-slice/RUN-2026-12-08.md)及[长文本策略复测](../../examples/longbench/SWEEP-2026-12-10.md)。后续先比较同预算下的关键事实、原生工具事务完整性与 provider 实际账本；再固定资源策略，测试额外模型机制是否值得引入。

## 2026-11-18 状态补充

SDK 工程、公共 API 和生产能力仍未交付。后续新增了 [20 个生命周期演示](../../examples/lifecycle/README.md)和 GLM 垂直切片；该段历史说明记录的是当时独立探索版本，2026-12-08 已将切片改为有限使用 Context API，详见下文。示例仍不是生产安全边界。

GLM `glm-5.3` 的一次全历史基线完成四轮，返回输入 3,007、输出 661 Token；一次受限上下文运行在第三轮因字符预算不足退出，调整预算后的两次运行分别在部分轮次后请求超时。失败请求的费用未知；尚无完整的配对结果，不能推断质量、成本或延迟收益。以上为会话中记录的探索结果，尚未建立持久化实验记录或独立评估。

当时提出的配对评估已在 12 月执行，结果见上方运行记录。开发者接入耗时和生产宿主撤权仍待验证。

## 2026-12-08 SDK 接入的 Agent 垂直切片

`examples/vertical-slice/agent.mjs` 已改为每次 GLM 请求前调用 `createContext().build()`；SDK 的必需 Planner 选择完整会话轮次，宿主依输出素材 ID 恢复并发送原始 GLM 消息组，从而保留 assistant tool call 与 tool result 协议。system/tool 定义、Provider 请求映射和工具执行仍由示例宿主负责。该边界是当前 Core 不支持原生工具协议和非空工具定义下的有限集成，不代表通用 Provider adapter。

2026-12-08 对配置的 `glm-5.3` 执行了三次单次探索运行：默认 6,000 字符 Context（输入/输出 3,321/902 tokens，约 16.2 秒）保留全部历史并回答三个目标事实；3,000 字符 Context（3,039/797 tokens，约 15.6 秒）成功裁切，但最终丢失首轮不可从工具恢复的 `CEDAR-42`；全历史 baseline（3,076/642 tokens，约 12.7 秒）回答三个目标事实。结果记录见[运行记录](../../examples/vertical-slice/RUN-2026-12-08.md)。这是小样本功能验证，不足以推断质量、成本或延迟收益；授权/计数均为演示夹具，尚无生产安全证据。

## 当前恢复点

- 当前层：L0 工程与契约、L1 受限只读编译仍在进行，尚未满足整体门槛。
- 下一切片：扩充原生工具组、provider 计数和失败路径夹具，在已有重复切片上验证关键事实保留与接入耗时。真实宿主身份/ACL、pi 最终阻断和生产撤权事务仍未支持。
- 现状：已有 core、Context、Planner、语义只读 Reader、旧 dispatch 状态机和新增单次 bound dispatcher、内存事件与状态端口及固定快照装载器。strict Goal envelope 可将来源绑定进 manifest；GLM 示例使用 envelope 与 bound dispatcher，但使用内存 verifier，仍非生产 SDK。
- 12 月 8 日单次验证记录：既有 Node v24 下 `npm test`（117 项）和 `npm run check` 记录未在本轮重跑。本轮执行 `node --check`、`git diff --check`，并以 `.env` 配置对智谱官方 GLM 端点运行 strict Goal + bound dispatch 四轮 smoke 成功；此批 smoke 的范围仅为示例链路。另批重复评估见上方运行记录。
- 历史阻塞：可信 Goal 入口此前曾被自动安全审查拦截；当前仓库已实现 strict/compat API 原型，该历史阻塞不代表当前代码仍未实现，也不等于已取得生产信任证明。

## 模块状态

状态取值：`未开始`、`进行中`、`待复查`、`已完成`、`阻塞`。完成必须注明适用层次与证据，不能由设计文档状态推导。

| 模块 | L0 | L1 | L2 | L3 | L4 | 代码 / 测试 / 文档 / 示例及证据 |
|---|---|---|---|---|---|---|
| 公共模型与端口 | 进行中 | 进行中 | 未开始 | 未开始 | 未开始 | `src/core` 含严格 TypeScript 契约检查；message authority 语义已加固，strict Goal 入口依赖宿主 resolver 的来源绑定，compat 字符串保留未验证状态 |
| Context、素材与 View | 进行中 | 进行中 | 未开始 | 未开始 | 未开始 | `src/context` 仅支持内存文本；用户/assistant 素材默认为 data authority |
| 编译内核与管线 | 进行中 | 进行中 | 未开始 | 未开始 | 未开始 | `createEngine().compile()`；只读内存原型，强制检查尚不完整 |
| 插件与钩子 | 未开始 | 未开始 | 未开始 | 未开始 | 未开始 | 待建立 |
| Skill 与长期记忆 | 未开始 | 未开始 | 未开始 | 未开始 | 未开始 | 15、17 为待评审提案，优先级待产品验证 |
| Context Planner / ContextPlan IR | 进行中 | 进行中 | 未开始 | 未开始 | 未开始 | 新增 `src/planner` 受限 `context-plan/v1` IR/绑定/validator，并接入 Context 的选择排序、失败回退报告和 API 示例；无真实 Provider、生产发送门禁或模型评估 |
| 语义投影 / 向量召回适配器 | 进行中 | 进行中 | 未开始 | 未开始 | 未开始 | `src/semantic` 提供固定快照、范围/授权/限额/取消边界的确定性只读 lexical/recency Reader；8 项测试及 `examples/semantic-api.mjs`。只返回派生候选，不 hydrate 权威正文；无 LanceDB、embedding、召回质量或性能证据 |
| 互操作上下文 / 导入导出 | 未开始 | 未开始 | 未开始 | 未开始 | 未开始 | 20 仅完成设计变更登记；无 Import/Export adapter、manifest、格式兼容、能力协商或跨 Agent round-trip 证据 |
| 本地 dispatch 原型 | 进行中 | 进行中 | 未开始 | 未开始 | 未开始 | bound dispatcher 将 verified Goal、封存结果、宿主映射与单次 transport 绑定；新增进程内 `SendGateService` 防止多个 dispatcher 竞争同一 attempt。生产撤权、持久化协调和出口控制需具体宿主验证 |
| 预算、渲染与协议 | 未开始 | 未开始 | 未开始 | 未开始 | 未开始 | 待建立 |
| 生命周期与处理 | 未开始 | 未开始 | 未开始 | 未开始 | 未开始 | 待建立 |
| 恢复与缓存 | 未开始 | 未开始 | 未开始 | 未开始 | 未开始 | 待建立 |
| 安全与隐私 | 未开始 | 未开始 | 未开始 | 未开始 | 未开始 | 待建立 |
| 内存适配器与测试工具 | 进行中 | 进行中 | 未开始 | 未开始 | 未开始 | `src/memory` 单作用域事件端口，`src/state` 单作用域状态端口，`src/snapshot` 固定版本装载；新增 `src/resources` 进程内资源账本；事件与状态无跨端口事务 |
| 来源与观测 | 进行中 | 进行中 | 未开始 | 未开始 | 未开始 | `src/observability` 仅对成功 CompileOutcome 做隐私字段白名单投影；无 handler、队列、重试或真实性证明 |
| pi 集成 | 未开始 | 未开始 | 未开始 | 未开始 | 未开始 | 待建立；真实宿主证据待取得 |
| 评估与交付 | 进行中 | 未开始 | 未开始 | 未开始 | 未开始 | 已有 GLM 配对、公开数据子集和离线证据；开发者接入成本、跨任务正式验收及发布条件待验证 |

## 优先待决事项

| 编号 | 问题与当前假设 | 影响和解除条件 | 状态 |
|---|---|---|---|
| I-001 | 仓库已有私有 Node ESM 包和依赖锁文件（见 I-002）。发布命名空间、平台与治理仍需单独决定 | 运行环境与公开发布分开核验 | 工程位置已确认，发布待决 |
| Q-02-02、Q-02-03、Q-09-01 | Schema 子集和可信授权能力未定 | 核心 API 与授权门面；需要宿主样例和能力证据，未授权默认拒绝 | 待证据 |
| Q-03-04、Q-06-02 | 计数能力及估算余量未定 | 预算能力与支持范围；需要计数器能力声明及适用样例 | 待证据 |
| Q-04-01 | 编译资源上限未定 | 有界运行和稳定性；需要原型测量与配置决定 | 待证据 |
| Q-11-04、Q-11-05 | pi 错误流收尾与 provider 最终门禁尚无真实证据 | 严格集成声明；需要真实宿主零派发和正常终态验证 | 待证据 |
| Q-14-01、Q-14-02、Q-14-06 | 项目及仓库名为 context-backbone；发布命名空间、具体包名、平台矩阵、许可和维护责任未定 | 发布范围；需要安装样例、平台验证与治理决定 | 待证据 |
| Q-15-01–06 | 顶层错误形式、素材映射、Skill、分支和策略合并未定 | 顶层 API 与宿主适配；需多轮 Agent、协议和并发样例 | 待评审 |
| Q-16-01–06、Q-17-01–04 | 宏阶段映射、扩展顺序和长期记忆读写能力边界未定 | 插件公共契约；需兼容性和多后端故障证据 | 待评审 |
| I-002 | 首个工程切片采用 Node ESM、Node >=20、无外部运行依赖；包名暂为私有 `context-backbone` | 运行时矩阵、发布命名空间和版本治理确认后再扩大支持范围 | 临时假设 |
| I-003 | 首个计数器使用固定字符估算，报告为 `estimated`，不作为 provider 精确 Token 证据 | 取得真实 tokenizer/provider 计数能力和误差样本后决定支持矩阵 | 临时限制 |
| I-004 | 模型配置、来源证明、计数分项尚无完整可信校验；示例使用的宿主验证器仅用于演示 | 定义版本化 provider 配置和来源能力，接入可声明覆盖范围的计数器；取得契约及真实宿主证据前不可用于生产发送 | 待实现 |

其他问题继续追踪 [PROGRESS.md](PROGRESS.md) 的完整清单；本表为优先队列，不代表其余问题已解决。

## 轮次记录

| 轮次 | 范围 | 结果及证据 | 复查 / 遗留 / 下一步 |
|---|---|---|---|
| 0 | 设计实施循环和初始化台账 | 仅文档设计；未实现、未执行测试 | 从 L0 工程与契约开始，先处理 I-001 和关键能力问题 |
| 1 | L0/L1 公共 API 与只读内存编译 | 建立私有 package、运行时 API、初步类型声明和测试；独立复查发现授权、快照、取消、预算及封存等问题，已针对发现增加保护；`npm run check`、`npm test`（15/15）、`npm run example` 通过 | 修订后复查闭环待完成；完整可信授权、输入校验、协议、端口、Context facade、真实 provider/pi、精确计数和性能均未完成 |
| 2 | 复查主体、工具及预算边界 | 增加宿主主体验证，拒绝未授权工具和被拒候选，检查指令授权等级；默认字符估算需显式启用；`npm run check`、`npm test`（18/18）、`npm run example` 通过 | I-004 待实现；本轮复查修订后尚未独立复核，L0/L1 均未完成 |
| 3 | 模型/来源验证、取消及 Context 外观 | 模型和来源由可信宿主验证；query 不渲染；核心依赖支持取消和截止；Context 实现文本写入、条件版本和固定构建快照；38 项测试、两个示例和声明严格检查通过 | 后续复核 Context 写入及取消修订；工具调用、实际来源证明、真实计数和生产发送门禁未完成 |
| 4 | 计数能力、Context 修订及内存事件端口 | 默认字符计数不能作为编译成功依据；宿主须验证计数能力及分项；独立复查并修复 Context 和事件端口输入及超时问题；52 项测试、Context/内存示例和声明严格检查通过 | 内存端口未接入编译；真实计数、权限后端、工具协议、发送门禁和多分支恢复未完成 |
| 5 | 固定快照与受限集成 | 新增快照装载器、导出、示例及内存事件到编译的宿主组合；独立审查发现取消、输入与迭代器清理问题并修订；73 项测试、语法检查及集成示例通过 | 清理修订独立复核未发现明确缺陷；目标可信入口绑定的实施任务被自动安全系统拦截；真实授权、计数及发送门禁未完成 |
| 6 | 内存状态端口 | 新增精确历史读取、条件保存、逐次授权、只读门面、来源绑定、类型与示例；独立复查后补齐来源；79 项测试、语法检查、状态声明严格检查及状态示例通过 | 仅实例期历史；不支持幂等、持久化和跨端口原子性；真实授权及可信一致性证明由宿主承担 |
| 7 | 快照装载类型契约 | 映射素材不再被类型声明强制提供会被覆盖的来源；允许读取器异步返回迭代器；新增运行时测试、类型夹具及示例；80 项测试和严格类型检查通过 | 独立复查通过；类型夹具未验证通过 package exports 的外部 consumer；目标可信入口绑定的自动审查阻塞仍存在 |
| 8 | 固定全模块 TypeScript 契约检查 | 固定 TypeScript 7.0.2 开发依赖与锁文件；`npm run check` 纳入所有模块声明、跨模块正反类型夹具和 package exports 类型导入；严格检查、80 项测试、六个 API 示例通过 | 静态检查不替代运行时授权或 provider 发送验证；目标可信入口绑定的自动审查阻塞仍存在 |
| 9 | 消息权限与生命周期时间校验 | message 权限按 `user→user/data`、`assistant→data` 限定，授权决策须匹配 authority；expiresAt 校验 UTC RFC 3339 形态、日期范围及宽松格式拒绝；core/Context 独立复查通过 | 当前实现不支持 RFC 3339 闰秒；goal 仍无可信入口绑定，生产发送门禁未实现 |
| 10 | 编译完成事件白名单投影 | 新增 `compile.completed` 结构投影、不可变输出、最小隐私字段测试、包导出和真实编译示例；全量测试 88 项、语法/类型检查与观测示例通过；独立复查确认未发现数据泄漏，要求明确说明结构投影不证明结果来源 | 不实现 observer handler、队列、投递状态或审计；runRef 假名化由宿主负责；目标可信入口绑定仍为自动审查阻塞 |
| 11 | 受约束 Context Planner 原型 | 增加 `context-plan/v1`、Runtime 绑定摘要、只选本轮候选的 `select`/`rank` validator、宿主必需项策略与 core 复核、Context Capability 与 planned/fallback 报告、调用前授权/快照预检、候选数/字节限制、字段级披露配置、类型、测试及示例；`npm test`、`npm run check`、Planner/Context 示例通过；独立复核完成 | 仅明确分类为 `Unavailable` 的 Planner 故障可在 propose 模式回退；未知异常、非法计划、超限、授权/快照失败、取消/deadline 失败关闭；无模型 Provider、工具/检索/Skill 计划与生产发送门禁 |
| 12 | 缺口矩阵、语义 Reader 与 dispatch 状态机原型 | 增加 `GAP-CLOSURE.md`；实现只读 lexical/recency Semantic Reader、core sealed compile marker、受限 planner metadata 附加和本地一次性 dispatch receipt/state machine；加入 RFC3339、超时/取消/总预算及完整模型绑定检查；`npm test`（112 项）、`npm run check`、Semantic/Dispatch/Planner 示例、`git diff --check` 通过 | 独立复核确认 seal 暴露、模型绑定、总预算、时间校验和 verifier 取消传播均已修订。goal 可信入口绑定、真实 Provider/pi 最终门禁、依赖闭包与撤权复核仍阻塞；Semantic Reader 需要上层 hydrate 权威来源并重新授权，向量适配器及性能/质量评估未实现 |
| 13 | 代码审查修复 | 语义快照绑定实例身份、拒绝未绑定 sourceWatermark，取消后不启动排队授权；派发验证在启动前、完成后及签发 receipt 前检查取消/截止/超时，并向 verifier 传播中止信号；独立复核完成；117 项测试、类型和语法检查、Semantic/Dispatch 示例及 `git diff --check` 通过 | 忽略 AbortSignal 的宿主回调可能继续运行，迟到结果被丢弃；真实 Provider 门禁与其他外部证据仍未完成 |
