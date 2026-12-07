import { randomUUID } from "node:crypto";

const DEFAULT_LIMITS = Object.freeze({ maxProjections: 10000, maxCatalogBytes: 16777216, maxLimit: 100, maxQueryBytes: 4096, maxProjectionBytes: 65536, maxResultBytes: 262144 });
const DEFAULT_VERIFY_TIMEOUT_MS = 30000;
const DEFAULT_SEARCH_TIMEOUT_MS = 30000;
const ALLOWED_PROJECTION_KEYS = ["projectionId", "recordRef", "recordRevision", "projectionRevision", "scope", "scopePartition", "kind", "searchText", "topicHints", "lifecycle", "lastActiveAt"];
const ALLOWED_LIFECYCLE_KEYS = ["createdAt", "expiresAt", "deleted"];
const ALLOWED_SCOPE_KEYS = ["tenantId", "sessionId", "branchId", "taskId"];

export class SemanticProjectionError extends Error {
  constructor(code) { super(code); this.name = "SemanticProjectionError"; this.code = code; }
}

const fail = (code) => { throw new SemanticProjectionError(code); };
const text = (value) => typeof value === "string" && value.length > 0;
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const sameScope = (a, b) => ALLOWED_SCOPE_KEYS.every((key) => a?.[key] === b?.[key]);

function copy(value, seen = new Set()) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (!value || typeof value !== "object" || seen.has(value)) fail("InvalidInput");
  if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null && !Array.isArray(value)) fail("InvalidInput");
  if (Array.isArray(value)) {
    if (Object.keys(value).length !== value.length || Object.keys(value).some((key, index) => key !== String(index))) fail("InvalidInput");
  }
  seen.add(value);
  const result = Array.isArray(value) ? [] : Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    if (Array.isArray(value) && key === "length") continue;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== "string" || !descriptor?.enumerable || !("value" in descriptor)) fail("InvalidInput");
    Object.defineProperty(result, key, { value: copy(descriptor.value, seen), enumerable: true, writable: true, configurable: true });
  }
  seen.delete(value);
  return result;
}

function freeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

function fields(input, allowed) {
  if (!object(input) || ![Object.prototype, null].includes(Object.getPrototypeOf(input))) fail("InvalidInput");
  const output = Object.create(null);
  for (const key of Reflect.ownKeys(input)) {
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (typeof key !== "string" || !allowed.includes(key) || !descriptor?.enumerable || !("value" in descriptor)) fail("InvalidInput");
    output[key] = descriptor.value;
  }
  return output;
}

function checkScope(value, tenancyMode) {
  const scope = copy(value);
  if (!object(scope) || !text(scope.sessionId) || !text(scope.branchId) || (tenancyMode !== "single-tenant" && !text(scope.tenantId)) || (scope.tenantId !== undefined && !text(scope.tenantId)) || (scope.taskId !== undefined && !text(scope.taskId)) || Object.keys(scope).some((key) => !ALLOWED_SCOPE_KEYS.includes(key))) fail("InvalidScope");
  return freeze(scope);
}

function checkDate(value, code) {
  if (!text(value) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(value) || !Number.isFinite(Date.parse(value))) fail(code);
  const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/.exec(value);
  const [year, month, day, hour, minute, second] = parts.slice(1).map(Number);
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, 0);
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day || hour > 23 || minute > 59 || second > 59) fail(code);
  return value;
}

function checkOptions(input = {}) {
  const options = fields(input, ["signal", "deadlineAt"]);
  if (options.signal !== undefined && !(options.signal instanceof AbortSignal)) fail("InvalidInput");
  if (options.deadlineAt !== undefined) checkDate(options.deadlineAt, "InvalidDeadline");
  const deadline = options.deadlineAt === undefined ? Infinity : Date.parse(options.deadlineAt);
  return { signal: options.signal, deadlineAt: options.deadlineAt, deadline };
}

function checkCall(call) {
  if (call.signal?.aborted) fail("Cancelled");
  if (Date.now() >= call.deadline) fail(call.deadlineError ?? "DeadlineExceeded");
}

async function guarded(action, call, timeoutMs) {
  const authorizationDeadline = Date.now() + timeoutMs;
  const boundedCall = authorizationDeadline < call.deadline
    ? { ...call, deadline: authorizationDeadline, deadlineError: "AuthorizationTimeout" }
    : call;
  checkCall(boundedCall);
  const controller = new AbortController();
  let timer;
  let onAbort;
  const interrupted = new Promise((_, reject) => {
    onAbort = () => {
      controller.abort();
      reject(new SemanticProjectionError("Cancelled"));
    };
    call.signal?.addEventListener("abort", onAbort, { once: true });
    if (boundedCall.deadline !== Infinity) {
      const arm = () => {
        const remaining = boundedCall.deadline - Date.now();
        if (remaining <= 0) {
          controller.abort();
          reject(new SemanticProjectionError(boundedCall.deadlineError ?? "DeadlineExceeded"));
        }
        else timer = setTimeout(arm, Math.min(remaining, 2147483647));
      };
      arm();
    }
  });
  try {
    const attempt = {
      ...boundedCall,
      signal: controller.signal,
      deadlineAt: Number.isFinite(boundedCall.deadline) ? new Date(boundedCall.deadline).toISOString() : boundedCall.deadlineAt,
    };
    const result = await Promise.race([Promise.resolve().then(() => {
      checkCall(boundedCall);
      if (controller.signal.aborted) fail("Cancelled");
      return action(attempt);
    }), interrupted]);
    checkCall(boundedCall);
    return result;
  } catch (error) {
    if (error instanceof SemanticProjectionError) throw error;
    throw new SemanticProjectionError("AuthorizationUnavailable");
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    call.signal?.removeEventListener("abort", onAbort);
    if (!controller.signal.aborted) controller.abort();
  }
}

function tokens(value) {
  return [...value.toLowerCase().matchAll(/[\p{L}\p{N}]+/gu)].map(([token]) => token);
}

function validateProjection(input, limits, tenancyMode) {
  const projection = copy(input);
  if (!object(projection) || Object.keys(projection).some((key) => !ALLOWED_PROJECTION_KEYS.includes(key))) fail("InvalidProjection");
  if (!text(projection.projectionId) || !object(projection.recordRef) || Object.keys(projection.recordRef).some((key) => !["type", "ref", "revision", "observedAt"].includes(key)) || !text(projection.recordRef.type) || !text(projection.recordRef.ref)) fail("InvalidProjection");
  if (projection.recordRef.revision !== undefined && !text(projection.recordRef.revision)) fail("InvalidProjection");
  if (projection.recordRef.observedAt !== undefined) checkDate(projection.recordRef.observedAt, "InvalidProjection");
  if (!text(projection.recordRevision) || !text(projection.projectionRevision) || !text(projection.scopePartition) || !text(projection.kind) || !text(projection.searchText)) fail("InvalidProjection");
  if (projection.recordRef.revision !== undefined && projection.recordRef.revision !== projection.recordRevision) fail("InvalidProjection");
  if (!object(projection.scope)) fail("InvalidProjection");
  projection.scope = checkScope(projection.scope, tenancyMode);
  if (projection.topicHints !== undefined && (!Array.isArray(projection.topicHints) || projection.topicHints.length > 32 || projection.topicHints.some((hint) => !text(hint) || Buffer.byteLength(hint, "utf8") > 256))) fail("InvalidProjection");
  if (!object(projection.lifecycle) || Object.keys(projection.lifecycle).some((key) => !ALLOWED_LIFECYCLE_KEYS.includes(key)) || typeof projection.lifecycle.deleted !== "boolean") fail("InvalidProjection");
  checkDate(projection.lifecycle.createdAt, "InvalidProjection");
  if (projection.lifecycle.expiresAt !== undefined) checkDate(projection.lifecycle.expiresAt, "InvalidProjection");
  if (projection.lastActiveAt !== undefined) checkDate(projection.lastActiveAt, "InvalidProjection");
  if (Buffer.byteLength(JSON.stringify(projection), "utf8") > limits.maxProjectionBytes) fail("ProjectionTooLarge");
  return freeze(projection);
}

function snapshotCopy(value, readerId, indexRevision, readerInstanceId) {
  if (value === undefined) return Object.freeze({ readerId, indexRevision, readerInstanceId, consistency: "fixed" });
  const snapshot = copy(value);
  if (!object(snapshot) || Object.keys(snapshot).some((key) => !["readerId", "indexRevision", "readerInstanceId", "consistency"].includes(key)) || snapshot.readerId !== readerId || snapshot.indexRevision !== indexRevision || snapshot.readerInstanceId !== readerInstanceId || snapshot.consistency !== "fixed") fail("SnapshotConflict");
  return freeze(snapshot);
}

/** Deterministic, process-local lexical/recency reader. It stores derived projections only; it never hydrates authoritative content. */
export function createMemorySemanticCandidateReader(config) {
  const supplied = fields(config, ["scope", "access", "verifyAccess", "verifyProjection", "projections", "readerId", "indexRevision", "clock", "tenancyMode", "limits", "verifyTimeoutMs", "searchTimeoutMs"]);
  if (typeof supplied.verifyAccess !== "function" || typeof supplied.verifyProjection !== "function") fail("InvalidConfiguration");
  const tenancyMode = supplied.tenancyMode ?? "multi-tenant";
  if (!["multi-tenant", "single-tenant"].includes(tenancyMode)) fail("InvalidConfiguration");
  const scope = checkScope(supplied.scope, tenancyMode);
  const access = freeze(copy(supplied.access));
  if (!object(access) || !object(access.scope) || !sameScope(checkScope(access.scope, tenancyMode), scope)) fail("ScopeDenied");
  const readerId = supplied.readerId ?? `memory-semantic-reader-${randomUUID()}`;
  const readerInstanceId = randomUUID();
  const indexRevision = supplied.indexRevision ?? "memory-index-v1";
  if (!text(readerId) || !text(indexRevision)) fail("InvalidConfiguration");
  const verifyTimeoutMs = supplied.verifyTimeoutMs ?? DEFAULT_VERIFY_TIMEOUT_MS;
  if (!Number.isSafeInteger(verifyTimeoutMs) || verifyTimeoutMs <= 0 || verifyTimeoutMs > 2147483647) fail("InvalidConfiguration");
  const searchTimeoutMs = supplied.searchTimeoutMs ?? DEFAULT_SEARCH_TIMEOUT_MS;
  if (!Number.isSafeInteger(searchTimeoutMs) || searchTimeoutMs <= 0 || searchTimeoutMs > 2147483647) fail("InvalidConfiguration");
  const rawLimits = supplied.limits === undefined ? {} : fields(supplied.limits, Object.keys(DEFAULT_LIMITS));
  const limits = { ...DEFAULT_LIMITS };
  for (const key of Object.keys(rawLimits)) {
    if (!Number.isSafeInteger(rawLimits[key]) || rawLimits[key] <= 0) fail("InvalidConfiguration");
    limits[key] = Math.min(limits[key], rawLimits[key]);
  }
  Object.freeze(limits);
  const projections = supplied.projections;
  if (!Array.isArray(projections) || projections.length > limits.maxProjections) fail("InvalidConfiguration");
  const normalized = projections.map((projection) => validateProjection(projection, limits, tenancyMode));
  let catalogBytes = 2;
  for (const projection of normalized) {
    catalogBytes += Buffer.byteLength(JSON.stringify(projection), "utf8") + 1;
    if (catalogBytes > limits.maxCatalogBytes) fail("CatalogTooLarge");
  }
  if (new Set(normalized.map((projection) => projection.projectionId)).size !== normalized.length) fail("InvalidProjection");
  const clock = supplied.clock ?? (() => new Date());
  if (typeof clock !== "function") fail("InvalidConfiguration");
  const projectionList = Object.freeze(normalized);
  const search = async (input, options = {}) => {
    const request = fields(input, ["query", "scope", "limit", "filters", "snapshot"]);
    const configuredCall = checkOptions(options);
    const searchDeadline = Date.now() + searchTimeoutMs;
    const defaultDeadlineIsEarlier = searchDeadline < configuredCall.deadline;
    const call = {
      ...configuredCall,
      deadline: Math.min(searchDeadline, configuredCall.deadline),
      deadlineAt: Number.isFinite(Math.min(searchDeadline, configuredCall.deadline))
        ? new Date(Math.min(searchDeadline, configuredCall.deadline)).toISOString()
        : configuredCall.deadlineAt,
      deadlineError: defaultDeadlineIsEarlier ? "SearchTimeout" : "DeadlineExceeded",
    };
    checkCall(call);
    if (!text(request.query) || Buffer.byteLength(request.query, "utf8") > limits.maxQueryBytes) fail("InvalidQuery");
    if (!Number.isSafeInteger(request.limit) || request.limit <= 0 || request.limit > limits.maxLimit) fail("InvalidLimit");
    if (!object(request.scope) || !sameScope(checkScope(request.scope, tenancyMode), scope)) fail("ScopeDenied");
    const snapshot = snapshotCopy(request.snapshot, readerId, indexRevision, readerInstanceId);
    let filters = {};
    if (request.filters !== undefined) {
      filters = fields(request.filters, ["kind", "topicHint"]);
      if (filters.kind !== undefined && !text(filters.kind)) fail("InvalidFilter");
      if (filters.topicHint !== undefined && !text(filters.topicHint)) fail("InvalidFilter");
    }
    const queryTokens = new Set(tokens(request.query));
    if (!queryTokens.size) fail("InvalidQuery");
    await guarded((attempt) => supplied.verifyAccess(access, Object.freeze({ scope, operation: "read", signal: attempt.signal, deadlineAt: attempt.deadlineAt })), call, verifyTimeoutMs).then((allowed) => { if (allowed !== true) fail("ScopeDenied"); });
    const now = clock();
    if (!(now instanceof Date) || !Number.isFinite(now.getTime())) fail("InvalidConfiguration");
    const nowMs = now.getTime();
    const matches = [];
    for (const projection of projectionList) {
      checkCall(call);
      if (!sameScope(projection.scope, scope) || projection.lifecycle.deleted) continue;
      if (projection.lifecycle.expiresAt !== undefined && Date.parse(projection.lifecycle.expiresAt) <= nowMs) continue;
      if (filters.kind !== undefined && projection.kind !== filters.kind) continue;
      if (filters.topicHint !== undefined && !(projection.topicHints ?? []).includes(filters.topicHint)) continue;
      const allowed = await guarded((attempt) => supplied.verifyProjection(projection, Object.freeze({ scope, access, signal: attempt.signal, deadlineAt: attempt.deadlineAt })), call, verifyTimeoutMs);
      if (allowed !== true) fail("ProjectionDenied");
      const projectionTokens = new Set(tokens(projection.searchText));
      let hits = 0;
      for (const token of queryTokens) if (projectionTokens.has(token)) hits += 1;
      if (!hits) continue;
      const recency = Date.parse(projection.lastActiveAt ?? projection.lifecycle.createdAt);
      matches.push({ projection, score: hits / queryTokens.size, recency });
    }
    matches.sort((left, right) => right.score - left.score || right.recency - left.recency || left.projection.projectionId.localeCompare(right.projection.projectionId));
    const truncated = matches.length > request.limit;
    const candidates = matches.slice(0, request.limit).map(({ projection }) => projection);
    const result = { candidates, projectionSnapshot: snapshot, searchProfileRevision: "memory-lexical-recency-v1", observedAt: new Date(nowMs).toISOString(), completeness: truncated ? "truncated" : "complete" };
    if (Buffer.byteLength(JSON.stringify(result), "utf8") > limits.maxResultBytes) fail("ResultTooLarge");
    return freeze(copy(result));
  };
  return Object.freeze({ readerId, indexRevision, capabilities: Object.freeze({ durability: "process", consistency: "fixed", search: "lexical-recency", writer: false }), reader: Object.freeze({ search }), search });
}
