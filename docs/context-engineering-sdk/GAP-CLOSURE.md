# 缺口收敛计划与实现证据

更新时间：2026-12-07（Asia/Shanghai）。本文把现有实施台账中的缺口拆成可验证切片，并记录哪些工作可在当前仓库完成、哪些依赖宿主或外部证据。它不改变 01–19 的权威设计，也不把计划本身当作实现。

## 完成口径

本项目目前是 Node ESM 原型，不是可生产发布的完整 Context SDK。每个切片分别报告代码、测试、文档、示例、独立复核和真实环境证据；没有真实 Provider/pi/多租户后端时，只能完成适用的本地契约与拒绝测试。

| 缺口 | 当前证据 | 仓库内可完成的切片 | 需要外部输入或真实环境的部分 |
|---|---|---|---|
| Goal 可信来源绑定 | `CompileRequest.goal` 是字符串；Context 调用者可直接提供；planner digest 证明输入一致，不证明来源可信 | 先确定受信入口 API、sourceRef/revision/scope/policy 绑定及 strict/compat 语义；编写正反类型和运行时夹具 | 宿主需提供可信 turn/source resolver 与可验证授权能力。先前尝试实现该入口曾被自动安全审查拦截；在解决该阻塞前不宣称已绑定 |
| 发送门禁 | Compile 成功只表示编译成功；当前无 pi/provider dispatch 层 | 已有一次性 receipt、本地状态机、内部封存标记和完整编译模型绑定；仅用模拟 dispatch 测试状态 | receipt 不授权实际发送；provider 前最后检查、真实零派发/正常错误终态、实时撤权和依赖闭包需要具体宿主与 provider 集成 |
| 语义候选召回 | 设计 19 已定义只读 Reader；有本地内存实现 | 确定性 lexical reader、范围/快照/限额/取消边界、严格 UTC RFC 3339 和默认 30 秒 verifier 超时；不返回权威正文、不隐式写回 | 当前逐候选串行授权是 O(N)；LanceDB、embedding、混合排序、跨进程一致性、召回质量和性能须按目标部署验证 |
| Planner | `context-plan/v1` 只支持本轮候选 select/rank | 已有 schema、binding、validator、required 义务和故障回退原型 | 模型选择、出站政策、费用/时延、真实 Agent 效果评估及工具/检索计划需宿主证据 |
| 预算与协议 | core 有受限计数端口，示例计数器为 synthetic/estimated | 增加声明式能力边界与协议夹具，继续保持不完整能力拒绝 | Provider tokenizer、工具参数/多模态精确计数、最终参数门禁需要具体 Provider |
| 生命周期、恢复和插件 | 部分设计已细化；公共 runtime 模块缺失 | 逐个实现宿主无关接口、内存测试工具、错误终态和示例 | 多后端一致性、崩溃恢复、扩展隔离、实际关闭/排空需集成环境 |
| 交付与评估 | 私有本地包、Node ESM、严格类型检查 | 保持 package exports 类型夹具和全量示例；记录支持矩阵模板 | 包名/许可/维护人、平台支持、真实任务基线和发布批准需项目治理/业务数据 |

## 分层实施顺序

1. **本地安全骨架**：补齐只读语义 Reader 与确定性夹具；同步 API、类型、包导出、文档和示例。
2. **信任契约决策**：在不接触 provider 的条件下确定 GoalEnvelope 和 strict mode 的类型/API 方案；保留当前自动审查阻塞的记录。
3. **内部 dispatch 状态机**：本轮已提供无 Provider 的一次性 receipt 与模拟状态机原型；它只接受 SDK seal 的结果，并显式标注不具备真实发送门禁。GoalEnvelope、可信来源绑定和编译依赖闭包仍未解决，不能把该原型升级为生产能力。
4. **跨模块功能轮转**：按 15–19 的依赖逐步补生命周期、恢复、插件和观测接口；每个切片都要有反例测试。
5. **真实宿主证据**：取得授权系统、精确计数、Provider/pi 和目标任务后，执行 11–14 的门槛、成本/延迟/安全评估。

实现循环不得以“所有模块已有文件”作为完成条件。某项需要真实授权、Provider、账号治理或用户决策时，记录阻塞的来源、所需输入、可继续工作与对外承诺边界。

## 本轮记录

| 日期 | 切片 | 结果 | 未完成 |
|---|---|---|---|
| 2026-12-07 | 缺口矩阵、语义 Reader 与本地 dispatch 状态机 | `src/semantic` 确定性只读 lexical/recency Reader，支持严格 UTC 时间、全局搜索预算、单次 verifier 超时和超时/取消传播；`src/dispatch` 一次性 receipt 和本地状态流，绑定完整编译模型；core seal 仅允许附加 planner 元数据；112 项测试、`npm run check`、semantic/dispatch/planner 示例及 `git diff --check` 通过，独立复核通过 | Goal trusted binding、真实 Provider/pi 最终门禁和依赖闭包、LanceDB/embedding、性能/召回质量、真实授权和业务评估 |
