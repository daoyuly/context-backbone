# ContextBackbone 生命周期示例

这 20 个示例演示 [Context 顶层 API](../../docs/context-engineering-sdk/15-context-api.md)、[Build 编排](../../docs/context-engineering-sdk/16-build-extension.md)和[长期记忆插件](../../docs/context-engineering-sdk/17-long-term-memory.md)中的使用场景。它们使用本目录的 `DemoContext` 和固定数据，展示设计意图，不依赖已发布的 SDK、模型服务或凭据。

需要 Node.js 和可用的 `tsx`。在仓库根目录运行任意示例，例如：

```bash
npx tsx examples/lifecycle/03-tool-loop.ts
npx tsx examples/lifecycle/11-basic-rag.ts
```

| 示例 | 场景 |
|---|---|
| [01](01-single-turn.ts) | 单轮 Agent |
| [02](02-conversation.ts) | 多轮会话 |
| [03](03-tool-loop.ts) | 工具调用循环 |
| [04](04-multi-agent.ts) | 多 Agent 协作 |
| [05](05-plan-execute.ts) | 规划与执行 |
| [06](06-review-loop.ts) | 生成与审核循环 |
| [07](07-phased-workflow.ts) | 阶段化工作流 |
| [08](08-branch-exploration.ts) | 分支探索 |
| [09](09-dynamic-skill.ts) | 动态启停 Skill |
| [10](10-tool-selection.ts) | 工具选择 |
| [11](11-basic-rag.ts) | 基础 RAG |
| [12](12-multi-source-rag.ts) | 多来源 RAG |
| [13](13-query-rewrite.ts) | 检索查询改写 Hook |
| [14](14-rerank.ts) | 候选重排处理器 |
| [15](15-budget.ts) | 预算与裁切 |
| [16](16-memory-read-write.ts) | 记忆读取与显式写入 |
| [17](17-scoped-contexts.ts) | 作用域组织 |
| [18](18-phased-research.ts) | 多阶段研究工作流 |
| [19](19-material-lifecycle.ts) | 素材增删改与失效 |
| [20](20-source-failure.ts) | 来源失败与显式降级 |

`runtime.ts` 是示例专用的简化内存实现，接口并非已交付或稳定的 SDK API。预算按字符而非 Token 计数；来源、模型和工具均为示例中的本地函数或数据。作用域字符串不提供认证、授权或租户隔离；本运行时也不提供持久化、快照一致性、供应商协议校验或生产安全保障。请以设计文档为准，不要将其用作生产安全边界。
