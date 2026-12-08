// Exploratory GLM Agent slice. ContextBackbone selects each request's history;
// the host remains responsible for provider protocol mapping and tool execution.
import { createContext } from "../../src/context/index.js";
import { createBoundDispatcher } from "../../src/dispatch/index.js";

const apiKey = process.env.GLM_API_KEY;
const modelId = process.env.GLM_MODEL;
const baseUrl = process.env.GLM_BASE_URL;
const mode = process.argv[2] || "context";
const maxChars = Number(process.env.CONTEXT_MAX_CHARS || 6000);
const maxCallsPerTurn = 8;
const variantId = process.env.CONTEXT_EVAL_VARIANT || "cedar-auth";

if (!apiKey || !baseUrl || !modelId) throw new Error("Set GLM_API_KEY, GLM_BASE_URL, and GLM_MODEL before running this example.");
if (!["baseline", "context"].includes(mode)) throw new Error("Usage: node --env-file=.env examples/vertical-slice/agent.mjs baseline|context");
if (!Number.isSafeInteger(maxChars) || maxChars < 1) throw new Error("CONTEXT_MAX_CHARS must be a positive integer.");

const variants = Object.freeze({
  "cedar-auth": Object.freeze({ codename: "CEDAR-42", order: Object.freeze(["auth", "owners", "deploy"]) }),
  "maple-owners": Object.freeze({ codename: "MAPLE-17", order: Object.freeze(["owners", "deploy", "auth"]) }),
  "birch-deploy": Object.freeze({ codename: "BIRCH-9", order: Object.freeze(["deploy", "auth", "owners"]) }),
  "pine-mixed": Object.freeze({ codename: "PINE-88", order: Object.freeze(["auth", "deploy", "owners"]) }),
});
const variant = variants[variantId];
if (!variant) throw new Error(`Unknown CONTEXT_EVAL_VARIANT: ${variantId}`);

const scope = { tenantId: "vertical-slice", sessionId: `run-${Date.now()}`, branchId: "main" };
const snapshot = { eventRevision: "local-fixture-v1", stateRevision: "local-fixture-v1", policyRevision: "local-fixture-v1" };
const access = { principalRef: "local-demo-user", authorizationRevision: "local-demo-auth-v1", scope, grantRefs: ["local-project-files-read"] };
const model = { provider: "glm", api: "chat-completions", id: modelId, modelRevision: "configured-model", endpointRef: "configured-glm-endpoint", endpointRevision: "local-config-v1", contextWindow: Number(process.env.GLM_CONTEXT_WINDOW || 32768), reservedOutputTokens: Number(process.env.GLM_RESERVED_OUTPUT_TOKENS || 2048), capabilityRevision: "chat-tools-v1", requestConfiguration: {} };
const instructions = "You are a project assistant. Use the available tool to check project facts before answering. Distinguish facts from assumptions and be concise.";
const files = Object.freeze({
  "auth.md": "Authentication uses short-lived access tokens. The API validates tokens on every request. Refresh tokens are rotated after use.",
  "deploy.md": "Production deploys run after tests pass. A deployment is rolled back when the health check fails for five minutes.",
  "owners.md": "The platform team owns authentication. The infrastructure team owns production deployments.",
});
const toolEvents = [];
const providerTools = [{ type: "function", function: {
  name: "read_project_file",
  description: "Read a project reference file. Available names: auth.md, deploy.md, owners.md.",
  parameters: { type: "object", properties: { name: { type: "string", enum: Object.keys(files) } }, required: ["name"], additionalProperties: false },
} }];
const groupByItemId = new Map();
const sourceRecords = new Map();
const requiredCurrentIds = new Set();
let activeTurnGroupId;
let activeGoal;
let groupSequence = 0;

const roughCount = async ({ messages }) => {
  const instructionTokens = Math.ceil(instructions.length / 4);
  const messageTokens = Math.ceil(JSON.stringify(messages).length / 4);
  const toolTokens = Math.ceil(JSON.stringify(providerTools).length / 4);
  const overheadTokens = 8;
  return {
    tokens: instructionTokens + messageTokens + toolTokens + overheadTokens,
    accuracy: "estimated",
    allocation: "estimated",
    counterRevision: "vertical-slice-char-div-four-v1",
    allocationValues: { instructionTokens, messageTokens, toolTokens, overheadTokens },
  };
};

const context = createContext({
  scope, snapshot, access, model,
  goalMode: "strict",
  verifyGoal: async (goal, current) => {
    const record = sourceRecords.get(goal.source.ref);
    if (!record || record.role !== "user" || record.text !== goal.text || record.revision !== goal.source.revision
      || record.groupId !== goal.turnRef || goal.source.type !== "demo-turn"
      || JSON.stringify(goal.scope) !== JSON.stringify(current.scope)
      || goal.policyRevision !== current.snapshot.policyRevision) return { verified: false };
    return { verified: true, bindingRef: record.id, resolverRevision: "demo-turn-store-v1" };
  },
  safetyMarginTokens: 128,
  tenancyMode: "multi-tenant",
  countRequest: roughCount,
  verifyCountCapability: async ({ count }) => count.counterRevision === "vertical-slice-char-div-four-v1",
  verifyInitialSnapshot: async () => true,
  authorizeWrite: async () => true,
  resolveSnapshotBinding: async ({ scope: currentScope, snapshot: currentSnapshot }) => ({ scope: currentScope, snapshot: currentSnapshot, consistency: { kind: "nonAtomic", reasonCode: "local-example" } }),
  verifyAccess: async (candidate) => candidate.authorizationRevision === access.authorizationRevision && candidate.scope.tenantId === scope.tenantId,
  verifySnapshotBinding: async (binding) => binding.consistency.kind === "nonAtomic" && binding.scope.tenantId === scope.tenantId,
  verifyModelTarget: async (candidate) => candidate.provider === "glm" && candidate.id === modelId,
  authorizeItem: async (item) => ({ allowed: true, sourceVerified: true, permittedAuthority: item.authority, trust: item.trust }),
  plannerMode: "required",
  programRevision: "vertical-slice/context-program-v1",
  plannerProfileRevision: `local-selector-${mode}-v1`,
  promptTemplateRevision: "local-selector-prompt-v1",
  resolveRequiredItemIds: async ({ candidateIds }) => candidateIds.filter((id) => requiredCurrentIds.has(id)),
  // A deterministic host planner proposes complete turn groups. ContextBackbone
  // validates/selects candidate IDs and compiles the selected material each call.
  planner: async ({ candidates }) => {
    const groups = new Map();
    for (const candidate of candidates) {
      const groupId = groupByItemId.get(candidate.id);
      if (!groupId) continue;
      const group = groups.get(groupId) ?? { ids: [], chars: 0, latest: 0 };
      group.ids.push(candidate.id);
      group.chars = JSON.stringify(protocolGroups.get(groupId)).length;
      group.latest = Math.max(group.latest, Number(groupId.slice("turn-".length)) || 0);
      groups.set(groupId, group);
    }
    const fixedChars = instructions.length + JSON.stringify(providerTools).length;
    const current = groups.get(activeTurnGroupId);
    if (!current) throw new Error("Current turn is missing from the Context candidate set.");
    if (mode === "baseline") {
      return { decisions: [{ kind: "select", target: "candidate", ids: candidates.map(({ id }) => id) }] };
    }
    let used = fixedChars + current.chars;
    if (used > maxChars) throw new Error("The current turn and fixed instructions exceed CONTEXT_MAX_CHARS; increase the limit.");
    const selected = new Set(current.ids);
    const older = [...groups.entries()].filter(([id]) => id !== activeTurnGroupId).sort((a, b) => b[1].latest - a[1].latest);
    for (const [, group] of older) {
      if (used + group.chars > maxChars) continue;
      for (const id of group.ids) selected.add(id);
      used += group.chars;
    }
    return { decisions: [{ kind: "select", target: "candidate", ids: candidates.filter(({ id }) => selected.has(id)).map(({ id }) => id) }] };
  },
});

function toStoredText(message) {
  if (message.role === "tool") return JSON.stringify({ protocol: "tool-result", tool_call_id: message.tool_call_id, content: message.content });
  if (message.tool_calls?.length) return JSON.stringify({ protocol: "assistant-tool-calls", content: message.content ?? null, tool_calls: message.tool_calls });
  return typeof message.content === "string" ? message.content : JSON.stringify(message.content);
}

async function appendProtocolMessage(message) {
  const stored = { role: message.role === "assistant" || message.role === "tool" ? "assistant" : "user", content: toStoredText(message) };
  const result = await context.add(stored);
  groupByItemId.set(result.id, activeTurnGroupId);
  sourceRecords.set(result.id, Object.freeze({ id: result.id, revision: result.revision, groupId: activeTurnGroupId, role: message.role, text: stored.content, protocol: JSON.stringify(message) }));
  if (activeTurnGroupId) requiredCurrentIds.add(result.id);
  return result;
}

function executeTool(call) {
  if (call.function?.name !== "read_project_file") {
    toolEvents.push({ turn: Number(activeTurnGroupId?.slice("turn-".length)) || null, name: call.function?.name ?? null, file: null, ok: false, reason: "Unknown tool" });
    return JSON.stringify({ error: "Unknown tool" });
  }
  try {
    const args = JSON.parse(call.function.arguments);
    if (typeof args.name !== "string" || !Object.hasOwn(files, args.name)) {
      toolEvents.push({ turn: Number(activeTurnGroupId?.slice("turn-".length)) || null, name: call.function.name, file: args.name ?? null, ok: false, reason: "Unknown file" });
      return JSON.stringify({ error: "Unknown file" });
    }
    toolEvents.push({ turn: Number(activeTurnGroupId?.slice("turn-".length)) || null, name: call.function.name, file: args.name, ok: true });
    return JSON.stringify({ name: args.name, content: files[args.name] });
  } catch {
    toolEvents.push({ turn: Number(activeTurnGroupId?.slice("turn-".length)) || null, name: call.function.name, file: null, ok: false, reason: "Invalid tool arguments" });
    return JSON.stringify({ error: "Invalid tool arguments" });
  }
}

function selectedProviderMessages(outcome) {
  if (!outcome.ok) throw new Error(`${outcome.error.code}: ${outcome.error.reasonCode}`);
  const selectedGroups = new Set(outcome.result.messages.flatMap(({ itemIds }) => itemIds).map((id) => groupByItemId.get(id)).filter(Boolean));
  if (!selectedGroups.has(activeTurnGroupId)) throw new Error("ContextBackbone plan omitted the current complete turn.");
  const turns = [...selectedGroups].sort((a, b) => Number(a.slice("turn-".length)) - Number(b.slice("turn-".length)));
  return turns.flatMap((groupId) => protocolGroups.get(groupId));
}

const protocolGroups = new Map();

async function buildMessages() {
  const outcome = await context.build({ goal: activeGoal });
  const messages = selectedProviderMessages(outcome);
  const includedGroups = [...new Set(outcome.result.messages.flatMap(({ itemIds }) => itemIds).map((id) => groupByItemId.get(id)).filter(Boolean))]
    .sort((a, b) => Number(a.slice(5)) - Number(b.slice(5)));
  return {
    outcome,
    messages,
    context: {
      planStatus: outcome.result.planner?.status ?? "unavailable",
      includedTurns: includedGroups.map((id) => Number(id.slice(5))),
      excludedTurns: [...protocolGroups.keys()].filter((id) => !includedGroups.includes(id)).map((id) => Number(id.slice(5))),
      sdkEstimatedInputTokens: outcome.result.budget.inputTokens,
      counter: outcome.result.budget.counterRevision,
      estimatedCharacters: includedGroups.reduce((sum, id) => sum + JSON.stringify(protocolGroups.get(id)).length, instructions.length + JSON.stringify(providerTools).length),
      characterLimit: mode === "context" ? maxChars : null,
    },
  };
}

async function respond(built) {
  const base = baseUrl.replace(/\/+$/, "");
  const endpoint = base.endsWith("/chat/completions") ? base : `${base}/chat/completions`;
  if (endpoint !== "https://open.bigmodel.cn/api/paas/v4/chat/completions") throw new Error("This example requires the official GLM endpoint https://open.bigmodel.cn/api/paas/v4.");
  const body = JSON.stringify({ model: modelId, messages: [{ role: "system", content: instructions }, ...built.messages], tools: providerTools });
  const dispatcher = createBoundDispatcher(built.outcome, {
    endpoint, method: "POST", adapterRevision: "glm-turn-groups-v1", body,
    verify: async (binding, { result, body: candidateBody }) => {
      if (binding.endpoint !== "https://open.bigmodel.cn/api/paas/v4/chat/completions" || binding.method !== "POST" || binding.adapterRevision !== "glm-turn-groups-v1"
        || result.manifest.goalBinding?.mode !== "verified" || result.manifest.goalBinding.bindingRef !== activeGoal.source.ref
        || binding.model.id !== modelId || binding.authorizationRevision !== access.authorizationRevision
        || binding.snapshotBinding.snapshot.eventRevision !== context.revision) return false;
      const goalDecision = await contextGoalVerification(activeGoal, binding.snapshotBinding.snapshot);
      if (!goalDecision) return false;
      const selectedIds = result.messages.flatMap((message) => message.itemIds);
      const selectedSet = new Set(selectedIds);
      for (const id of selectedIds) {
        const record = sourceRecords.get(id);
        const message = result.messages.find((entry) => entry.itemIds.includes(id));
        if (!record || !message || message.content[0]?.text !== record.text) return false;
      }
      for (const groupId of built.context.includedTurns.map((turn) => `turn-${turn}`)) {
        const records = [...sourceRecords.values()].filter((record) => record.groupId === groupId);
        const group = protocolGroups.get(groupId);
        if (!group || records.length !== group.length || records.some((record, index) => !selectedSet.has(record.id) || record.protocol !== JSON.stringify(group[index]))) return false;
      }
      return candidateBody === JSON.stringify({ model: modelId, messages: [{ role: "system", content: instructions }, ...selectedProviderMessages({ ok: true, result })], tools: providerTools });
    },
    transport: async ({ endpoint: target, method, body: fixedBody, signal }) => {
      const response = await fetch(target, { method, redirect: "error", headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" }, body: fixedBody, signal });
      if (response.url !== endpoint) throw new Error("GLM endpoint redirect rejected.");
      if (!response.ok) return { httpStatus: response.status };
      return { httpStatus: response.status, data: await response.json() };
    },
  });
  const dispatched = await dispatcher.dispatch();
  const dispatch = { status: dispatched.status, attemptRef: dispatched.attemptRef, payloadDigest: dispatched.binding.payloadDigest, adapterRevision: dispatched.binding.adapterRevision };
  if (dispatched.status !== "completed") {
    const error = new Error(`GLM delivery outcome unknown: ${dispatched.errorCode}`);
    error.dispatch = dispatch;
    throw error;
  }
  if (dispatched.response.httpStatus !== 200) {
    const error = new Error(`GLM request failed with HTTP ${dispatched.response.httpStatus}; check model access and credentials.`);
    error.dispatch = dispatch;
    throw error;
  }
  const data = dispatched.response.data;
  const invalid = (message) => {
    const error = new Error(message);
    if (data.usage && typeof data.usage === "object") error.usage = data.usage;
    throw error;
  };
  const choice = data.choices?.[0];
  const message = choice?.message;
  if (!message || !["stop", "tool_calls"].includes(choice.finish_reason)) invalid(`Incomplete model response: ${choice?.finish_reason || "unknown"}`);
  if (message.content !== null && message.content !== undefined && typeof message.content !== "string") invalid("Invalid model response: assistant content must be a string or null.");
  const toolCalls = message.tool_calls;
  if (choice.finish_reason === "tool_calls" && (!Array.isArray(toolCalls) || toolCalls.length === 0)) invalid("Invalid model response: finish_reason tool_calls requires tool_calls.");
  if (toolCalls !== undefined && (!Array.isArray(toolCalls) || toolCalls.length > 16 || toolCalls.some((call) => !call || typeof call.id !== "string" || !call.id || call.type !== "function" || !call.function || typeof call.function.name !== "string" || !call.function.name || typeof call.function.arguments !== "string" || Buffer.byteLength(call.function.arguments, "utf8") > 8192))) invalid("Invalid model response: tool_calls shape or size is invalid.");
  if (choice.finish_reason === "stop" && toolCalls?.length) invalid("Invalid model response: finish_reason stop conflicts with tool_calls.");
  return { ...data, dispatch };
}

async function contextGoalVerification(goal, currentSnapshot) {
  const record = sourceRecords.get(goal.source.ref);
  return Boolean(record && record.role === "user" && record.text === goal.text && record.revision === goal.source.revision
    && record.groupId === goal.turnRef && goal.source.type === "demo-turn" && goal.policyRevision === currentSnapshot.policyRevision);
}

async function main() {
  const promptByTopic = {
    auth: `For this conversation, the release codename is ${variant.codename}. How are API access tokens validated? Check the project reference.`,
    owners: "Who owns authentication? Check the project reference.",
    deploy: "How does the production deployment rollback work? Check the project reference.",
  };
  const prompts = [...variant.order.map((topic) => promptByTopic[topic]), "Summarize who owns authentication, the token validation rule, and the release codename I gave you earlier in this conversation. Do not guess missing information; check project references when useful."];
  const calls = [];
  const answers = [];
  const started = performance.now();
  let failure;
  for (const [turnIndex, prompt] of prompts.entries()) {
    const groupId = `turn-${++groupSequence}`;
    activeTurnGroupId = groupId;
    requiredCurrentIds.clear();
    protocolGroups.set(groupId, []);
    const userMessage = { role: "user", content: prompt };
    protocolGroups.get(groupId).push(userMessage);
    let finished = false;
    try {
      const inputRecord = await appendProtocolMessage(userMessage);
      activeGoal = Object.freeze({ text: prompt, source: { type: "demo-turn", ref: inputRecord.id, revision: inputRecord.revision }, scope, turnRef: groupId, policyRevision: snapshot.policyRevision });
      for (let attempt = 1; attempt <= maxCallsPerTurn; attempt += 1) {
        let built;
        try {
          built = await buildMessages();
        } catch (error) {
          calls.push({ turn: turnIndex + 1, call: attempt, stage: "context-build", status: "failed", error: error.message });
          throw error;
        }
        const callStart = performance.now();
        let response;
        try {
          response = await respond(built);
        } catch (error) {
          calls.push({ turn: turnIndex + 1, call: attempt, ...built.context, durationMs: Math.round(performance.now() - callStart), status: "failed", error: error.message, usage: error.usage ?? null, dispatch: error.dispatch ?? null });
          throw error;
        }
        const assistantMessage = response.choices[0].message;
        calls.push({ turn: turnIndex + 1, call: attempt, ...built.context, durationMs: Math.round(performance.now() - callStart), usage: response.usage ?? null, dispatch: response.dispatch });
        protocolGroups.get(groupId).push(assistantMessage);
        await appendProtocolMessage(assistantMessage);
        const toolCalls = assistantMessage.tool_calls ?? [];
        if (!toolCalls.length) {
          if (!assistantMessage.content) throw new Error("Model returned no final text or tool calls.");
          answers.push({ turn: turnIndex + 1, answer: assistantMessage.content });
          finished = true;
          break;
        }
        for (const toolCall of toolCalls) {
          const toolMessage = { role: "tool", tool_call_id: toolCall.id, name: toolCall.function?.name, content: executeTool(toolCall) };
          protocolGroups.get(groupId).push(toolMessage);
          await appendProtocolMessage(toolMessage);
        }
      }
      if (!finished) throw new Error(`Turn ${turnIndex + 1} exceeded ${maxCallsPerTurn} model calls.`);
    } catch (error) {
      calls.push({ turn: turnIndex + 1, stage: "turn", status: "failed", error: error.message });
      failure = new Error(`Turn ${turnIndex + 1} failed: ${error.message}`, { cause: error });
      break;
    }
  }
  const totalUsage = calls.reduce((sum, call) => ({ input_tokens: sum.input_tokens + (call.usage?.prompt_tokens ?? 0), output_tokens: sum.output_tokens + (call.usage?.completion_tokens ?? 0) }), { input_tokens: 0, output_tokens: 0 });
  console.log(JSON.stringify({ variant: variantId, expectedCodename: variant.codename, expectedToolOrder: variant.order, answers, toolEvents, report: {
    status: failure ? "failed" : "completed", error: failure?.message,
    mode, model: modelId, calls, totalUsage,
    totalDurationMs: Math.round(performance.now() - started),
    note: "ContextBackbone build/planner selects complete history groups on every model call. The host owns system/tools, GLM protocol mapping and tool execution. sdkEstimatedInputTokens estimates the SDK's canonical messages with a synthetic counter; it differs from the actual provider payload and usage. Failed requests may incur unknown costs. This is an exploratory single-process example, not a security boundary.",
  } }, null, 2));
  if (failure) throw failure;
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
