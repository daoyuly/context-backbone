# 15 顶层 Context API、素材与生命周期

本文是基于现有 [01 架构](01-architecture.md)、[02 公共数据模型](02-data-model.md)、[03 端口](03-ports.md)和 [08 恢复](08-recovery-cache.md)提出的顶层体验设计，供评审。下文的高层 API 和多素材管理示例为**目标设计**；已落地的文本子集另有明确声明，不改变 02 的权威底层契约，也不承诺已有包导出。Build 宏阶段与扩展协议的细节参见后续专题；本文件只规定顶层所需边界。小模型提出受约束上下文计划的专题见 [18 Context Planner](18-context-planner.md)，不改变 Context 的素材管理职责。

## 今天可以接入的文本路径

宿主先用可信身份、模型、计数器、快照与授权能力创建 `createContext(config)`。已有调用如下；其中 `goalEnvelope` 由宿主验证来源，`dispatch` 表示应用已绑定的发送适配器。

```ts
await context.add({ role: "user", content: input }, { expectedRevision: context.revision });
const built = await context.build({ goal: goalEnvelope });
if (!built.ok) throw new Error(built.error.code);
await dispatch(built.result);
```

当前 add 接受 user/assistant 文本。工具协议、模型调用及业务循环由宿主处理。下文的 update/remove 是按作用域的条件写目标：验证当前主体和期望版本，提交新版本后使派生索引与工作集失效；旧 View 在发送前复核当前授权和版本适用性。 [现行声明](../../src/context/index.d.ts) · [可运行 Agent](../../examples/vertical-slice/README.md)

## 目标与基本概念

入门开发者在自己的 Agent Loop 中，用 Context 管理消息及其他素材，在每次模型调用前构建 View；无需先手工组装检索、排序和预算流程。高级开发者可接入来源、处理器、策略、事件和插件，并在公开扩展点使用组合或可选基类。宿主继续负责循环终止、模型调用、工具执行、业务状态和实际权限。

| 概念 | 提案定义 |
|---|---|
| `Backbone` | 应用级配置与能力注册入口；创建或绑定 Context，不持有可变的全局当前会话 |
| `Context` | 绑定作用域及可信访问能力的工作空间句柄，统一管理该范围可用的素材并发起 Build |
| `Material` | Context 中可管理、可参与构建的一项素材声明，可包含值、资源引用或动态来源 |
| `Build` | 固定本次输入后解析、选择、处理、预算、渲染和校验素材的过程 |
| `View` | 成功构建后封存的一次模型请求视图，绑定消息、工具、模型配置、来源和报告 |

素材声明不是最终模型消息：一个 Skill 可解析为多条非可信说明和资源引用；记忆来源可返回多条记忆或空结果；多条消息可在显式启用处理时生成摘要。`Material` 是顶层管理概念，现有 `ContextItem` 暂作为 02 的底层候选模型；两者如何映射须经具体类型和来源门禁设计，不能直接改名等同。`Context` 是公开外观，不是 01 中每次运行的内部 Context Manager，也不要求接管宿主已有会话数据库。

## 渐进式接入

以下示例为职责伪代码，省略适配器的具体类型；`modelGateway.send` 是宿主提供并校验 View 绑定的能力，不是已存在的 SDK 方法。

```ts
const context = await ContextBackbone.local({
  model: modelConfig,
  system: "你是一个编程助手。",
  tools: [readFileTool.definition],
});

await context.add({ role: "user", content: userInput });
while (true) {
  const view = await context.build();
  const reply = await modelGateway.send(view);
  await context.add(reply);
  if (!reply.toolCalls?.length) break;
  const results = await toolExecutor.executeAll(reply.toolCalls);
  await context.add(...results);
}
```

`local` 仅提议用于显式单用户内存场景，默认命名空间独立，不代表生产授权、持久化或计数能力。生产环境显式提供存储、模型能力、可信访问和快照解析；不能用请求正文中的租户 ID 代替认证授权：

```ts
const backbone = createContextBackbone({
  storage: tenantAwareStorage,
  tenancy: { mode: "multi-tenant", accessProvider },
  plugins: [memoryPlugin, skillPlugin],
  policy: contextPolicy,
});
const access = await auth.authorize(request);
const context = await backbone.open({
  access, session: conversationId, branch: "main",
});
const view = await context.build({ goal: "检查认证逻辑" });
```

Facade 可封装可信输入的获取，但实际构建仍须形成 02 的 `CompileRequest` 与 `CompileOptions`，包括匹配的 `scope`、`snapshot`、可信 `access` 和 `snapshotBinding`，并处理 `CompileOutcome`。`build()` 抛结构化错误或 `tryBuild()` 返回联合结果仅是候选体验，公共错误风格尚未决定。失败不能返回可发送的部分结果。成功 View 的消息包含其表达的系统/开发者指令，宿主转换供应商格式时不能重复附加；消息、工具和完整模型配置必须保持绑定。发送前仍需检查撤权、过期和目标配置变化，按宿主策略拒绝或重新编译。

## Material 的形式与管理

`kind` 描述业务语义，如 message、instruction、skill、tool、memory、knowledge、state；`form` 描述获得方式。实际类型应为具名可校验联合，多模态和工具协议块保留 02 的身份和顺序，不能统一降成文本。

| 形式 | 含义 | 例子 |
|---|---|---|
| value | 声明包含具体值 | 用户消息、工具定义 |
| reference | 指向可解析的资源 | 特定版本的 Skill 或文档 |
| source | 构建时按授权范围返回内容 | 长期记忆检索器、Skill 注册表 |

统一入口表达管理意图，不保证所有类型都支持相同权限或操作：

```ts
await context.add(message("user", "分析认证流程"));
await context.add(skillRef("code-review", { version: "2" }));
await context.update(materialId, change, { expectedRevision });
await context.remove(materialId, { expectedRevision });
const materials = await context.list({ kind: "skill" });
```

`add` 接入值或声明；`update` 修改 Context 拥有的内容或引用；`remove` 表示从当前 Context 后续构建中移除或解绑，不默认删除外部源数据或历史备份。外部写入或物理擦除需来源单独提供的授权能力和明确保留语义。不支持的操作返回类型化错误；普通调用方不能修改、停用或移除可信策略规定的必需义务。ID 命名空间、批量操作和错误形式待评审；同一存储边界内条件写及幂等语义沿用 03，跨存储不承诺原子事务。

素材管理状态与本次适用性分开：注册、启用、停用、移除是管理状态；会话、任务、阶段、步骤、时间范围和单次调用决定适用性。素材存在不代表本次适用；适用不代表必定被选择或进入 View。调用方声明的生命周期与权限只是输入，不自证来源、授权或必需性。

类型化入口可映射同一素材集合，例如 `context.messages`、`context.instructions`、`context.skills`、`context.tools`；不应形成相互独立、互不一致的状态。直接消息写入应保留顺序、多模态和工具调用/结果协议关系。修改已有后续记录的历史消息须明确分支及因果语义，不能默默将后续结果归因于修改后的输入。

## 动态指令、Skill 和工具

指令可来自应用、租户、Context 或单次 Build。字符串是便利输入，内部需有身份、可信来源和生命周期；system 字段名本身不授予系统权限。较低权限调用方不能删除或覆盖宿主强制指令，本轮必需指令缺失、未授权、过期或超预算时失败。单次输入仅用于当前 Build，不隐式写入：

```ts
await context.instructions.set("task-rules", {
  content: "本任务使用 TypeScript。", lifetime: "task",
});
const view = await context.build({
  instructions: [instruction("先分析接口")],
});
```

Skill 是可版本化复合资源，可能包含说明、引用资料及工具需求。应区分**注册**（可发现）、**激活**（后续构建默认考虑）和**加载**（某次 Build 实际解析具体版本）：

```ts
await context.skills.add(skillRef("code-review", { version: "2" }));
await context.skills.activate("code-review");
const view = await context.build({ skills: ["code-review"] });
await context.skills.deactivate("code-review");
```

会话激活和停用是显式写入；`build({ skills })` 仅调整本次选择。自动选择是否调用模型、延迟、费用与失败策略须显式配置；默认模式待评审。Skill 正文不自动具有系统权限，所声明工具需求也不自动获得工具执行权限。缺少必需依赖时失败，或按预声明策略排除可选 Skill 并报告；不能声称完整加载。报告应记录实际使用的版本和选择结果。

Context 管理模型可见工具定义和选择条件；宿主执行器另行授权和执行。便捷注册可以接受定义及执行函数，但架构上应分离两者。工具选择在预算前从预授权集合中收窄并固定定义与顺序；模型请求和执行时分别复核适用性。已构建 View 不因工具后续更新而原地变化。

## 策略与预算

策略不是普通 Material：Material 提供内容，可信策略规定哪些内容必须保留及如何使用。建议提供可版本化预设和显式高级配置：

```ts
const policy = {
  budget: { reservedOutputTokens: 4096, maxInputTokens: 16000 },
  history: { strategy: "recent-first", keepRecentTurns: 6 },
  overflow: { optional: "drop-by-priority", required: "fail" },
};
```

应用、租户、Context 和单次 Build 配置不能简单做通用对象深合并。每个字段须定义合并规则：例如限额取获授权范围内更严格值、工具集合取允许范围的交集、普通排序偏好可按明确优先级覆盖。单次调用默认只收紧强制约束，放宽需可信宿主授权。类别预算比例作为软目标还是硬上限尚待评审，未使用额度如何再分配须明确。

预算覆盖规范消息中已有的指令、消息、工具定义、协议封装及输出预留；必需组超限失败，工具调用及结果保持协议闭包。摘要默认不隐式启用：启用模型摘要须单独授权出站、计费并记录来源；编译产生的摘要作为派生产物，持久化需显式提交。供应商实际请求还须按 [06](06-budget-rendering.md) 和宿主边界复核。

## 作用域、分支与并发

Context 句柄绑定可信访问、session 和 branch，可选 task；`tenantId` 缺省只允许显式单租户配置。多租户缺少租户、授权无法验证或作用域不匹配应失败，不能回退默认租户。句柄不提供可变全局 `currentTenant`；跨租户或会话获取新句柄。访问在创建后可能撤销，操作及发送边界按宿主策略复核。数据源、存储、缓存和观测各自落实隔离；类型接口不能隔离进程内恶意插件。

`phase` / `step` 是宿主定义的适用性标识，Build 不自动推进业务状态。宿主可以保持已有会话与分支所有权，通过适配器绑定 Context；`create`、`open`、`bind` 是否分成公开方法仍待决定。打开不存在的会话不应静默创建，除非调用者显式选择创建行为。

分支创建建议返回新句柄，不改变原 Context：

```ts
const alternative = await context.fork({
  from: messageId, branch: "alternative", mode: "replace",
});
```

此例的 `replace` 假设在目标消息之前分叉，替换消息由调用方加入；实际边界以宿主分支适配器的明确契约为准。祖先路径、分叉点包含性、Skill 激活和工具配置继承须绑定到分叉时有效状态；外部来源不被物理复制，读取仍重新授权。分支合并不作为首版承诺。分支和快照可能是适配器可选能力，能力发现方式待评审。

素材写入返回适配器分配的不透明 revision；可通过 `expectedRevision` 检测并发冲突，不做字符串排序。Build 在异步读取前固定 Context、策略、来源和模型等所需版本；后续写入不混入本次结果。快照恢复需重新验证当前授权、来源可用性和生命周期；恢复 Context 不保证相同 View，更不保证模型或工具执行结果相同。快照一致性和失败行为沿用 [08](08-recovery-cache.md)。

## 决策与待验证问题

**D-15-01：统一入口，不统一所有权。** Material 是管理声明，具体值、引用和来源具有各自的更新、解绑及权限语义。

**D-15-02：每次构建生成封存 View。** 编译默认不写权威业务状态；消息、工具、模型和来源绑定随结果交付，宿主负责发送及执行边界。

| 问题 | 所需证据或决策 |
|---|---|
| Q-15-01 | `build` 抛错还是结果联合、是否提供 `tryBuild`；通过真实接入示例评估一致性与易用性 |
| Q-15-02 | Material 与 02 `ContextItem` 的完整类型映射及外部来源绑定；覆盖多模态和工具协议 |
| Q-15-03 | Skill 默认显式激活或自动选择、版本和资源格式；需验证授权、成本和失败行为 |
| Q-15-04 | `open/create/bind`、分支继承与能力发现的公共形状；需覆盖已有宿主会话适配器 |
| Q-15-05 | 预算类别软目标与硬上限的精确分配及策略合并规则；需可重复预算样例 |
| Q-15-06 | 消息编辑、批量修改及跨来源一致性；明确条件写、协议闭包和事务边界 |

所有示例及验收方向均为待实施设计，不能据此声明 SDK 或生产隔离能力已经交付。
