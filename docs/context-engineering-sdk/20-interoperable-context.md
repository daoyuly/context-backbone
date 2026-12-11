# 20 互操作上下文与受控导入导出

本文记录对 [Interoperable Context Letter](https://interoperable-context.org/letter) 的设计影响，作为后续详细设计的变更登记。Letter 于 2026-12-07 更新，主张用户能够在不同 Agent 和工具之间携带自己控制的上下文，同时承认会话历史、记忆、个性化和平台内部状态可以保持私有。

本文**不是已完成的 API 设计，也不是互操作标准的实现承诺**。它记录需要在后续主题中落地的方向，不改变当前 02–19 的既有契约。

## 与当前 Harness 的关系

导出的对象是经过 Export Policy 选择的 ContextView 或可移植素材子集。它可以包含 Skill、指令、证据和来源声明，但不默认包含租户私有会话、访问凭据、内部规划状态或未授权记忆。导入后的素材重新进入 Resolve，重新绑定作用域、来源版本、信任和能力，不沿用发送方的权限。格式转换损失、缺失来源和不可复用的依赖进入 trace。

## 需要加入的设计原则

### 1. 互操作性是素材的属性，不是所有 Context 的默认行为

Context 中的素材应能声明可见性和可移植性。一个 Context 可以同时包含可共享的 Skills、Instructions、知识文档和 Agent 产物，也可以包含只属于宿主的会话历史、长期记忆、个性化状态和内部系统信息。

可移植不等于可信、可执行或已授权。导入后的内容仍需要经过来源、权限、生命周期、信任等级和目标 Agent 能力检查。

### 2. 导入/导出是边缘适配能力

Build 核心继续使用 ContextBackbone 的规范模型。外部格式通过适配器进入或离开 Context，不让核心绑定某一生态格式：

```text
外部格式 / 协议
  -> Import Adapter
  -> 规范化 Material + Source + Portability metadata
  -> Context / Build / View
  -> Export Policy
  -> Export Adapter
  -> 目标 Agent 格式
```

初步需要覆盖的外部形式包括 Agent Skills、`AGENTS.md`、MCP 能力描述、知识库/文档格式和 Agent 产物。具体格式、版本和兼容矩阵待后续设计，不在本登记中假定已经兼容。

### 3. 导出应生成受策略约束的 View

Context 中存在某项素材，不代表它可以被导出。导出前需要检查：

- 当前主体、租户、session/branch 和来源许可；
- 素材的 portability 等级和目标格式能力；
- 是否包含私有记忆、内部指令、凭据、系统提示词或不可转移的引用；
- 导出后目标 Agent 是否具备执行所需的 Skill、工具和数据访问能力；
- 转换是否丢失来源、版本、约束、信任等级或生命周期信息。

导出报告应记录已导出、被排除、被降级和无法表达的素材及原因。不能静默把不可表达的语义转换成看似等价的文本。

### 4. 可携带与可执行必须分开

导出的 Skill 或工具说明只携带描述、依赖和约束，不自动授予目标 Agent 执行权。目标 Agent 必须重新完成能力发现、安装/启用、访问授权和工具执行检查。导入的 `AGENTS.md`、Instructions 或知识内容也不能凭文件格式获得更高 `authority`。

### 5. 投影和互操作格式不能替代权威记录

LanceDB 语义投影、摘要、topic projection 和导出文件均是派生表示。跨 Agent 迁移时，优先携带可验证的权威引用、版本和来源元数据；目标环境无法读取原来源时，应明确标记为快照/派生副本，并按策略决定是否允许使用。向量、相似度和话题状态不能作为可移植的权威记忆。

## 对现有设计的影响

| 现有主题 | 需要增加的变化 |
|---|---|
| 02 数据模型 | 增加素材可见性、可移植性、来源许可、导出能力和转换损失的规范字段或内部信封；不能破坏现有 authority/trust/source 语义 |
| 15 Context API | 增加后续 `import` / `export` 适配器入口的设计占位；默认只对显式选择的素材和目标执行，不导出整个 Context |
| 16 Build | 将导出视为一个受策略约束的投影/封存流程；导出的 View 不能绕过 Finalize、预算、协议和发送门禁 |
| 17 长期记忆 | 默认保持记忆和个性化私有；只有明确授权且满足数据分类、来源和删除要求时才允许导出或导入 |
| 18 Planner | Planner 可以在已授权的可移植素材目录中选择内容，但不能决定素材是否有权跨边界导出，也不能生成权限或许可证明 |
| 19 语义投影 | LanceDB 只作为本地派生索引；互操作时需重新生成/校验投影，不能直接把向量表当作共享记忆库 |
| 09/10 安全与观测 | 导入/导出增加出站数据、格式转换、许可证、敏感级别、导出审计和删除/撤销传播边界 |
| 14 交付与兼容 | 增加格式版本、能力协商、降级和回退矩阵；声明支持某格式不等于支持其所有语义 |

## 建议的可移植性等级

这是待评审的内部分类，用于限制默认行为：

| 等级 | 含义 | 默认处理 |
|---|---|---|
| `private` | 仅限当前宿主/租户/会话或内部实现 | 不进入导出目录；显式授权后也需专门策略 |
| `scoped-shareable` | 可以在指定租户、组织、项目或目标 Agent 间共享 | 只在目标和范围匹配时导出 |
| `portable` | 可通过稳定格式和来源元数据迁移 | 允许导出，但目标端重新校验能力和许可 |
| `derived-copy` | 摘要、向量、topic label 等派生副本 | 标记输入来源和损失；默认不能冒充原始记录 |
| `unknown` | 尚未完成分类或格式映射 | 默认拒绝导出或要求显式人工/宿主策略 |

等级不是权限。真正的导出授权、数据保留和目标访问仍由可信宿主决定。

## 最小适配器契约草案

以下是后续设计的占位，不是已发布 API：

```ts
interface ContextImportAdapter {
  readonly format: string;
  readonly version: string;
  inspect(input: ImportInput, options: ImportOptions): Promise<ImportManifest>;
  import(input: ImportInput, options: ImportOptions): Promise<ImportResult>;
}

interface ContextExportAdapter {
  readonly format: string;
  readonly version: string;
  inspect(view: ExportView, options: ExportOptions): Promise<ExportManifest>;
  export(view: ExportView, options: ExportOptions): Promise<ExportResult>;
}
```

适配器必须声明格式版本、支持的素材类型、可保留的来源/版本/约束字段、可能丢失的语义、所需目标能力、敏感数据范围、最大大小和失败策略。`inspect` 只生成计划和损失报告；真正 `import`/`export` 仍需在可信策略允许后执行。

导入流程应先解析和检查 manifest，再创建候选 Material；导入的正文、Skill、工具或指令不会因为来自标准格式而自动进入 View。导出流程应先根据 portability 和策略生成有限素材集，再渲染目标格式；导出结果的 digest、来源映射、目标格式版本和策略版本需要进入报告。

## 待后续落地的设计任务

1. 定义 02 中 portability、visibility、licence、exportability 和 loss report 的权威位置。
2. 选择第一批真正支持的格式，优先覆盖 Agent Skills、`AGENTS.md`、MCP 能力描述和普通文档，而不是一次覆盖所有生态。
3. 设计导入/导出与 `Material`、`SourceRef`、`ContextItem`、`View` 和 `RunManifest` 的映射。
4. 明确 private memory、个性化、系统指令和工具凭据的默认拒绝规则。
5. 设计能力协商：格式可携带的工具/Skill 依赖如何映射到目标 Agent 的已安装能力。
6. 设计转换损失、不可表达字段、引用失效和快照副本的报告格式。
7. 补充租户边界、跨组织导出、审计、撤销、删除传播和缓存失效的故障验证。
8. 用两个不同 Agent 宿主做 round-trip、partial export、unsupported feature 和权限拒绝实验。

## 当前决策登记

**D-20-01：支持受控互操作。** ContextBackbone 后续应支持跨 Agent 携带用户明确选择的 Context，但不把所有 Context 设为可导出。

**D-20-02：可移植性与权限分离。** portability 只说明格式和产品层面的携带可能性，不构成授权、事实真实性或工具执行权。

**D-20-03：导入导出经过适配器和核心门禁。** 外部格式不能绕过规范化、来源、租户、生命周期、预算、协议和 Finalize 检查。

**D-20-04：私有状态默认留在宿主。** 对话历史、长期记忆、个性化和平台内部状态默认 `private`；共享必须显式选择、授权并可追踪。

| 编号 | 待决问题 | 后续证据 |
|---|---|---|
| Q-20-01 | portability/visibility 字段放在 Material、Source envelope 还是独立 manifest | 两个格式 round-trip 和权限模型比较 |
| Q-20-02 | 第一批支持的格式及其版本范围 | 真实 Agent 宿主导入/导出验证 |
| Q-20-03 | Skill、工具说明和执行能力的依赖协商 | 安装、缺失、版本冲突和拒绝场景 |
| Q-20-04 | private memory 的选择性导出和撤销传播 | 多租户、个人数据删除和旧 View 发送门禁实验 |
| Q-20-05 | 转换损失和不可表达语义的报告格式 | 人工评审与机器可读报告对照 |
| Q-20-06 | 跨 Agent 来源引用、快照副本和重放等级 | 断开原来源、版本漂移和重建实验 |
