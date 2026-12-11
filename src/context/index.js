import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { createEngine } from "../core/index.js";
import { withSealedCompileMetadata } from "../internal/sealed-result.js";
import { createContextPlanBinding, validateContextPlan } from "../planner/index.js";

function copy(value) {
  return structuredClone(value);
}

function freeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

function cloneJson(value, seen = new Set()) {
  if (value === null || typeof value === "string" || typeof value === "boolean" || (typeof value === "number" && Number.isFinite(value))) return value;
  if (!value || typeof value !== "object" || seen.has(value)) throw new TypeError("configuration must contain plain JSON data");
  const proto = Object.getPrototypeOf(value);
  if (!Array.isArray(value) && proto !== Object.prototype && proto !== null) throw new TypeError("configuration must contain plain JSON data");
  seen.add(value);
  const result = Array.isArray(value) ? [] : {};
  for (const key of Reflect.ownKeys(value)) {
    if (Array.isArray(value) && key === "length") continue;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== "string" || !descriptor || !("value" in descriptor) || !descriptor.enumerable) throw new TypeError("configuration must contain plain JSON properties");
    Object.defineProperty(result, key, { value: cloneJson(descriptor.value, seen), enumerable: true, writable: true, configurable: true });
  }
  if (Array.isArray(value) && Object.keys(value).length !== value.length) throw new TypeError("configuration arrays must be dense");
  seen.delete(value);
  return result;
}

function jsonStringByteLength(value, limit) {
  let bytes = 2;
  for (const character of value) {
    const codePoint = character.codePointAt(0);
    if (character === '"' || character === "\\") bytes += 2;
    else if (codePoint <= 0x1f) bytes += [8, 9, 10, 12, 13].includes(codePoint) ? 2 : 6;
    else if (codePoint >= 0xd800 && codePoint <= 0xdfff) bytes += 6;
    else if (codePoint <= 0x7f) bytes += 1;
    else if (codePoint <= 0x7ff) bytes += 2;
    else if (codePoint <= 0xffff) bytes += 3;
    else bytes += 4;
    if (bytes > limit) return bytes;
  }
  return bytes;
}

function candidateCatalogByteLength(items, limit) {
  let bytes = 2; // JSON array brackets
  for (let index = 0; index < items.length; index += 1) {
    const item = items[index];
    const content = typeof item.content === "string" ? item.content : item.content.text;
    bytes += (index ? 1 : 0) + 6 + jsonStringByteLength(item.id, limit - bytes) + 8 + jsonStringByteLength(item.kind, limit - bytes) + (item.role ? 8 + jsonStringByteLength(item.role, limit - bytes) : 0) + 11 + jsonStringByteLength(content, limit - bytes) + 1;
    if (bytes > limit) return bytes;
  }
  return bytes;
}

function withLimit(action, signal, deadlineAt, timeoutMs, timeoutCode = "SnapshotResolutionTimeout") {
  if (signal?.aborted) return Promise.reject(new ContextError("Cancelled"));
  const deadline = deadlineAt === undefined ? Infinity : Date.parse(deadlineAt);
  if (Number.isNaN(deadline)) return Promise.reject(new ContextError("InvalidDeadline"));
  const delay = Math.min(timeoutMs, deadline - Date.now());
  if (delay <= 0) return Promise.reject(new ContextError("DeadlineExceeded"));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(reject, new ContextError(deadline <= Date.now() ? "DeadlineExceeded" : timeoutCode)), delay);
    const abort = () => finish(reject, new ContextError("Cancelled"));
    function finish(callback, value) { clearTimeout(timer); signal?.removeEventListener("abort", abort); callback(value); }
    signal?.addEventListener("abort", abort, { once: true });
    Promise.resolve().then(action).then((value) => finish(resolve, value), (error) => finish(reject, error));
  });
}

const PLANNER_UNAVAILABLE_CODES = new Set(["PlannerUnavailable", "PlannerTimeout", "ProviderUnavailable", "RateLimited", "OutputUnparseable"]);

function plannerFailureIsUnavailable(error) {
  return typeof error?.code === "string" && PLANNER_UNAVAILABLE_CODES.has(error.code);
}

function validScope(scope) {
  return scope && typeof scope === "object" && typeof scope.sessionId === "string" && scope.sessionId.length > 0 && typeof scope.branchId === "string" && scope.branchId.length > 0;
}

function validSourceTime(value) {
  if (typeof value !== "string") return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})[Tt](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?[Zz]$/.exec(value);
  if (!match || !Number.isFinite(Date.parse(value))) return false;
  const [, y, m, d, h, min, s] = match.map(Number);
  const days = [31, (y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0)) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return m >= 1 && m <= 12 && d >= 1 && d <= days[m - 1] && h <= 23 && min <= 59 && s <= 59;
}

export class ContextError extends Error {
  constructor(code) {
    super(code);
    this.name = "ContextError";
    this.code = code;
  }
}

/** In-memory, single-scope experimental facade. The host supplies all trusted capabilities. */
export function createContext(config) {
  if (!config || typeof config !== "object" || Array.isArray(config)) throw new TypeError("configuration object is required");
  const configPrototype = Object.getPrototypeOf(config);
  if (configPrototype !== Object.prototype && configPrototype !== null) throw new TypeError("configuration must be a plain object");
  for (const key of Reflect.ownKeys(config)) {
    const descriptor = Object.getOwnPropertyDescriptor(config, key);
    if (typeof key !== "string" || !descriptor || !("value" in descriptor)) throw new TypeError("configuration accessors are not supported");
  }
  if (!config.scope || !config.access || !config.model || !config.snapshot) throw new TypeError("scope, access, model and snapshot are required");
  for (const name of ["authorizeWrite", "verifyInitialSnapshot", "resolveSnapshotBinding", "verifyAccess", "verifySnapshotBinding", "verifyModelTarget", "verifyCountCapability", "authorizeItem", "countRequest"]) {
    if (typeof config[name] !== "function") throw new TypeError(`${name} is required`);
  }
  const scope = freeze(cloneJson(config.scope));
  const access = freeze(cloneJson(config.access));
  const model = freeze(cloneJson(config.model));
  const originalSnapshot = freeze(cloneJson(config.snapshot));
  if (!validScope(scope)) throw new TypeError("valid scope is required");
  for (const key of ["eventRevision", "stateRevision", "policyRevision"]) {
    if (typeof originalSnapshot[key] !== "string" || !originalSnapshot[key]) throw new TypeError(`${key} is required`);
  }
  const { authorizeWrite, verifyInitialSnapshot, resolveSnapshotBinding, verifyAccess, verifySnapshotBinding, verifyModelTarget, verifyCountCapability, authorizeItem, countRequest, clock, tenancyMode, safetyMarginTokens } = config;
  const goalMode = config.goalMode ?? "compat";
  const verifyGoal = config.verifyGoal;
  if (!["compat", "strict"].includes(goalMode)) throw new TypeError("goalMode must be compat or strict");
  if (goalMode === "strict" && typeof verifyGoal !== "function") throw new TypeError("strict goalMode requires verifyGoal");
  const planner = config.planner;
  const plannerMode = config.plannerMode ?? "propose";
  if (planner !== undefined && typeof planner !== "function") throw new TypeError("planner must be a function");
  if (!["propose", "required"].includes(plannerMode)) throw new TypeError("plannerMode must be propose or required");
  if (plannerMode === "required" && !planner) throw new TypeError("required plannerMode requires a planner");
  const programRevision = config.programRevision ?? "context-program/v1";
  const plannerProfileRevision = config.plannerProfileRevision ?? "host-planner/v1";
  const promptTemplateRevision = config.promptTemplateRevision ?? "host-prompt/v1";
  const plannerCandidateFields = config.plannerCandidateFields ?? ["id", "kind", "role"];
  const allowedPlannerCandidateFields = new Set(["id", "kind", "role", "content"]);
  if (!Array.isArray(plannerCandidateFields) || plannerCandidateFields.length === 0
    || plannerCandidateFields.some((field) => typeof field !== "string" || !allowedPlannerCandidateFields.has(field))
    || new Set(plannerCandidateFields).size !== plannerCandidateFields.length
    || !plannerCandidateFields.includes("id")) throw new TypeError("plannerCandidateFields must include unique supported fields and id");
  const plannerLimits = config.plannerLimits === undefined ? undefined : freeze(cloneJson(config.plannerLimits));
  const resolveRequiredItemIds = config.resolveRequiredItemIds;
  if (resolveRequiredItemIds !== undefined && typeof resolveRequiredItemIds !== "function") throw new TypeError("resolveRequiredItemIds must be a function");
  if (plannerLimits !== undefined && (!plannerLimits || typeof plannerLimits !== "object" || Array.isArray(plannerLimits)
    || Object.keys(plannerLimits).some((key) => !["maxCandidates", "maxCatalogBytes", "maxActions", "maxIdsPerAction", "maxSerializedBytes"].includes(key))
    || Object.values(plannerLimits).some((value) => !Number.isSafeInteger(value) || value <= 0))) throw new TypeError("plannerLimits must contain only positive supported integer limits");
  for (const [name, value] of Object.entries({ programRevision, plannerProfileRevision, promptTemplateRevision })) {
    if (typeof value !== "string" || !value) throw new TypeError(`${name} must be a non-empty string`);
  }
  const snapshotTimeoutMs = config.snapshotTimeoutMs ?? 30000;
  if (!Number.isSafeInteger(snapshotTimeoutMs) || snapshotTimeoutMs <= 0 || snapshotTimeoutMs > 2147483647) throw new TypeError("snapshotTimeoutMs must be an integer from 1 to 2147483647");
  let initialization;
  function initialize() {
    if (!initialization) initialization = withLimit(() => verifyInitialSnapshot({ scope, snapshot: originalSnapshot, access }), undefined, undefined, snapshotTimeoutMs).then((valid) => {
      if (valid !== true) throw new ContextError("InitialSnapshotUnverified");
    });
    return initialization;
  }
  let revision = originalSnapshot.eventRevision;
  const stateRevision = originalSnapshot.stateRevision;
  const policyRevision = originalSnapshot.policyRevision;
  let materials = [];
  let writeQueue = Promise.resolve();

  return Object.freeze({
    get revision() { return revision; },

    async add(message, options = {}) {
      const pendingMessage = cloneJson(message);
      const expectedRevision = options.expectedRevision;
      const operation = async () => {
        if (!pendingMessage || typeof pendingMessage !== "object" || !["user", "assistant"].includes(pendingMessage.role) || typeof pendingMessage.content !== "string" || !pendingMessage.content || Object.keys(pendingMessage).some((key) => key !== "role" && key !== "content")) throw new ContextError("UnsupportedMaterial");
        if (expectedRevision !== undefined && expectedRevision !== revision) throw new ContextError("VersionConflict");
        const proposed = freeze({ role: pendingMessage.role, content: pendingMessage.content });
        let approved;
        await initialize();
        try { approved = await withLimit(() => verifyAccess(access, { scope }), undefined, undefined, snapshotTimeoutMs, "AccessVerificationTimeout"); } catch (error) { if (error instanceof ContextError) throw error; throw new ContextError("AccessVerificationFailed"); }
        if (approved !== true) throw new ContextError("AccessDenied");
        try { approved = await withLimit(() => authorizeWrite(proposed, { scope, access, revision }), undefined, undefined, snapshotTimeoutMs, "WriteAuthorizationTimeout"); } catch (error) { if (error instanceof ContextError) throw error; throw new ContextError("WriteAuthorizationFailed"); }
        if (approved !== true) throw new ContextError("WriteDenied");
        const id = randomUUID();
        const nextRevision = randomUUID();
        materials = [...materials, freeze({ id, kind: "message", role: proposed.role, content: proposed.content, authority: "data", trust: "untrusted", lifecycle: { scope: "session" }, source: { type: "context-memory", ref: id, revision: nextRevision } })];
        revision = nextRevision;
        return Object.freeze({ id, revision });
      };
      const result = writeQueue.then(operation);
      writeQueue = result.catch(() => {});
      return result;
    },

    async build(input) {
      if (!input || (typeof input.goal !== "string" && (!input.goal || typeof input.goal !== "object")) || (input.query !== undefined && typeof input.query !== "string") || (input.tools !== undefined && (!Array.isArray(input.tools) || input.tools.length))) throw new ContextError("UnsupportedBuildInput");
      let { goal, query, signal, deadlineAt } = input;
      const capturedItems = copy(materials);
      const capturedSnapshot = freeze({ eventRevision: revision, stateRevision, policyRevision });
      let preverifiedGoal;
      if (typeof goal === "string") {
        if (!goal || goalMode === "strict") throw new ContextError("TrustedGoalEnvelopeRequired");
      } else {
        goal = freeze(cloneJson(goal));
        if (typeof goal.text !== "string" || !goal.text || !goal.source || typeof goal.source !== "object" || typeof goal.source.type !== "string" || !goal.source.type || typeof goal.source.ref !== "string" || !goal.source.ref || typeof goal.source.revision !== "string" || !goal.source.revision || !isDeepStrictEqual(goal.scope, scope)
          || Array.isArray(goal.source) || Object.keys(goal.source).some((key) => !["type", "ref", "revision", "observedAt"].includes(key))
          || (goal.source.observedAt !== undefined && !validSourceTime(goal.source.observedAt))
          || (goal.policyRevision !== undefined && goal.policyRevision !== capturedSnapshot.policyRevision)
          || (goal.turnRef !== undefined && (typeof goal.turnRef !== "string" || !goal.turnRef))
          || Object.keys(goal).some((key) => !["text", "source", "scope", "turnRef", "policyRevision"].includes(key))) throw new ContextError("InvalidGoalEnvelope");
        if (typeof verifyGoal !== "function" && goalMode === "strict") throw new ContextError("GoalVerifierUnavailable");
      }
      await withLimit(initialize, signal, deadlineAt, snapshotTimeoutMs);
      let snapshotBinding;
      try {
        const resolvedBinding = await withLimit(() => resolveSnapshotBinding({ scope, snapshot: capturedSnapshot, access, signal }), signal, deadlineAt, snapshotTimeoutMs);
        snapshotBinding = planner ? freeze(cloneJson(resolvedBinding)) : resolvedBinding;
      } catch (error) { if (error instanceof ContextError) throw error; throw new ContextError("SnapshotResolutionFailed"); }
      if (planner) {
        let accessApproved;
        try { accessApproved = await withLimit(() => verifyAccess(access, { scope, signal }), signal, deadlineAt, snapshotTimeoutMs, "AccessVerificationTimeout"); } catch (error) { if (error instanceof ContextError) throw error; throw new ContextError("AccessVerificationFailed"); }
        if (accessApproved !== true) throw new ContextError("AccessDenied");
        let modelApproved;
        try { modelApproved = await withLimit(() => verifyModelTarget(model, { scope, access, signal }), signal, deadlineAt, snapshotTimeoutMs, "ModelVerificationTimeout"); } catch (error) { if (error instanceof ContextError) throw error; throw new ContextError("ModelVerificationFailed"); }
        if (modelApproved !== true) throw new ContextError("ModelTargetUnverified");
        if (!snapshotBinding || !isDeepStrictEqual(snapshotBinding.scope, scope) || !isDeepStrictEqual(snapshotBinding.snapshot, capturedSnapshot)) throw new ContextError("SnapshotBindingUnverified");
        let snapshotApproved;
        try { snapshotApproved = await withLimit(() => verifySnapshotBinding(snapshotBinding, { scope, snapshot: capturedSnapshot, signal }), signal, deadlineAt, snapshotTimeoutMs, "SnapshotVerificationTimeout"); } catch (error) { if (error instanceof ContextError) throw error; throw new ContextError("SnapshotVerificationFailed"); }
        if (snapshotApproved !== true) throw new ContextError("SnapshotBindingUnverified");
        if (typeof goal !== "string" && typeof verifyGoal === "function") {
          try { preverifiedGoal = await withLimit(() => verifyGoal(goal, { scope, access, snapshot: capturedSnapshot, signal, deadlineAt }), signal, deadlineAt, snapshotTimeoutMs, "GoalVerificationTimeout"); } catch (error) { if (error instanceof ContextError) throw error; throw new ContextError("GoalVerificationFailed"); }
          if (!preverifiedGoal || preverifiedGoal.verified !== true || typeof preverifiedGoal.bindingRef !== "string" || !preverifiedGoal.bindingRef || typeof preverifiedGoal.resolverRevision !== "string" || !preverifiedGoal.resolverRevision) throw new ContextError("GoalSourceUnverified");
        }
      }
      let plannedItems = capturedItems;
      let plannerReport;
      let requiredItemIds = [];
      if (resolveRequiredItemIds) {
        try {
          const resolvedRequiredIds = await withLimit(() => resolveRequiredItemIds({ scope, snapshot: capturedSnapshot, access, candidateIds: capturedItems.map((item) => item.id), signal }), signal, deadlineAt, snapshotTimeoutMs, "RequiredItemsResolutionTimeout");
          if (!Array.isArray(resolvedRequiredIds) || resolvedRequiredIds.length > 256) throw new ContextError("InvalidRequiredItemIds");
          requiredItemIds = cloneJson(resolvedRequiredIds);
        } catch (error) {
          if (error instanceof ContextError) throw error;
          throw new ContextError("RequiredItemsResolutionFailed");
        }
        if (!Array.isArray(requiredItemIds) || requiredItemIds.length > 256 || requiredItemIds.some((id) => typeof id !== "string" || !id) || new Set(requiredItemIds).size !== requiredItemIds.length) throw new ContextError("InvalidRequiredItemIds");
        if (requiredItemIds.some((id) => !capturedItems.some((item) => item.id === id))) throw new ContextError("RequiredCandidateMissing");
      }
      if (planner) {
        const maxCandidates = Math.min(plannerLimits?.maxCandidates ?? 512, 512);
        const maxCatalogBytes = Math.min(plannerLimits?.maxCatalogBytes ?? 65536, 65536);
        if (!Number.isSafeInteger(maxCandidates) || maxCandidates <= 0 || !Number.isSafeInteger(maxCatalogBytes) || maxCatalogBytes <= 0 || capturedItems.length > maxCandidates) throw new ContextError("PlanLimitExceeded");
        if (candidateCatalogByteLength(capturedItems, maxCatalogBytes) > maxCatalogBytes) throw new ContextError("PlanLimitExceeded");
        const planningRunId = randomUUID();
        const planningCandidates = capturedItems.map((item) => freeze(copy(item)));
        const catalog = planningCandidates.map((item) => {
          const content = typeof item.content === "string" ? item.content : item.content.text;
          const candidate = {};
          for (const field of plannerCandidateFields) {
            if (field === "id") candidate.id = item.id;
            if (field === "kind") candidate.kind = item.kind;
            if (field === "role" && item.role) candidate.role = item.role;
            if (field === "content") candidate.content = content;
          }
          return candidate;
        });
        for (const item of planningCandidates) {
          let decision;
          try {
            decision = await withLimit(() => authorizeItem(item, { operation: "finalize", runId: planningRunId, scope, access, signal }), signal, deadlineAt, snapshotTimeoutMs, "CandidateAuthorizationTimeout");
          } catch (error) {
            if (error instanceof ContextError) throw error;
            throw new ContextError("CandidateAuthorizationFailed");
          }
          if (!decision || decision.allowed !== true || decision.sourceVerified !== true || decision.trust !== item.trust || decision.permittedAuthority !== item.authority) throw new ContextError("CandidateAuthorizationFailed");
        }
        const binding = createContextPlanBinding({
          buildInput: { scope, access: { principalRef: access.principalRef, authorizationRevision: access.authorizationRevision, grantRefs: access.grantRefs }, goal, ...(query === undefined ? {} : { query }), snapshot: capturedSnapshot },
          programRevision,
          capabilityCatalog: catalog,
          policyRevision,
          plannerProfileRevision,
          promptTemplateRevision,
        });
        let proposal;
        try {
          proposal = await withLimit(() => planner(freeze({ goal: typeof goal === "string" ? goal : goal.text, ...(query === undefined ? {} : { query }), candidates: freeze(copy(catalog)), binding }), { signal, deadlineAt }), signal, deadlineAt, snapshotTimeoutMs, "PlannerTimeout");
        } catch (error) {
          if (error instanceof ContextError && ["Cancelled", "DeadlineExceeded"].includes(error.code)) throw error;
          if (!plannerFailureIsUnavailable(error)) throw new ContextError(typeof error?.code === "string" ? error.code : "PlannerFailed");
          if (plannerMode === "required") throw new ContextError(error instanceof ContextError ? error.code : "PlannerUnavailable");
          plannerReport = Object.freeze({ status: "fallback", reasonCode: error instanceof ContextError ? error.code : "PlannerUnavailable", schemaVersion: binding.planSchemaVersion, binding });
        }
        if (!plannerReport) {
          let plan;
          try {
            plan = validateContextPlan(proposal, { binding, candidateIds: capturedItems.map((item) => item.id), requiredIds: requiredItemIds, limits: plannerLimits });
          } catch (error) {
            throw new ContextError(error?.reasonCode ?? "PlanRejected");
          }
          const byId = new Map(capturedItems.map((item) => [item.id, item]));
          plannedItems = plan.selectedIds.map((id) => byId.get(id));
          plannerReport = Object.freeze({ status: "planned", schemaVersion: plan.schemaVersion, planDigest: plan.digest, binding });
        }
      }
      const engine = createEngine({
        scope, snapshot: capturedSnapshot, items: plannedItems,
        requiredItemIds, safetyMarginTokens,
        verifyAccess, verifySnapshotBinding, verifyCountCapability,
        verifyModelTarget, authorizeItem,
        countRequest, clock, tenancyMode, goalMode,
        verifyGoal: typeof goal === "string" || typeof verifyGoal !== "function" ? undefined : planner ? async (candidate, context) => {
          if (!preverifiedGoal || !isDeepStrictEqual(candidate, goal) || !isDeepStrictEqual(context.scope, scope) || !isDeepStrictEqual(context.snapshot, capturedSnapshot)) return { verified: false };
          const current = await verifyGoal(candidate, context);
          if (!current || current.verified !== true || current.bindingRef !== preverifiedGoal.bindingRef || current.resolverRevision !== preverifiedGoal.resolverRevision) return { verified: false };
          return current;
        } : verifyGoal,
      });
      const outcome = await engine.compile({ scope, snapshot: capturedSnapshot, goal, ...(query === undefined ? {} : { query }), model, systemInstructions: [], tools: [] }, { access, snapshotBinding, signal, deadlineAt });
      if (plannerReport && outcome.ok) return Object.freeze({ ok: true, result: withSealedCompileMetadata(outcome.result, { planner: plannerReport }) });
      return outcome;
    },
  });
}
