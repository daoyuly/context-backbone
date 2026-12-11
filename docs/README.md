# ContextBackbone 文档导航

ContextBackbone 面向 Agent 的上下文构建和管理。当前仓库主要包含设计提案与探索性示例，尚无可发布的 SDK。文档中的接口和生产能力均需以对应章节的状态与验证证据为准。

## 从哪里开始

| 目标 | 阅读入口 |
|---|---|
| 理解模型、Context Engineering 与认知资源管理如何共同决定一次 Build | [整体架构与投入顺序](context-engineering-sdk/25-model-harness-architecture-review.md) |
| 了解产品目标与边界 | [产品定位与设计方向](context-backbone.md) |
| 理解开发者如何管理素材和构建 View | [Context 顶层 API](context-engineering-sdk/15-context-api.md) |
| 理解 Build 阶段和扩展机制 | [Build 编排与公开扩展契约](context-engineering-sdk/16-build-extension.md) |
| 了解小模型如何提出受约束的上下文计划 | [Context Planner 与编译式构建](context-engineering-sdk/18-context-planner.md) |
| 了解语义索引、话题聚合与记忆唤醒如何接入 Context | [语义投影与召回设计](context-engineering-sdk/19-semantic-projection-store.md) |
| 了解跨 Agent 复用 Context 的设计方向 | [互操作上下文与受控导入导出](context-engineering-sdk/20-interoperable-context.md) |
| 查看完整设计、契约与专题索引 | [详细设计索引](context-engineering-sdk/README.md) |
| 查看当前实现与证据 | [实施状态](context-engineering-sdk/IMPLEMENTATION-STATUS.md) |
| 评估当前实现的接入体验和适用范围 | [实现可用性评估](context-engineering-sdk/21-implementation-usability-review.md) |
| 查看首个公共 API 切片 | [L0/L1 公共 API 实现](context-engineering-sdk/02-public-api.md) |
| 运行 SDK 接入的 GLM Agent 探索性切片 | [GLM Agent 垂直切片](../examples/vertical-slice/README.md) |
| 浏览 Agent、工作流与 RAG 场景 | [20 个生命周期示例](../examples/lifecycle/README.md) |

## 文档层次

- [动态上下文设计指南](context-design.md)提供背景；[原设计提案](context-engineering-sdk-design.md)保留早期完整方案。
- [01–14 详细设计](context-engineering-sdk/README.md)细化底层模型、管线、授权、恢复、验证和交付契约。
- [15–20 详细设计](context-engineering-sdk/README.md)补充顶层体验、宏观 Build 阶段、长期记忆插件、受约束的 Context Planner、语义投影/召回层和互操作上下文方向。它们是待评审提案；与底层设计的待决映射以各专题为准。
- [公开评测](context-engineering-sdk/22-public-benchmark-evaluation.md)、[LongBench 优化](context-engineering-sdk/23-longbench-optimization.md)与[跨任务编排](context-engineering-sdk/24-generalizable-orchestration.md)给出基线、已测样本和默认策略的准入条件。
- [设计进度](context-engineering-sdk/PROGRESS.md)记录文档静态复查及开放问题；它不代表 SDK 已实现。

## 当前产品验证重点

GLM 工具循环已有 8 对重复运行。全历史与受限预算组分别有 8/8 和 4/8 运行保留全部三个目标事实，精确工具调用分别为 6/8 和 2/8。先验证完整工具事务、关键事实和最终请求计量，再决定能力投资。长文档实验证据另见[分策略实测](../examples/longbench/SWEEP-2026-12-10.md)。 [Agent 运行记录](../examples/vertical-slice/RUN-2026-12-08.md)
