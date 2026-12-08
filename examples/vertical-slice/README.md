# SDK 接入的 GLM Agent 垂直切片

这是单进程产品验证切片：一个 GLM Agent 在四轮任务中调用只读本地项目资料工具；每次模型请求前调用 SDK 的 `createContext().build()`，通过确定性 Planner 选择保留的完整会话轮次。它提供两种可对照模式：

- `baseline`：Planner 选择所有候选轮次。
- `context`：Planner 必须保留当前轮次，在字符预算内按最近优先选择其他完整轮次。

每条用户、assistant、工具调用或工具结果分别作为文本素材写入 Context，宿主维护素材 ID 与原始 GLM 消息所在轮次的映射。Build 的 `itemIds` 决定发送哪些完整轮次；工具调用和结果始终一起保留。构建所需的 `goal` 是选择意图，不作为用户消息发送给 GLM。

## 运行

需要 Node.js 20.12+、网络访问、支持工具调用的 GLM 模型，以及根目录 `.env` 中的 `GLM_API_KEY`、`GLM_BASE_URL`、`GLM_MODEL`。每次运行会产生模型费用，密钥不输出。

```bash
node --env-file=.env examples/vertical-slice/agent.mjs baseline
node --env-file=.env examples/vertical-slice/agent.mjs context
```

`CONTEXT_MAX_CHARS` 控制 `context` 模式的字符预算，默认 6000。当前完整轮次和固定内容超限时会失败，不截断工具调用组。`GLM_CONTEXT_WINDOW` 默认 32768，`GLM_RESERVED_OUTPUT_TOKENS` 默认 2048，仅用于 SDK 的估算预算检查，应按实际模型配置调整。

## 重复配对评估

使用独立子进程串行运行 baseline/context，避免两种模式共享内存 Context。第一个参数是每个任务变体的重复次数，第二个参数是 Context 字符预算；默认每个变体 2 次、3,000 字符。默认包含 4 个固定变体，共 8 个 pair、16 次 Agent run，会产生 Provider 费用：

```bash
node --env-file=.env examples/vertical-slice/evaluate-paired.mjs 2 3000
```

也可以使用 `CONTEXT_EVAL_REPEATS`、`CONTEXT_EVAL_MAX_CHARS`、`CONTEXT_EVAL_SEED`、`CONTEXT_EVAL_VARIANTS`、`CONTEXT_EVAL_TIMEOUT_MS` 和 `CONTEXT_EVAL_OUTPUT_DIR` 配置。变体可选 `cedar-auth`、`maple-owners`、`birch-deploy`、`pine-mixed`；它们使用同一组事实、改变任务顺序和代号。每一对有 `pairId`、固定模型/工具和按 seed 随机化的运行先后顺序；每个 pair 保存一个 JSON，`aggregate.json` 保存索引和限制说明。输出包含 Provider usage/延迟、Build 计划、dispatch digest/status、答案、逐轮工具事件、失败和 usage 缺失标记，不包含 API key。每次 runner 执行写入唯一子目录，不覆盖旧结果。

## 观察和限制

输出包含每轮答案、每次请求的 Build 计划状态、选中及排除轮次、SDK 规范消息的估算输入、API usage 和耗时。`sdkEstimatedInputTokens` 来自 SDK 的规范消息和 synthetic counter，不等于带有 system/tool 参数的真实 Provider payload 或 usage。失败报告保留已完成请求的 usage；失败请求可能另有未知费用。比较最终回答是否正确指出平台团队负责认证、API 每次请求验证访问令牌、首轮代号 `CEDAR-42`。两种模式的工具调用和答案可能不同，可靠评估需要多次配对运行并保存所有失败样本。

真实运行和修正提示泄漏后的配对评估见 [RUN-2026-12-08.md](RUN-2026-12-08.md)。配对评估中，3,000 字符预算的 Context 仅 4/8 次保留全部关键事实，精确工具调用 2/8，baseline 分别为 8/8 和 6/8；Context 的中位总时长多 1.89 秒。当前裁切/召回可靠性 gate 未通过，应先修复关键事实保留和冗余工具调用，再重复评估。

评估 runner 的答案 rubric 检查最终回答是否包含：平台团队负责认证、API 每次请求验证令牌、变体对应代号。最终问题不会重述代号，代号只在较早轮次提供。工具 rubric 要求每个任务轮次恰好调用对应文件且所有调用成功，无额外调用；不判断答案语义质量。`aggregate.json` 给出每 pair 差值、关键事实/精确工具成功率、失败率，以及 Context−baseline 的 Provider 输入/输出 token、延迟和历史保留比例中位数。Provider 报告费用以 token usage 作为可比成本代理；此 runner 不读取单价，因此不声称货币成本。

**方向性 gate：**至少完成 8 对（4 variants × 2 repeats），Context 至少有 75% pair 保持全部 3 个关键事实、精确工具调用率不低于 baseline，且失败率不高于 baseline。2026-12-08 的修正评估未通过；先修当前裁切/召回与冗余工具调用，再重复评估。即使通过，也只说明当前策略值得继续研究，不能排序长期记忆、Skill、RAG、插件。要决定四者投资先后，需另建覆盖真实开发者任务的对比评估，并收集人工答案质量、工具正确率、完整成本/延迟和开发者接入时间。

本切片有明确边界：

- SDK 参与每次请求的候选选择和编译，但当前 Context 不支持原生工具协议。宿主保存并映射完整 GLM 消息，自行管理 system、工具定义、模型请求及工具执行；不能把本例视作通用 Provider adapter。
- Planner 是本地确定性函数，不是小模型；它依据字符启发式选择完整轮次，不等同于 SDK 原生 Token 裁切或压缩。
- SDK 计数器和授权回调是演示夹具，估算不保证精确 Provider Token；不具备真实发送前授权复核、租户安全隔离或生产安全边界。
- 工具数据是固定 fixture；没有真实项目访问、持久化、撤权或恢复。现有独立探索记录不能证明 SDK 集成的质量、成本或延迟收益。
