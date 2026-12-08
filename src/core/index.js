import { createHash, randomUUID } from "node:crypto";
import { markSealedCompileResult } from "../internal/sealed-result.js";

export const COMPILE_ERROR_CODES = Object.freeze([
  "InvalidRequest",
  "ConfigurationError",
  "SnapshotUnavailable",
  "SnapshotConflict",
  "AuthorizationDenied",
  "LifecycleViolation",
  "RequiredItemViolation",
  "BudgetExceeded",
  "ProtocolViolation",
  "HookFailed",
  "StageFailed",
  "DependencyFailed",
  "Cancelled",
  "DeadlineExceeded",
]);

export class CompileFailure extends Error {
  constructor(code, reasonCode, stage = "validate", retryable = false) {
    super(reasonCode);
    this.name = "CompileFailure";
    this.code = code;
    this.reasonCode = reasonCode;
    this.stage = stage;
    this.retryable = retryable;
  }
}

const hasOwn = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const isNonEmptyString = (value) => typeof value === "string" && value.length > 0;

function clone(value) {
  return structuredClone(value);
}

function assertJson(value, seen = new Set()) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number" && Number.isFinite(value)) return;
  if (typeof value !== "object" || seen.has(value)) throw new CompileFailure("InvalidRequest", "InvalidJsonValue");
  const prototype = Object.getPrototypeOf(value);
  if (!Array.isArray(value) && prototype !== Object.prototype && prototype !== null) throw new CompileFailure("InvalidRequest", "InvalidJsonObject");
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      if (!hasOwn(value, i)) throw new CompileFailure("InvalidRequest", "SparseJsonArray");
    }
    for (const key of Reflect.ownKeys(value)) {
      if (key !== "length" && (typeof key !== "string" || !/^(0|[1-9]\d*)$/.test(key) || Number(key) >= value.length)) {
        throw new CompileFailure("InvalidRequest", "InvalidJsonArrayProperty");
      }
    }
  }
  seen.add(value);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== "string") throw new CompileFailure("InvalidRequest", "InvalidJsonKey");
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !hasOwn(descriptor, "value")) throw new CompileFailure("InvalidRequest", "InvalidJsonProperty");
    assertJson(descriptor.value, seen);
  }
  seen.delete(value);
}

function deepFreeze(value, seen = new WeakSet()) {
  if (value === null || typeof value !== "object" || seen.has(value)) return value;
  seen.add(value);
  for (const key of Reflect.ownKeys(value)) deepFreeze(value[key], seen);
  return Object.freeze(value);
}

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function digest(value) {
  return createHash("sha256").update(canonical(value)).digest("hex");
}

function nowIso(clock) {
  const value = clock();
  if (!(value instanceof Date) || Number.isNaN(value.valueOf())) {
    throw new CompileFailure("ConfigurationError", "InvalidClock", "initialize");
  }
  return value.toISOString();
}

function sameScope(left, right) {
  return canonical(left) === canonical(right);
}

function ensureText(value, reasonCode) {
  if (typeof value !== "string" || value.length === 0) {
    throw new CompileFailure("InvalidRequest", reasonCode, "validate");
  }
  return value;
}

function isUtcRfc3339(value) {
  if (typeof value !== "string") return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?[Zz]$/.exec(value);
  if (!match) return false;
  const [, yearText, monthText, dayText, hourText, minuteText, secondText] = match;
  const year = Number(yearText), month = Number(monthText), day = Number(dayText);
  const hour = Number(hourText), minute = Number(minuteText), second = Number(secondText);
  if (month < 1 || month > 12 || hour > 23 || minute > 59 || second > 59) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day >= 1 && day <= days[month - 1] && Number.isFinite(Date.parse(value));
}

function checkAbort(signal, deadlineAt, clock) {
  if (signal?.aborted) throw new CompileFailure("Cancelled", "CallerCancelled", "compile");
  if (deadlineAt && new Date(deadlineAt).getTime() <= new Date(nowIso(clock)).getTime()) {
    throw new CompileFailure("DeadlineExceeded", "CompileDeadlineExceeded", "compile");
  }
}

async function callDependency(callback, { signal, deadlineAt, clock }, stage, reasonCode) {
  checkAbort(signal, deadlineAt, clock);
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      if (timer !== undefined) clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      fn(value);
    };
    const checkTerminal = () => {
      try {
        checkAbort(signal, deadlineAt, clock);
        return false;
      } catch (error) {
        finish(reject, error);
        return true;
      }
    };
    const onAbort = () => checkTerminal();
    const armDeadline = () => {
      if (!deadlineAt || settled || checkTerminal()) return;
      const remaining = new Date(deadlineAt).getTime() - new Date(nowIso(clock)).getTime();
      timer = setTimeout(() => {
        try { armDeadline(); } catch (error) { finish(reject, error); }
      }, Math.max(1, Math.min(remaining, 2147483647)));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    if (checkTerminal()) return;
    try {
      armDeadline();
    } catch (error) {
      finish(reject, error);
      return;
    }
    Promise.resolve().then(() => {
      if (settled || checkTerminal()) return;
      return callback();
    }).then(
      (value) => { if (!checkTerminal()) finish(resolve, value); },
      () => { if (!checkTerminal()) finish(reject, new CompileFailure("DependencyFailed", reasonCode, stage, true)); },
    );
  });
}

function validateRequest(request, options, tenancyMode) {
  if (!isObject(request) || !isObject(options)) {
    throw new CompileFailure("InvalidRequest", "RequestAndOptionsRequired");
  }
  if (!isObject(options.access) || !isObject(options.snapshotBinding)) {
    throw new CompileFailure("InvalidRequest", "TrustedAccessAndSnapshotBindingRequired");
  }
  if (!isObject(request.scope) || !isObject(request.snapshot)) {
    throw new CompileFailure("InvalidRequest", "ScopeAndSnapshotRequired");
  }
  for (const key of ["sessionId", "branchId"]) ensureText(request.scope[key], `MissingScope_${key}`);
  if (tenancyMode !== "single-tenant") ensureText(request.scope.tenantId, "TenantRequired");
  const goal = request.goal;
  if (typeof goal === "string") ensureText(goal, "GoalRequired");
  else if (!isObject(goal) || typeof goal.text !== "string" || !goal.text || !isObject(goal.source)
    || !isNonEmptyString(goal.source.type) || !isNonEmptyString(goal.source.ref) || !isNonEmptyString(goal.source.revision)
    || Object.keys(goal.source).some((key) => !["type", "ref", "revision", "observedAt"].includes(key))
    || (goal.source.observedAt !== undefined && !isUtcRfc3339(goal.source.observedAt))
    || !isObject(goal.scope) || !sameScope(goal.scope, request.scope)
    || Object.keys(goal).some((key) => !["text", "source", "scope", "turnRef", "policyRevision"].includes(key))) {
    throw new CompileFailure("InvalidRequest", "InvalidGoalEnvelope");
  } else {
    if (goal.turnRef !== undefined && !isNonEmptyString(goal.turnRef)) throw new CompileFailure("InvalidRequest", "InvalidGoalEnvelope");
    if (goal.policyRevision !== undefined && !isNonEmptyString(goal.policyRevision)) throw new CompileFailure("InvalidRequest", "InvalidGoalEnvelope");
    if (goal.policyRevision !== undefined && goal.policyRevision !== request.snapshot.policyRevision) throw new CompileFailure("SnapshotConflict", "GoalPolicyRevisionMismatch");
  }
  if (!isObject(request.model)) throw new CompileFailure("InvalidRequest", "ModelRequired");
  for (const key of ["provider", "api", "id", "modelRevision", "endpointRef", "endpointRevision", "capabilityRevision"]) {
    ensureText(request.model[key], `MissingModel_${key}`);
  }
  if (!Number.isSafeInteger(request.model.contextWindow) || request.model.contextWindow <= 0) {
    throw new CompileFailure("InvalidRequest", "InvalidContextWindow");
  }
  if (!Number.isSafeInteger(request.model.reservedOutputTokens) || request.model.reservedOutputTokens < 0) {
    throw new CompileFailure("InvalidRequest", "InvalidReservedOutputTokens");
  }
  if (request.model.reservedOutputTokens > request.model.contextWindow) {
    throw new CompileFailure("InvalidRequest", "ReservedOutputExceedsWindow");
  }
  if (!isObject(request.model.requestConfiguration)) {
    throw new CompileFailure("InvalidRequest", "ModelRequestConfigurationRequired");
  }
  if (request.query !== undefined && typeof request.query !== "string") {
    throw new CompileFailure("InvalidRequest", "QueryMustBeText");
  }
  if (!Array.isArray(request.tools) || !Array.isArray(request.systemInstructions)) {
    throw new CompileFailure("InvalidRequest", "ToolsAndSystemInstructionsRequired");
  }
  if (!isObject(options.access.scope) || !sameScope(options.access.scope, request.scope)) {
    throw new CompileFailure("AuthorizationDenied", "AccessScopeMismatch");
  }
  if (!sameScope(options.snapshotBinding.scope, request.scope) || !sameScope(options.snapshotBinding.snapshot, request.snapshot)) {
    throw new CompileFailure("SnapshotConflict", "SnapshotBindingMismatch");
  }
  if (!isNonEmptyString(options.access.principalRef) || !isNonEmptyString(options.access.authorizationRevision)) {
    throw new CompileFailure("AuthorizationDenied", "UnverifiedAccessContext");
  }
  if (!Array.isArray(options.access.grantRefs)) {
    throw new CompileFailure("AuthorizationDenied", "GrantReferencesRequired");
  }
  if (!isObject(options.snapshotBinding.consistency) || !isNonEmptyString(options.snapshotBinding.consistency.kind)) {
    throw new CompileFailure("SnapshotConflict", "SnapshotConsistencyRequired");
  }
  for (const key of ["eventRevision", "stateRevision", "policyRevision"]) {
    ensureText(request.snapshot[key], `MissingSnapshot_${key}`);
    ensureText(options.snapshotBinding.snapshot[key], `MissingBoundSnapshot_${key}`);
  }
  if (options.deadlineAt !== undefined && (typeof options.deadlineAt !== "string" || !options.deadlineAt || Number.isNaN(new Date(options.deadlineAt).getTime()))) {
    throw new CompileFailure("InvalidRequest", "InvalidDeadline");
  }
}

function normalizeItem(item, index) {
  if (!isObject(item)) throw new CompileFailure("InvalidRequest", "ContextItemObjectRequired", "collect");
  const id = item.id ?? `item-${index + 1}`;
  if (!isNonEmptyString(id) || !isNonEmptyString(item.kind)) {
    throw new CompileFailure("InvalidRequest", "ContextItemIdentityRequired", "collect");
  }
  if (!["instruction", "message", "state", "evidence", "summary"].includes(item.kind)) {
    throw new CompileFailure("InvalidRequest", "UnsupportedContextItemKind", "collect");
  }
  if (!isObject(item.source) || !isNonEmptyString(item.source.type) || !isNonEmptyString(item.source.ref)) {
    throw new CompileFailure("AuthorizationDenied", "SourceBindingRequired", "authorize");
  }
  if (!["system", "developer", "user", "data"].includes(item.authority)) {
    throw new CompileFailure("AuthorizationDenied", "InstructionAuthorityRequired", "authorize");
  }
  if (item.trust !== "trusted" && item.trust !== "untrusted") {
    throw new CompileFailure("AuthorizationDenied", "TrustClassificationRequired", "authorize");
  }
  if (!isObject(item.lifecycle) || !isNonEmptyString(item.lifecycle.scope)) {
    throw new CompileFailure("LifecycleViolation", "LifecycleRequired", "lifecycle");
  }
  if (item.lifecycle.expiresAt !== undefined && !isUtcRfc3339(item.lifecycle.expiresAt)) {
    throw new CompileFailure("LifecycleViolation", "InvalidItemExpiry", "lifecycle");
  }
  const role = item.role ?? (item.kind === "instruction" ? (item.authority === "system" ? "system" : "developer") : "user");
  if (!["system", "developer", "user", "assistant", "tool"].includes(role)) {
    throw new CompileFailure("ProtocolViolation", "UnsupportedMessageRole", "render");
  }
  if (item.kind === "instruction" && !["system", "developer"].includes(role)) {
    throw new CompileFailure("ProtocolViolation", "InstructionRoleMismatch", "render");
  }
  if (item.kind === "instruction" && item.authority !== role) {
    throw new CompileFailure("AuthorizationDenied", "InstructionAuthorityMismatch", "authorize");
  }
  if (item.kind === "message" && (role === "system" || role === "developer" || role === "tool")) {
    throw new CompileFailure("ProtocolViolation", "UnsupportedMessageRole", "render");
  }
  if (item.kind === "message" && !((role === "user" && ["user", "data"].includes(item.authority)) || (role === "assistant" && item.authority === "data"))) {
    throw new CompileFailure("AuthorizationDenied", "MessageAuthorityMismatch", "authorize");
  }
  if (item.kind !== "instruction" && item.kind !== "message") return { ...clone(item), id, role };
  const text = typeof item.content === "string" ? item.content : item.content?.text;
  ensureText(text, "TextContentRequired");
  if (role === "tool" && (!isNonEmptyString(item.callId) || !isNonEmptyString(item.toolName))) {
    throw new CompileFailure("ProtocolViolation", "ToolMessageIdentityRequired", "render");
  }
  return { ...clone(item), id, role, content: text };
}

function toMessage(item) {
  const identity = { id: item.id, itemIds: [item.id] };
  if (item.role === "tool") {
    return { ...identity, role: "tool", callId: item.callId ?? item.id, toolName: item.toolName ?? "unknown", content: [{ type: "text", text: item.content }], isError: Boolean(item.isError) };
  }
  return { ...identity, role: item.role, content: [{ type: "text", text: item.content }] };
}

function validateTools(tools) {
  const ids = new Set();
  for (const tool of tools) {
    if (!isObject(tool) || !isNonEmptyString(tool.name) || !isNonEmptyString(tool.description) || !isNonEmptyString(tool.schemaRevision) || !isObject(tool.inputSchema)) {
      throw new CompileFailure("ProtocolViolation", "InvalidToolDefinition", "validate");
    }
    if (!isNonEmptyString(tool.inputSchema.type) || !["object", "array", "string", "number", "integer", "boolean", "null"].includes(tool.inputSchema.type)) {
      throw new CompileFailure("ProtocolViolation", "UnsupportedToolSchema", "validate");
    }
    if (ids.has(tool.name)) throw new CompileFailure("ProtocolViolation", "DuplicateToolDefinition", "validate");
    ids.add(tool.name);
  }
}

function defaultCounter({ messages, tools }) {
  const chars = JSON.stringify({ messages, tools }).length;
  return { tokens: Math.ceil(chars / 4), accuracy: "estimated", counterRevision: "fixed-char-4-v1", allocation: "estimated" };
}

function makeDiagnostic(code, severity, stage, reasonCode, relatedIds = []) {
  return { code, severity, stage, relatedIds, reasonCode };
}

function toError(failure, runId) {
  return {
    code: failure.code,
    runId,
    stage: failure.stage,
    reasonCode: failure.reasonCode,
    retryable: Boolean(failure.retryable),
    diagnostics: Object.freeze([]),
  };
}

export function createMemoryContext(items = []) {
  const state = items.map((item, index) => normalizeItem(item, index));
  return {
    add(item) {
      state.push(normalizeItem(item, state.length));
      return state.at(-1).id;
    },
    list() {
      return deepFreeze(clone(state));
    },
    snapshot() {
      return state.map(clone);
    },
  };
}

export function createEngine(config = {}) {
  const clock = config.clock ?? (() => new Date());
  const context = config.context ?? createMemoryContext(config.items ?? []);
  const fixedItems = deepFreeze(context.snapshot());
  const authorizeItem = config.authorizeItem;
  const countRequest = config.countRequest ?? defaultCounter;
  if (!config.countRequest && config.allowExperimentalEstimate !== true) throw new TypeError("default counter requires allowExperimentalEstimate: true");
  const tenancyMode = config.tenancyMode ?? "multi-tenant";
  const boundScope = config.scope && deepFreeze(clone(config.scope));
  const boundSnapshot = config.snapshot && deepFreeze(clone(config.snapshot));
  const verifySnapshotBinding = config.verifySnapshotBinding;
  const verifyAccess = config.verifyAccess;
  const verifyModelTarget = config.verifyModelTarget;
  const verifyCountCapability = config.verifyCountCapability;
  const goalMode = config.goalMode ?? "compat";
  const verifyGoal = config.verifyGoal;
  const safetyMarginTokens = config.safetyMarginTokens;
  const requiredItemIds = config.requiredItemIds;
  const configurationRevision = config.configurationRevision ?? "core-prototype-v1";
  const pipelineRevision = config.pipelineRevision ?? "compile-memory-v1";

  if (typeof authorizeItem !== "function") {
    throw new TypeError("createEngine requires a trusted authorizeItem function");
  }
  if (typeof countRequest !== "function") throw new TypeError("countRequest must be a function");
  if (!isObject(boundScope) || !isObject(boundSnapshot)) throw new TypeError("createEngine requires a bound scope and snapshot");
  if (typeof verifySnapshotBinding !== "function") throw new TypeError("createEngine requires verifySnapshotBinding");
  if (typeof verifyAccess !== "function") throw new TypeError("createEngine requires verifyAccess");
  if (typeof verifyModelTarget !== "function") throw new TypeError("createEngine requires verifyModelTarget");
  if (typeof verifyCountCapability !== "function") throw new TypeError("createEngine requires verifyCountCapability");
  if (!["compat", "strict"].includes(goalMode)) throw new TypeError("goalMode must be compat or strict");
  if (goalMode === "strict" && typeof verifyGoal !== "function") throw new TypeError("strict goalMode requires verifyGoal");
  if (!Array.isArray(requiredItemIds) || requiredItemIds.some((id) => !isNonEmptyString(id))) throw new TypeError("createEngine requires requiredItemIds");
  const requiredIds = new Set(requiredItemIds);
  if (!Number.isSafeInteger(safetyMarginTokens) || safetyMarginTokens <= 0) throw new TypeError("createEngine requires a positive safetyMarginTokens");

  return Object.freeze({
    context,
    async compile(request, options) {
      const runId = randomUUID();
      try {
        const signal = options?.signal;
        assertJson(request);
        assertJson(options?.access);
        assertJson(options?.snapshotBinding);
        request = deepFreeze(clone(request));
        options = { ...options, access: deepFreeze(clone(options?.access)), snapshotBinding: deepFreeze(clone(options?.snapshotBinding)), signal };
        validateRequest(request, options, tenancyMode);
        const goalEnvelope = typeof request.goal === "string" ? undefined : request.goal;
        if (goalMode === "strict" && !goalEnvelope) throw new CompileFailure("AuthorizationDenied", "TrustedGoalEnvelopeRequired", "authorize");
        let goalBinding;
        checkAbort(options.signal, options.deadlineAt, clock);
        if (!sameScope(request.scope, boundScope)) throw new CompileFailure("AuthorizationDenied", "EngineScopeMismatch", "initialize");
        if (!sameScope(request.snapshot, boundSnapshot)) throw new CompileFailure("SnapshotConflict", "EngineSnapshotMismatch", "initialize");
        const runOptions = { signal: options.signal, deadlineAt: options.deadlineAt, clock };
        const accessVerified = await callDependency(
          () => verifyAccess(options.access, { scope: request.scope, signal: options.signal }),
          runOptions, "initialize", "AccessVerifierFailed",
        );
        if (accessVerified !== true) throw new CompileFailure("AuthorizationDenied", "AccessUnverified", "initialize");
        const modelVerified = await callDependency(
          () => verifyModelTarget(request.model, { scope: request.scope, access: options.access, signal: options.signal }),
          runOptions, "initialize", "ModelVerifierFailed",
        );
        if (modelVerified !== true) throw new CompileFailure("ConfigurationError", "ModelTargetUnverified", "initialize");
        const bindingVerified = await callDependency(
          () => verifySnapshotBinding(clone(options.snapshotBinding), { scope: request.scope, snapshot: request.snapshot, signal: options.signal }),
          runOptions, "initialize", "SnapshotVerifierFailed",
        );
        if (bindingVerified !== true) throw new CompileFailure("SnapshotConflict", "SnapshotBindingUnverified", "initialize");
        if (goalEnvelope && typeof verifyGoal === "function") {
          const verified = await callDependency(
            () => verifyGoal(deepFreeze(clone(goalEnvelope)), { scope: request.scope, access: options.access, snapshot: request.snapshot, signal: options.signal, deadlineAt: options.deadlineAt }),
            runOptions, "authorize", "GoalVerificationFailed",
          );
          if (!verified || verified.verified !== true || !isNonEmptyString(verified.bindingRef) || !isNonEmptyString(verified.resolverRevision)) {
            throw new CompileFailure("AuthorizationDenied", "GoalSourceUnverified", "authorize");
          }
          goalBinding = { mode: "verified", source: clone(goalEnvelope.source), scope: clone(goalEnvelope.scope), ...(goalEnvelope.turnRef === undefined ? {} : { turnRef: goalEnvelope.turnRef }), ...(goalEnvelope.policyRevision === undefined ? {} : { policyRevision: goalEnvelope.policyRevision }),
            bindingRef: verified.bindingRef, resolverRevision: verified.resolverRevision, sourceDigest: digest(goalEnvelope) };
        }
        checkAbort(options.signal, options.deadlineAt, clock);
        const startedAt = nowIso(clock);
        validateTools(request.tools);
        if (request.tools.length) throw new CompileFailure("ConfigurationError", "ToolAuthorizationUnsupported", "authorize");
        const candidates = [...request.systemInstructions, ...fixedItems];
        assertJson(candidates);
        const normalized = candidates.map((item, index) => deepFreeze(normalizeItem(item, index)));
        const seen = new Set();
        const included = new Set();
        const messages = [];
        const provenance = [];
        for (const item of normalized) {
          checkAbort(options.signal, options.deadlineAt, clock);
          if (item.lifecycle.scope !== "session") throw new CompileFailure("LifecycleViolation", "UnsupportedLifecycleScope", "lifecycle");
          if (item.lifecycle.expiresAt && new Date(item.lifecycle.expiresAt).getTime() <= new Date(startedAt).getTime()) {
            throw new CompileFailure("LifecycleViolation", "ItemExpired", "lifecycle");
          }
          if (seen.has(item.id)) throw new CompileFailure("InvalidRequest", "DuplicateContextItem", "collect");
          seen.add(item.id);
          const decision = await callDependency(
            () => authorizeItem(item, { operation: "finalize", runId, scope: request.scope, access: options.access, signal: options.signal }),
            runOptions, "authorize", "AuthorizationDependencyFailed",
          );
          if (!decision || decision.allowed !== true) {
            throw new CompileFailure("AuthorizationDenied", "ItemAuthorizationDenied", "authorize");
          }
          if (decision.sourceVerified !== true || decision.trust !== item.trust) {
            throw new CompileFailure("AuthorizationDenied", "ItemSourceUnverified", "authorize");
          }
          if ((item.kind === "instruction" || item.kind === "message") && decision.permittedAuthority !== item.authority) {
            throw new CompileFailure("AuthorizationDenied", item.kind === "instruction" ? "InstructionAuthorityUnverified" : "MessageAuthorityUnverified", "authorize");
          }
          if (item.kind !== "instruction" && item.kind !== "message") {
            provenance.push({ id: `${runId}:${item.id}`, runId, itemId: item.id, source: item.source ?? { type: "memory", ref: item.id }, decision: "excluded", stage: "select", reasonCode: "UnsupportedItemKind", inputItemIds: [], parentRecordIds: [], outputMessageIds: [] });
            if (item.required) throw new CompileFailure("RequiredItemViolation", "RequiredItemNotRenderable", "render");
            continue;
          }
          const message = toMessage(item);
          messages.push(message);
          included.add(item.id);
          provenance.push({ id: `${runId}:${item.id}`, runId, itemId: item.id, source: item.source ?? { type: "memory", ref: item.id }, decision: "included", stage: "render", reasonCode: "Included", inputItemIds: [], parentRecordIds: [], outputMessageIds: [message.id] });
        }
        for (const id of requiredIds) {
          if (!included.has(id)) throw new CompileFailure("RequiredItemViolation", "RequiredItemMissing", "validate");
        }
        if (seen.has(`${runId}:goal`)) {
          throw new CompileFailure("InvalidRequest", "ReservedMessageId", "render");
        }
        messages.push({ id: `${runId}:goal`, itemIds: [], role: "user", content: [{ type: "text", text: goalEnvelope?.text ?? request.goal }] });
        checkAbort(options.signal, options.deadlineAt, clock);
        if (countRequest === defaultCounter) throw new CompileFailure("DependencyFailed", "ExperimentalCounterUnsupported", "budget");
        const countedRequest = deepFreeze(clone({ model: request.model, messages, tools: request.tools }));
        let counted = await callDependency(
          () => countRequest(countedRequest, { signal: options.signal, deadlineAt: options.deadlineAt }),
          runOptions, "budget", "TokenCounterFailed",
        );
        try {
          assertJson(counted);
          counted = deepFreeze(clone(counted));
        } catch {
          throw new CompileFailure("DependencyFailed", "InvalidTokenCount", "budget");
        }
        if (!isObject(counted) || !Number.isSafeInteger(counted.tokens) || counted.tokens < 0 || !isNonEmptyString(counted.counterRevision)
          || !["exact", "estimated"].includes(counted.accuracy)
          || !["measured", "estimated"].includes(counted.allocation)
          || !isObject(counted.allocationValues)) {
          throw new CompileFailure("DependencyFailed", "InvalidTokenCount", "budget");
        }
        const allocationKeys = ["instructionTokens", "messageTokens", "toolTokens", "overheadTokens"];
        if (allocationKeys.some((key) => !Number.isSafeInteger(counted.allocationValues[key]) || counted.allocationValues[key] < 0)
          || Object.keys(counted.allocationValues).length !== allocationKeys.length
          || allocationKeys.reduce((sum, key) => sum + counted.allocationValues[key], 0) !== counted.tokens) {
          throw new CompileFailure("DependencyFailed", "InvalidTokenAllocation", "budget");
        }
        const capabilityVerified = await callDependency(
          () => verifyCountCapability({ request: countedRequest, count: counted }, { scope: request.scope, access: options.access, signal: options.signal, deadlineAt: options.deadlineAt }),
          runOptions, "budget", "CountCapabilityVerifierFailed",
        );
        if (capabilityVerified !== true) throw new CompileFailure("DependencyFailed", "CountCapabilityUnverified", "budget");
        const maxInputTokens = request.model.contextWindow - request.model.reservedOutputTokens - safetyMarginTokens;
        if (maxInputTokens < 0) throw new CompileFailure("ConfigurationError", "SafetyMarginExceedsWindow", "budget");
        if (counted.tokens > maxInputTokens) throw new CompileFailure("BudgetExceeded", "InputBudgetExceeded", "budget");
        const budget = {
          inputTokens: counted.tokens,
          ...counted.allocationValues,
          contextWindow: request.model.contextWindow,
          reservedOutputTokens: request.model.reservedOutputTokens,
          safetyMarginTokens,
          accuracy: counted.accuracy === "exact" ? "exact" : "estimated",
          allocation: counted.allocation,
          counterRevision: counted.counterRevision,
        };
        const manifestBase = {
          runId,
          startedAt,
          scope: clone(request.scope),
          snapshotBinding: clone(options.snapshotBinding),
          authorizationRevision: options.access.authorizationRevision,
          inputBinding: { canonicalizationRevision: "json-key-sort-v1", requestDigest: digest(request), accessDigest: digest(options.access) },
          goalBinding: goalBinding ?? { mode: "compat-unverified", goalDigest: digest(request.goal) },
          configurationRevision,
          pipelineRevision,
          plugins: [],
          externalInputs: [],
        };
        const outputDigest = digest({ messages, tools: request.tools, model: request.model });
        const result = {
          messages,
          tools: clone(request.tools),
          model: clone(request.model),
          provenance,
          budget,
          diagnostics: [makeDiagnostic("CompileCompleted", "info", "seal", "Compiled", messages.map((message) => message.id))],
          snapshot: clone(request.snapshot),
          reproducibility: "partial",
          manifest: { ...manifestBase, outputDigest },
        };
        const sealedResult = markSealedCompileResult(deepFreeze(clone(result)));
        return { ok: true, result: sealedResult };
      } catch (error) {
        const failure = error instanceof CompileFailure ? error : new CompileFailure("StageFailed", "UnexpectedCompileFailure", "compile");
        return { ok: false, error: deepFreeze(toError(failure, runId)) };
      }
    },
  });
}

export function createAllowListAuthorizer(allowedIds) {
  const allowed = new Set([...allowedIds].map((item, index) => digest(normalizeItem(item, index))));
  return async (item) => ({ allowed: allowed.has(digest(item)), sourceVerified: true, trust: item.trust, permittedAuthority: item.authority, reasonCode: "ItemNotInAllowList" });
}
