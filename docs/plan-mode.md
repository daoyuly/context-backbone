# Plan Mode 的 LLM 调用时序

`examples/extensions/plan-mode` 不单独维护一份给模型的执行上下文。每次 LLM 请求都读同一份会话数组。请求前临时抄一份出来过滤、再转成模型消息，原数组不改。点「Execute the plan」后的第一轮不会注入 `[EXECUTING PLAN]`。

本文是[动态上下文设计指南](context-design.md)的案例分析，重点展示会话日志、扩展状态和模型实际输入之间的关系。

**Source files:**

- [`examples/extensions/plan-mode/index.ts`](../examples/extensions/plan-mode/index.ts) — 模式开关、消息注入、`context` 过滤
- [`examples/extensions/plan-mode/utils.ts`](../examples/extensions/plan-mode/utils.ts) — bash 白名单、`Plan:` 解析、`[DONE:n]`
- [`src/core/agent-session.ts`](../src/core/agent-session.ts) — `prompt`、`sendCustomMessage`、`before_agent_start`
- [`src/core/messages.ts`](../src/core/messages.ts) — `convertToLlm`
- [`src/core/sdk.ts`](../src/core/sdk.ts) — `transformContext` 接到扩展的 `context` 事件
- [`packages/agent/src/agent-loop.ts`](../../agent/src/agent-loop.ts) — 每次模型请求前的过滤与转换
- [`packages/agent/src/agent.ts`](../../agent/src/agent.ts) — `_runLoop` 在进入循环时拷贝 `systemPrompt` 和 `tools`

## 一次 LLM 请求的固定管线

规划轮和执行轮都走这里。`streamAssistantResponse` 在真正调用模型前做完过滤和转换。

```mermaid
sequenceDiagram
    participant Runner as agentLoop
    participant XF as transformContext
    participant Ext as plan-mode context
    participant CV as convertToLlm
    participant LLM as 模型

    Runner->>Runner: 使用循环内的 messages 副本
    Runner->>XF: 整份 AgentMessage 数组
    XF->>Ext: context 事件
    alt planModeEnabled 为 true
        Ext-->>XF: 不返回，数组原样
    else 执行期或普通模式
        Ext-->>XF: 去掉 plan-mode-context 和含 PLAN MODE ACTIVE 的用户消息
    end
    Note over XF: 过滤结果只给这一次请求，不写回会话
    XF->>CV: 过滤后的数组
    CV->>CV: custom 一律变成 user，display 不参与判断
    CV->>LLM: systemPrompt + tools + user/assistant/toolResult
    LLM-->>Runner: assistant 消息，可能带 toolCall
```

`systemPrompt` 和 `tools` 在这次 `agent.prompt` 进入 `_runLoop` 时从 agent 状态拷走。执行前的 `setActiveTools` 赶得上这一轮。循环中途再改工具，这一轮的请求看不到。

`before_agent_start` 只挂在 `AgentSession.prompt` 上。`sendCustomMessage(..., { triggerTurn: true })` 直接调用 `agent.prompt`，不经过 `AgentSession.prompt`，因此不会触发 `before_agent_start`。

## 规划轮留下的会话

用户在规划模式里说「分析并给出计划」。这次走 `AgentSession.prompt`，会触发 `before_agent_start`。下面按模型先 `read`、再写出 `Plan:` 来画，所以有两次 LLM 请求。

```mermaid
sequenceDiagram
    participant User
    participant Session as AgentSession.prompt
    participant Ext as plan-mode
    participant Runner as agentLoop
    participant LLM as 模型
    participant Tool as 工具包装器

    User->>Session: 分析并给出计划
    Session->>Ext: before_agent_start
    Ext-->>Session: C1 plan-mode-context，display false
    Note over Session: 交给 agent 的是 [U1, C1]，不改 systemPrompt
    Session->>Runner: agent.prompt([U1, C1])
    Runner->>Runner: agent_start，turn_start，message_end U1，message_end C1

    Note over Runner,LLM: LLM-P1 会话副本 [U1, C1]
    Runner->>LLM: user U1，user [PLAN MODE ACTIVE]，tools 无 edit/write
    LLM-->>Runner: A1，toolCall read
    Runner->>Tool: tool_execution_start 后 execute
    Tool->>Ext: tool_call
    Note over Ext: 不是 bash，直接放过
    Tool-->>Runner: R1 toolResult
    Runner->>Ext: turn_end
    Note over Ext: executionMode 为 false，不打勾

    Note over Runner,LLM: LLM-P2 副本 [U1, C1, A1, R1]，C1 仍在，再次原样通过
    Runner->>LLM: 同上再加 assistant A1 和 tool R1
    LLM-->>Runner: A2 正文含 Plan:，无 toolCall
    Runner->>Ext: turn_end
    Runner->>Ext: agent_end
    Ext->>Ext: 从 A2 抽出 todoItems
    Ext->>Runner: append C2 plan-todo-list，不开新轮
    Ext->>User: select 下一步
```

`agent_end` 之后，会话里按顺序是：

| 标记 | 角色 | 内容 |
|---|---|---|
| U1 | user | 用户的分析请求 |
| C1 | custom `plan-mode-context` | `[PLAN MODE ACTIVE]` 和 `Plan:` 格式要求 |
| A1 | assistant | `read` 调用 |
| R1 | toolResult | 文件内容 |
| A2 | assistant | 带 `Plan:` 的编号计划 |
| C2 | custom `plan-todo-list` | `**Plan Steps:**` 列表 |

C1、C2 存在会话里。C1 只是每次请求前被滤掉，没有从会话删除。`display: false` 只影响界面，`convertToLlm` 仍会把这条 custom 消息转成 user 消息。

bash 白名单发生在工具包装器里：`tool_execution_start` 之后、真正执行之前发 `tool_call`。规划开启且工具名是 `bash` 时，`isSafeCommand` 不通过就 `block: true`，包装器用 reason 抛错，命令不会跑。`edit` / `write` 在规划期不在活动工具列表里，模型发不出对应调用。

## 点执行后的 LLM 请求

选 Execute 时扩展先关规划、打开 `executionMode`，把工具换成 `read`、`bash`、`edit`、`write` 并重建设系统提示，然后 `sendMessage(C3, { triggerTurn: true })`。这条路径是 `agent.prompt(C3)`，不经过 `AgentSession.prompt`，所以没有 `before_agent_start`，也不会出现 `[EXECUTING PLAN]`。

```mermaid
sequenceDiagram
    participant User
    participant Ext as plan-mode
    participant Session as sendCustomMessage
    participant Runner as agentLoop
    participant XF as context 过滤
    participant LLM as 模型
    participant Tool as 工具包装器

    User->>Ext: Execute the plan
    Ext->>Ext: planModeEnabled=false，executionMode=true，setActiveTools 四件套
    Ext->>Session: C3 plan-mode-execute，Start with 第一步
    Session->>Runner: agent.prompt(C3)
    Note over Runner: 副本 = 规划六条 + C3，此时仍没有执行清单

    Note over Runner,LLM: LLM-E1
    Runner->>XF: [U1, C1, A1, R1, A2, C2, C3]
    XF->>XF: 丢掉 C1
    XF->>LLM: system 已是普通工具提示
    Note over LLM: user U1，assistant A1，tool R1，assistant A2，user C2，user C3，tools 含 edit、write

    LLM-->>Runner: A3，toolCall edit，正文可含 [DONE:1]
    Runner->>Tool: execute edit
    Tool->>Ext: tool_call
    Note over Ext: planModeEnabled 已关，bash 白名单不跑
    Tool-->>Runner: R2
    Runner->>Ext: turn_end
    Ext->>Ext: 扫 [DONE:1]，改内存 todo，appendEntry 不进模型消息

    Note over Runner,LLM: LLM-E2 同一次 agent 循环
    Runner->>XF: 上面的数组再加 A3、R2
    XF->>XF: 再丢掉 C1，其余原样
    XF->>LLM: E1 的六条 + assistant A3 + tool R2
    Note over LLM: 剩余步骤清单仍是开头那份 C2，打勾不会改写任何消息
    LLM-->>Runner: A4 无 toolCall
    Runner->>Ext: turn_end，再扫 [DONE:n]
    Runner->>Ext: agent_end
    alt 步骤已全部打勾
        Ext->>Runner: append C4 plan-complete，不开新轮
        Ext->>Ext: 清空 executionMode 和 todo
    else 还有未完成步骤
        Ext->>Ext: 直接返回，不弹菜单
    end
```

LLM-E1 实际送进模型的消息是：

1. `user`：U1，原始分析请求
2. `assistant`：A1，规划时的 `read`
3. `toolResult`：R1
4. `assistant`：A2，正文里的 `Plan:` 原文
5. `user`：C2，`**Plan Steps:**` 列表
6. `user`：C3，`Execute the plan. Start with: <第一步>`

计划以两种形态同时在上下文里：A2 是模型自己写过的计划，C2 是扩展抽出来再发回的列表。C3 只点名第一步。系统提示里没有执行约束，约束文本也不在这六条里。

同一次循环里的 LLM-E2 只是在这六条后面接上 A3 和 R2。`[DONE:1]` 如果写在 A3 的正文里，下一次请求能看见这句话，但步骤列表不会因此改成「剩余步骤」。`appendEntry("plan-mode")` 只给恢复会话用，`convertToLlm` 不会读它。

循环在没有 toolCall、也没有 follow-up 时结束。未完成的步骤就停在这里，直到下一条用户消息。

## 用户再发一条消息时

执行还没结束，用户又说话。这次走 `AgentSession.prompt`，`before_agent_start` 才注入剩余步骤。

```mermaid
sequenceDiagram
    participant User
    participant Session as AgentSession.prompt
    participant Ext as plan-mode
    participant Runner as agentLoop
    participant XF as context 过滤
    participant LLM as 模型

    User->>Session: 继续做下一步
    Session->>Ext: before_agent_start
    Ext-->>Session: C5 plan-execution-context，display false
    Note over Ext: 正文是当时还没打勾的步骤，外加按顺序做、写 [DONE:n]
    Session->>Runner: agent.prompt([U2, C5])

    Note over Runner,LLM: LLM-E3 新的一次 agent 循环
    Runner->>XF: 旧会话 + A3 R2 A4 + U2 + C5
    XF->>XF: 仍只丢掉 C1 这类规划提示
    Note over XF: C5 留下。以后每次 prompt 再追加一条新的 C5，旧的也留着
    XF->>LLM: 执行期已有的 user/assistant/tool + user U2 + user [EXECUTING PLAN] 剩余步骤
```

C5 跟 C3 一样写入会话。再下一次用户消息会再追加一条新的 C5，内容是那一刻的剩余步骤。过滤只删规划提示（`customType === "plan-mode-context"`，以及正文含 `[PLAN MODE ACTIVE]` 的用户消息）。`plan-execution-context` 会叠在历史里。

全部步骤打勾后，`agent_end` 把 `executionMode` 清掉，再追加一条 `plan-complete`（`triggerTurn: false`）。之后的用户消息不再注入执行清单。

恢复会话时，步骤和执行开关从最后一条 `plan-mode` 自定义条目读回，`[DONE:n]` 从最后一条 `plan-mode-execute` 之后的助手文本重扫。真正把剩余步骤再送给模型，要等下一次 `AgentSession.prompt`。
