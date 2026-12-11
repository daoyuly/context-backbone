# 23 LongBench 下降原因与优化设计

## 结论

首轮 LongBench 结果中，SDK 最近优先平均 F1 为 32.95，词法相关平均 F1 为 32.13，固定首尾截取为 44.41，全量原文为 43.06。裁切组输入 token 少约 65%–66%，但证据覆盖下降造成任务质量损失。

问题集中在四个机制：

1. 最近优先按位置选择，早期事实被系统性丢弃。
2. 词法召回只比较问题词和段落词，无法处理同义表达、实体关系和分散证据。
3. 1,200 字节切片是独立候选，选择后没有补齐相邻段和证据链。
4. 10,000 字节硬预算直接截掉大量正文，没有根据问题难度和证据密度调整预算。

优化目标是让 Context 先保证可回答证据的闭包，再在剩余预算内追求压缩率。Planner 只负责提出候选顺序，Runtime 负责证据闭包、预算和最终校验。

## 优化后的 Build 管线

```text
原始内容
  -> 结构化分段
  -> 查询与实体分析
  -> lexical + semantic + recency 混合召回
  -> 相邻段 / 引用链闭包
  -> 候选簇排序
  -> 预算拟合
  -> 可选压缩
  -> 来源与证据覆盖校验
  -> ContextView
```

每个候选必须携带 `documentId`、`segmentId`、`position`、`sourceRevision` 和可选的 `parentId`。Runtime 以 `documentId + sourceRevision` 建立候选簇，避免来自不同版本的段落被拼接。

## 1. 改用结构化证据单元

当前固定字节切片适合计算预算，不能作为唯一语义单元。第一阶段保留原文顺序，同时增加以下字段：

```ts
interface EvidenceUnit {
  readonly id: string;
  readonly documentId: string;
  readonly sourceRevision: string;
  readonly position: number;
  readonly text: string;
  readonly tokenEstimate: number;
  readonly prevId?: string;
  readonly nextId?: string;
  readonly sectionPath?: readonly string[];
  readonly entities?: readonly string[];
}
```

切片规则采用分层策略：优先按标题、段落、列表和表格边界分段。单段超过上限时再按句子切分。切分器必须保存原文偏移和相邻关系，不能依赖重新拼接文本推断顺序。

## 2. 混合召回替代单一词法排序

首轮实现可以把词法、语义、实体和时间作为独立通道合并。具体权重属于可版本化的 `retrievalProfileRevision`，不得把下面的示意权重当作默认或跨任务结论。校准阶段在固定候选集上搜索权重，正式验证冻结配置，并保留各通道的 rank 和分数。小规模语料先使用 BM25 或本地词法索引，加 embedding 相似度。召回结果统一归一化后合并，并保留每个通道的 rank 和分数。没有 embedding 能力时，semantic 分量标记为 unavailable，不能把词法分数伪装成语义分数。

实体信号处理问题中的人名、地点、组织、年份和专有名词。实体匹配必须支持别名和词形归一。例如 `Wallace electorate` 与 `Wallace`、`elected` 应进入同一候选簇。问题中的关系词，例如 `what did discover`，不能直接作为主要检索词。

召回接口扩展为：

```ts
interface RetrievalEvidence {
  readonly unitId: string;
  readonly channel: "lexical" | "semantic" | "entity" | "recency";
  readonly score: number;
  readonly rank: number;
}
```

## 3. 证据闭包

只选中单个高分段落会产生上下文断裂。Runtime 在排序后执行闭包扩展：

1. 对每个高分单元加入 `prevId` 和 `nextId` 各一段。
2. 同一事实跨段时，加入同一 `evidenceClusterId` 的全部段落。
3. 段落包含代词、指代或不完整列表时，向前扩展到最近的定义段或标题段。
4. 多个候选来自同一文档时，合并相邻范围，减少重复分隔符。
5. 闭包扩展超过预算时保留高分簇，记录 `ClosureTruncated`，不能静默删除必需证据。

对 LongBench 的直接修复包括：

- `b323...` 的第 2、3 段会作为一个法律类比簇共同保留。
- `327947...` 的最近优先组已经保留编号 34、35。词法组漏掉这两段，但回答仍表达了伪作含义，官方 F1 因词面差异为 0。邻接扩展可以作为对照，需同时看证据覆盖和答案语义。
- `462011...` 命中第 3 段后，前后窗口不会把 `Wallace electorate` 丢掉。

闭包不是答案泄漏。它只使用原始文档的结构和来源关系，不读取答案字段。

## 4. 预算分层与自适应 Fit

固定 10,000 字节会把不同长度和不同证据密度的任务强行压到同一上限。改为可信策略提供预算档位：

```ts
type ContextBudgetProfile = {
  readonly hardInputTokens: number;
  readonly softInputTokens: number;
  readonly minimumEvidenceTokens: number;
  readonly compression: "disabled" | "extractive" | "model-assisted";
};
```

首轮实验使用 10K、15K、20K、30K UTF-8 字节近似档位，正式结果使用 provider tokenizer。Fit 顺序固定为：

1. 当前问题和系统指令。
2. 必需证据簇。
3. 高分证据簇的相邻闭包。
4. 次高分候选。
5. 低分背景内容。

硬预算不足时，优先拒绝或进入压缩分支。不能通过丢弃必需证据让编译成功。

## 5. 压缩策略

第一阶段只做抽取式压缩，不调用额外模型。对一个证据簇保留包含命中实体、数值、结论和关系词的完整句子，并保留原文偏移。每条压缩内容必须能映射回一个或多个 `EvidenceUnit`。

第二阶段才评估模型摘要。摘要请求需要纳入总 token、费用和延迟，并使用独立的事实检查器。摘要不能替换无法压缩的精确值、否定句、时间关系和多步操作参数。

压缩结果新增：

```ts
interface DerivedEvidence {
  readonly id: string;
  readonly sourceUnitIds: readonly string[];
  readonly transformerRevision: string;
  readonly text: string;
  readonly supportOffsets: readonly { start: number; end: number }[];
}
```

## 6. Planner 与 Runtime 的职责调整

Planner 输出候选排序和召回档位。它不能直接决定最终文本，也不能删除 Runtime 标记的证据闭包。

```ts
type EvidencePlan = {
  readonly retrieve: readonly string[];
  readonly rank: readonly string[];
  readonly expand: {
    readonly neighborRadius: number;
    readonly clusterClosure: boolean;
  };
  readonly budgetProfile: string;
};
```

Runtime 执行以下固定检查：

- 所有 ID 属于本次候选目录。
- 所有段落来自同一 `sourceRevision`。
- 必需证据簇完整，或明确返回预算失败。
- 闭包扩展半径不超过策略上限。
- 最终消息按原始位置排序。
- 来源、变换和排除原因进入 provenance。

在第一版中，`expand` 和 `budgetProfile` 由可信策略提供，Planner 只能选择已批准档位。这样可先验证检索质量，不让小模型改变预算边界。

## 7. 评估拆分

每个 LongBench case 同时评估四层：

| 层 | 指标 |
|---|---|
| 证据覆盖 | gold evidence 是否被选中，Evidence Recall@k，闭包完整率 |
| 上下文效率 | 输入 token、选中比例、重复率、准备 P50/P95 |
| 生成质量 | 官方 F1、人工语义正确率、答案冗余率 |
| 运行可靠性 | Build 失败率、provider 失败率、未知 usage、超时率 |

必须使用固定的 full、head-tail、BM25、hybrid-without-closure、hybrid-with-closure 五组。这样能够区分召回失败、闭包失败和生成差异。

正式优化门槛需在 pilot 后预登记，并按任务分层。候选门槛包括与 full 的证据覆盖差值、相对 head-tail 的官方 F1、输入 token 节省、失败率和未知 usage。数值阈值不能从当前小样本直接外推。关键事实样本仍应检查是否出现单点证据完全丢失。

## 8. 实施顺序

### 阶段 A：立即修复

1. 增加相邻窗口闭包。
2. 增加证据覆盖日志和 `selectedUnitIds`。
3. 将预算从固定 10K 改为可配置档位。
4. 将最近优先从默认实验配置移出。

### 阶段 B：混合召回

1. 引入 BM25 或等价词法索引。
2. 增加实体和别名归一化。
3. 接入 embedding Reader，记录模型和索引版本。
4. 实现 hybrid-without-closure 与 hybrid-with-closure 对照。

### 阶段 C：压缩与产品化

1. 实现抽取式证据压缩。
2. 评估模型摘要并计入完整账本。
3. 将 evidence cluster、budget profile 和 provenance 接入正式 ContextPlan IR。
4. 在 LongBench 扩大样本后，再决定是否引入长期记忆、RAG 或更复杂插件。

## 决策

- **D-23-01：**证据闭包属于 Runtime，不交给 Planner。
- **D-23-02：**最近优先只作为对照组，不作为默认策略。
- **D-23-03：**词法召回只作为 hybrid 的一个通道。
- **D-23-04：**所有预算比较使用相同 token 口径，UTF-8 字节只用于早期调试。
- **D-23-05：**任何压缩结果都必须保留来源单元和变换版本。
