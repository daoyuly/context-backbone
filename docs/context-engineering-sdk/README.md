# ContextBackbone 详细设计

顶层理念采用「模型机制 + Context Engineering + 认知资源管理」，其中「Context Harness = Context Engineering × 认知资源管理」。职责、实现证据和投资顺序见[模型机制与 Context Harness 整体评审](25-model-harness-architecture-review.md)。

本文档集细化[原设计提案](../context-engineering-sdk-design.md)，背景见[动态上下文设计指南](../context-design.md)，全局入口见[文档导航](../README.md)。新增接口、默认策略和包结构均为**设计提案**；示例和探索性切片不代表 SDK 已交付。历史 pi 源码查证对应的工作区与版本需重新确认，不能作为当前支持保证。

后续编码的分层工作循环和实施状态分别见 [IMPLEMENTATION-LOOP.md](IMPLEMENTATION-LOOP.md) 与 [IMPLEMENTATION-STATUS.md](IMPLEMENTATION-STATUS.md)。

当前实现的接入体验、能力边界与 Go / No-Go 判断见[实现可用性评估](21-implementation-usability-review.md)；该评估基于静态审阅，未在本轮运行测试或模型调用。

裁切、记忆、检索、工具调用及工作流的五套对比方案见[公开 Benchmark 对比评估](22-public-benchmark-evaluation.md)。

LongBench 首轮下降分析与分阶段优化见[LongBench 下降原因与优化设计](23-longbench-optimization.md)。

跨评测策略与共用编排契约见[跨任务的上下文编排](24-generalizable-orchestration.md)。

首个 L0/L1 公共 API 与只读内存编译切片见 [02-public-api.md](02-public-api.md)，运行示例见 [`examples/api.mjs`](../../examples/api.mjs)；示例只编译，不调用模型或工具。

受限的内存 Context 外观及其边界见 [15-context-implementation.md](15-context-implementation.md)。
受限内存事件端口的版本和幂等边界见 [03-memory-implementation.md](03-memory-implementation.md)。
受限固定快照装载器的授权及读取边界见 [03-snapshot-loader.md](03-snapshot-loader.md)；目前它是独立原型。
内存状态端口的版本与来源边界见 [03-state-implementation.md](03-state-implementation.md)。
最小编译完成事件投影见 [10-observability-implementation.md](10-observability-implementation.md)。

## API 示例

在项目根目录运行：

| 命令 | 范围 |
|---|---|
| `npm run example` | 只读编译 |
| `npm run example:context` | 内存 Context |
| `npm run example:memory` | 内存事件端口 |
| `npm run example:snapshot` | 固定快照装载 |
| `npm run example:state` | 内存状态精确读取及条件保存 |
| `npm run example:observability` | 最小编译完成事件投影 |
| `npm run example:integration` | 内存事件、固定快照及编译的受限集成 |
| `npm run example:planner` | 固定候选目录上的受限计划 |
| `npm run example:semantic` | 固定快照上的只读语义候选 Reader 原型 |
| `npm run example:dispatch` | 本地一次性 receipt 与派发状态机原型 |

示例使用演示授权和计数能力，不代表生产发送门禁或真实模型计数。

`npm run check` 同时执行 JavaScript 语法检查和全部公开声明的严格 TypeScript 检查；`npm test` 运行 Node 测试套件。TypeScript 为固定开发依赖，静态检查不替代运行时授权或 provider 发送验证。

## 阅读顺序与覆盖关系

每个编号是一次文档编写轮次。依赖表示开始编写前应先阅读并沿用的设计；独立复查可以在后续轮次开展，闭环状态见 [PROGRESS.md](PROGRESS.md)。

| 主题 | 详细设计 | 原文章节 | 依赖 |
|---|---|---|---|
| 01 | [定位、架构与责任边界](01-architecture.md) | 1、2、3、4、9 | 无 |
| 02 | [公共数据模型与 API 契约](02-data-model.md) | 5 | 01 |
| 03 | [基础设施端口与内存适配器](03-ports.md) | 6、12、15 | 02 |
| 04 | [编译管线与运行控制](04-pipeline.md) | 7、9 | 02、03 |
| 05 | [插件、类型化钩子与阶段扩展](05-plugins-hooks.md) | 8 | 04 |
| 06 | [预算、消息渲染与协议校验](06-budget-rendering.md) | 5.3、6、7 | 04 |
| 07 | [生命周期、选择与摘要处理](07-lifecycle-processing.md) | 3、5.2、7 | 04 |
| 08 | [分支、快照、恢复与缓存](08-recovery-cache.md) | 5.1、10 | 03、04 |
| 09 | [授权、信任、安全与隐私](09-security-privacy.md) | 3.2、8、11 | 02、04 |
| 10 | [来源、诊断与可观测性](10-observability.md) | 5.3、8.1、8.4、13 | 04、09 |
| 11 | [pi 集成与请求阻断边界](11-pi-integration.md) | 9、12 | 05、06、08、09、10 |
| 12 | [可行性原型、契约与故障验证](12-validation.md) | 12、13 | 05、06、07、08、09、10、11 |
| 13 | [数据集、评估方法与指标](13-evaluation.md) | 14 | 10、12 |
| 14 | [交付、包结构与兼容演进](14-delivery.md) | 15 | 12、13 |
| 15 | [Context 顶层 API 与素材生命周期](15-context-api.md) | 产品体验补充 | 01、02、05、08、09 |
| 16 | [Build 编排与公开扩展契约](16-build-extension.md) | 管线与扩展补充 | 04、05、06、15 |
| 17 | [长期记忆插件设计](17-long-term-memory.md) | 插件实例 | 03、07、09、15、16 |
| 18 | [受约束的 Context Planner 与编译式上下文构建](18-context-planner.md) | 动态上下文计划与小模型提案 | 02、04、05、06、09、10、12、13、15、16 |
| 19 | [语义投影、召回索引与话题工作集](19-semantic-projection-store.md) | 可选向量索引、记忆唤醒、话题信号与短期候选集；本地只读 Reader 原型见文档实现状态 | 02、03、04、06、08、09、10、12、13、17、18 |
| 20 | [互操作上下文与受控导入导出](20-interoperable-context.md) | 跨 Agent 的可移植素材、格式适配、可见性与私有状态边界 | 02、09、10、14、15、16、17、18、19 |
| 21 | [实现可用性评估](21-implementation-usability-review.md) | 特定时点评审与接入差距 | 11、12、15、18 |
| 22 | [五套公开评估方案](22-public-benchmark-evaluation.md) | 质量、成本与开发者接入对照 | 13、21 |
| 23 | [LongBench 下降与优化](23-longbench-optimization.md) | 长文档选段、证据与预算 | 06、18、22 |
| 24 | [跨任务编排](24-generalizable-orchestration.md) | 软关联、补查及迁移实测 | 16、22、23 |
| 25 | [模型机制与 Context Harness](25-model-harness-architecture-review.md) | 顶层职责、取舍与投入顺序 | 15–24 |

原文章节主归属：1–4 → 01；5 → 02；6 → 03；7 → 04/06/07；8 → 05；9 → 01/04/11；10 → 08；11 → 09；12 → 11/12；13 → 10/12；14 → 13；15 → 14。交叉引用用于细化，不改变原文约束。

15–20 定义面向开发者的生命周期，21–25 给出实现评审、实验与架构决策。宏阶段、权限和软硬约束以 16、24、25 的现行设计为准。运行签名以仓库公开声明为准。当前有文本 Context、受限 Planner、进程内 Reader 和示例级可信目标与绑定发送链路。长期记忆、外部模型 Planner、通用插件、LanceDB 适配与互操作仍待实现或验证。

## 全文约定

以下约定为本组详细设计的统一提案。与原文概念接口不同的地方必须解释增补原因，不能声称是现有公共 API。

1. `compile(request, options)` 默认只读，返回 `Promise<CompileOutcome>`。options 必须包含可信宿主注入的 `access` 和 `snapshotBinding`，可选 `signal` 与 `deadlineAt`，完整类型见 02。`CompileOutcome` 为 `{ ok: true; result: CompileResult } | { ok: false; error: CompileError }`；正常的配置、授权、预算、取消及依赖故障均归入失败分支，不携带可发送的部分结果。宿主只能发送成功结果。编译不调用业务写端口、目标模型或工具；可选模型摘要须由宿主显式启用处理器、提供执行能力并单独记账。
2. 保留原文 `ContextScope`、`SnapshotRef`、`ContextItem`、`CompileRequest`、`CompileResult` 名称。`SnapshotRef` 的事件、状态、策略版本是不透明值，不做字符串大小比较；额外一致性证明由宿主快照描述提供。公共模型和错误的权威定义在 02，其他文档引用或给出明确标记的局部投影。
3. `scope`、宿主提供的访问主体与授权范围、快照、编译开始时间、模型配置和管线配置共同固定一次运行。`tenantId` 缺省只允许显式单租户配置；多租户缺失租户必须拒绝。`phase` / `step` 与项的 `phaseId` / `stepId` 按同一个宿主标识空间匹配。
4. `authority` 表示指令权限，`trust` 表示内容处理方式，`source` 表示来源。来源可追踪不等于事实真实；数据不能因摘要、渲染或插件调整获得更高指令权限。最终授权、预算和消息协议检查不可跳过，最终校验后的钩子只能追加受控诊断和非安全元数据。
5. `CompileResult.messages` 是 SDK 的规范消息视图，包含其表达的系统/开发者指令；供应商需要独立 system 字段时由适配层转换。结果必须同时固定实际使用的工具定义及模型配置（02 说明相对原文的增补）。Token 计数对规范视图中的指令只计一次；供应商转换后的检查是另一道宿主边界。
6. 成功结果封存后只读，不持有可被钩子或后台任务修改的引用。资源消耗由独立 `ResourceLedger` 跟踪，发送一次性由可信 `SendGateHandle` 绑定；本地 dispatcher 原型不提供跨实例去重。来源与诊断按运行 ID 关联；默认遥测为字段白名单，作用域标识本身也需最小化或假名化。`replayable` 只描述已固定编译依赖的重放能力，不保证模型输出、业务状态恢复或工具重试等价。
7. 安全失败不可忽略。错误码至少覆盖 `InvalidRequest`、`ConfigurationError`、`SnapshotUnavailable`、`SnapshotConflict`、`AuthorizationDenied`、`LifecycleViolation`、`RequiredItemViolation`、`BudgetExceeded`、`ProtocolViolation`、`HookFailed`、`StageFailed`、`DependencyFailed`、`Cancelled`、`DeadlineExceeded`；03 可另定义宿主写入和端口级错误，再显式映射到编译错误。
8. 主题文档中的验收表、故障实验、性能和集成场景，除非明确列出执行证据，均为**待执行方案**。设计静态复查不等于实现验证；探索性模型调用的范围和结果见[实施状态](IMPLEMENTATION-STATUS.md)。

宿主可信策略在收集候选之前，基于固定的作用域、阶段/步骤实例和本次调用确定当前适用的保留义务；历史 phase/step/call 义务正常结束后可退出，不因历史中存在 `required` 而再次激活。当前仍适用的义务若缺失、过期、作用域不符或未授权，编译必须失败，不能先过滤再声称全部保留；跨阶段硬约束须由可信策略显式保持适用。插件不能变更义务或其适用条件。编译时间固定仅用于运行内一致性，宿主发送前仍需检查授权撤销、内容过期和版本适用性。

## 决策与开放问题

主题文档使用 `D-主题号-序号` 标识提案决策，`Q-主题号-序号` 标识开放问题；每个问题说明需要的证据和决策边界。允许在明确假设下完成文档，但不得把未决问题写成已验证能力。最终汇总写入 PROGRESS.md。

历史文档编写循环及静态复查记录保留在 PROGRESS.md；后续工作应结合当前实现状态重新确认适用范围和证据。
