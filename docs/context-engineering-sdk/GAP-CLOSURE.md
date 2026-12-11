# 缺口收敛计划与实现证据

更新时间：2026-12-10（Asia/Shanghai）。本文把现有实施台账中的缺口拆成可验证切片，并记录哪些工作可在当前仓库完成、哪些依赖宿主或外部证据。本表按缺口跟踪实施，产品取舍以[整体评审](25-model-harness-architecture-review.md)和已有评估记录为依据。

## 完成口径

本项目目前是 Node ESM 原型，不是可生产发布的完整 Context SDK。每个切片分别报告代码、测试、文档、示例、独立复核和真实环境证据；没有真实 Provider/pi/多租户后端时，只能完成适用的本地契约与拒绝测试。

| 缺口 | 当前证据 | 仓库内可完成的切片 | 需要外部输入或真实环境的部分 |
|---|---|---|---|
| Goal 可信来源绑定 | 历史字符串入口不能证明来源 | 新增可选 strict GoalEnvelope；Context 在访问和快照预检后、planner 前解析来源，Core 编译时重新解析并要求 bindingRef/resolverRevision 相同；manifest 标明 verified/compat-unverified | verifier 必须连接可信 turn/source store、主体和策略；本地 demo verifier 仅验证内存 fixture。摘要不自证来源真实性 |
| 发送门禁 | Compile 成功只表示编译成功；旧 receipt 不绑定 Provider payload | 新增 `createBoundDispatcher`：仅接受 verified Goal 的 sealed result，固定绑定 endpoint/method/adapter revision/请求体 digest；发送前宿主 verifier 核验，transport 只收到已固定请求体，开始传输后不自动重试 | 仍需具体宿主提供可信 adapter、完整来源/撤权闭包和受控网络出口；API 不能防止旁路网络或消除 TOCTOU，尚无生产 Provider/pi 全局阻断证据 |
| 语义候选召回 | 设计 19 已定义只读 Reader；有本地内存实现 | 确定性 lexical reader、范围/快照/限额/取消边界、严格 UTC RFC 3339 和默认 30 秒 verifier 超时；不返回权威正文、不隐式写回 | 当前逐候选串行授权是 O(N)；LanceDB、embedding、混合排序、跨进程一致性、召回质量和性能须按目标部署验证 |
| Planner | `context-plan/v1` 只支持本轮候选 select/rank | 已有 schema、binding、validator、required 义务和故障回退原型 | 模型选择、出站政策、费用/时延、真实 Agent 效果评估及工具/检索计划需宿主证据 |
| 预算与协议 | core 有受限计数端口，示例计数器为 synthetic/estimated | 增加声明式能力边界与协议夹具，继续保持不完整能力拒绝 | Provider tokenizer、工具参数/多模态精确计数、最终参数门禁需要具体 Provider |
| 生命周期、恢复和插件 | 部分设计已细化；公共 runtime 模块缺失 | 逐个实现宿主无关接口、内存测试工具、错误终态和示例 | 多后端一致性、崩溃恢复、扩展隔离、实际关闭/排空需集成环境 |
| 交付与评估 | 私有本地包、Node ESM、严格类型检查 | 保持 package exports 类型夹具和全量示例；记录支持矩阵模板 | 包名/许可/维护人、平台支持、真实任务基线和发布批准需项目治理/业务数据 |

## 分层实施顺序

1. **本地安全骨架**：补齐只读语义 Reader 与确定性夹具；同步 API、类型、包导出、文档和示例。
2. **Goal 信任契约原型**：已实现 GoalEnvelope strict/compat 入口、来源 resolver 预检/编译重验和 manifest binding；生产可信 resolver 仍需要宿主后端。
3. **精确请求派发原型**：已实现绑定不可变请求体的单次 dispatcher，并接入 GLM 切片；完整内部依赖闭包、真实撤权、全局网络阻断与 pi/provider 错误流仍未解决，不能声明生产派发安全。
4. **工具循环与成本**：先验证原生工具消息、完整事务及真实映射请求的计量。用已有八对运行作回归，加入预算不足、撤权、取消、送达未知等案例。
5. **按缺口投资**：跨会话事实恢复失败时评估记忆，跨文档证据不全时评估 RAG，阶段操作选择错误时评估 Skill；第二个实现暴露出重复接入成本时，再评估公共插件协议。各项要在独立样本或开发者接入任务上验证。 [评估设计](22-public-benchmark-evaluation.md)

实现循环不得以“所有模块已有文件”作为完成条件。某项需要真实授权、Provider、账号治理或用户决策时，记录阻塞的来源、所需输入、可继续工作与对外承诺边界。

## 本轮记录

| 日期 | 切片 | 结果 | 未完成 |
|---|---|---|---|
| 2026-12-07 | 缺口矩阵、语义 Reader 与本地 dispatch 状态机 | `src/semantic` 确定性只读 lexical/recency Reader，支持严格 UTC 时间、全局搜索预算、单次 verifier 超时和超时/取消传播；`src/dispatch` 一次性 receipt 和本地状态流，绑定完整编译模型；core seal 仅允许附加 planner 元数据；112 项测试、`npm run check`、semantic/dispatch/planner 示例及 `git diff --check` 通过，独立复核通过 | Goal trusted binding、真实 Provider/pi 最终门禁和依赖闭包、LanceDB/embedding、性能/召回质量、真实授权和业务评估 |
| 2026-12-08 | Goal 来源绑定与请求边界串联 | strict Goal envelope 绑定当前 turn source，manifest 携带 resolver binding；`createBoundDispatcher` 固定绑定请求体并接入 GLM 切片；官方端点四轮 smoke 成功 | 单进程演示 verifier 不是生产身份/ACL 后端；不提供完整素材依赖闭包、撤权事务、旁路网络控制或零 TOCTOU 证明；待拒绝/取消/篡改验证与重复评估 |
