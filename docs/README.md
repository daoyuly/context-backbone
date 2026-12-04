# ContextBackbone 文档导航

ContextBackbone 面向 Agent 的上下文构建和管理。当前仓库主要包含设计提案与探索性示例，尚无可发布的 SDK。文档中的接口和生产能力均需以对应章节的状态与验证证据为准。

## 从哪里开始

| 目标 | 阅读入口 |
|---|---|
| 了解产品目标与边界 | [产品定位与设计方向](context-backbone.md) |
| 理解开发者如何管理素材和构建 View | [Context 顶层 API](context-engineering-sdk/15-context-api.md) |
| 理解 Build 阶段和扩展机制 | [Build 编排与公开扩展契约](context-engineering-sdk/16-build-extension.md) |
| 了解小模型如何提出受约束的上下文计划 | [Context Planner 与编译式构建](context-engineering-sdk/18-context-planner.md) |
| 了解语义索引、话题聚合与记忆唤醒如何接入 Context | [语义投影与召回设计](context-engineering-sdk/19-semantic-projection-store.md) |
| 查看完整设计、契约与专题索引 | [详细设计索引](context-engineering-sdk/README.md) |
| 查看当前实现与证据 | [实施状态](context-engineering-sdk/IMPLEMENTATION-STATUS.md) |
| 查看首个公共 API 切片 | [L0/L1 公共 API 实现](context-engineering-sdk/02-public-api.md) |
| 运行真实模型的探索性切片 | [GLM Agent 垂直切片](../examples/vertical-slice/README.md) |
| 浏览 Agent、工作流与 RAG 场景 | [20 个生命周期示例](../examples/lifecycle/README.md) |

## 文档层次

- [动态上下文设计指南](context-design.md)提供背景；[原设计提案](context-engineering-sdk-design.md)保留早期完整方案。
- [01–14 详细设计](context-engineering-sdk/README.md)细化底层模型、管线、授权、恢复、验证和交付契约。
- [15–19 详细设计](context-engineering-sdk/README.md)补充顶层体验、宏观 Build 阶段、长期记忆插件、受约束的 Context Planner 和语义投影/召回层。它们是待评审提案；与底层设计的待决映射以各专题为准。
- [设计进度](context-engineering-sdk/PROGRESS.md)记录文档静态复查及开放问题；它不代表 SDK 已实现。

## 当前产品验证重点

先验证一个多轮工具调用 Agent：开发者能否接入上下文构建，观察保留和排除的历史，并与全历史基线比较任务质量、用量和延迟。垂直切片是独立探索代码，不是 SDK 实现；GLM 基线曾完成，受预算模式尚未完成对照运行，不能据此得出收益结论。详见[实施状态](context-engineering-sdk/IMPLEMENTATION-STATUS.md)。
