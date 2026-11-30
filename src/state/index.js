import { randomUUID } from "node:crypto";

export class StatePortError extends Error {
  constructor(code) { super(code); this.name = "StatePortError"; this.code = code; }
}

const fail = code => { throw new StatePortError(code); };
const text = value => typeof value === "string" && value.length > 0;
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);

function copy(value, seen = new Set()) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (!value || typeof value !== "object" || seen.has(value)) fail("InvalidInput");
  if (!Array.isArray(value) && ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail("InvalidInput");
  if (Array.isArray(value)) {
    const keys = Object.keys(value);
    if (keys.length !== value.length || keys.some((key, index) => key !== String(index))) fail("InvalidInput");
  }
  seen.add(value);
  const result = Array.isArray(value) ? [] : Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    if (Array.isArray(value) && key === "length") continue;
    const desc = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== "string" || !desc?.enumerable || !("value" in desc)) fail("InvalidInput");
    Object.defineProperty(result, key, { value: copy(desc.value, seen), enumerable: true });
  }
  seen.delete(value);
  return Object.freeze(result);
}

function scopeCopy(value, singleTenant) {
  const scope = copy(value);
  if (!object(scope) || !text(scope.sessionId) || !text(scope.branchId) || (!singleTenant && !text(scope.tenantId)) || (scope.tenantId !== undefined && !text(scope.tenantId)) || (scope.taskId !== undefined && !text(scope.taskId)) || Object.keys(scope).some(key => !["tenantId", "sessionId", "branchId", "taskId"].includes(key))) fail("InvalidScope");
  return scope;
}
const sameScope = (a, b) => ["tenantId", "sessionId", "branchId", "taskId"].every(key => a[key] === b[key]);

function stateCopy(value) {
  const state = copy(value);
  if (!object(state) || !text(state.schemaRevision) || !object(state.data)) fail("InvalidState");
  const keys = state.kind === "authoritative" ? ["kind", "schemaRevision", "data"] : state.kind === "eventDerived" ? ["kind", "schemaRevision", "data", "appliedEventCursor", "reducerRevision"] : [];
  if (!keys.length || Object.keys(state).some(key => !keys.includes(key)) || (state.kind === "eventDerived" && (!text(state.appliedEventCursor) || !text(state.reducerRevision)))) fail("InvalidState");
  return state;
}

function sourceCopy(value) {
  const source = copy(value);
  if (!object(source) || !text(source.type) || !text(source.ref) || Object.keys(source).some(key => !["type", "ref"].includes(key))) fail("InvalidConfiguration");
  return source;
}

function fields(input, allowed) {
  if (!object(input) || ![Object.prototype, null].includes(Object.getPrototypeOf(input))) fail("InvalidInput");
  const result = Object.create(null);
  for (const key of Reflect.ownKeys(input)) {
    const desc = Object.getOwnPropertyDescriptor(input, key);
    if (typeof key !== "string" || !allowed.includes(key) || !desc?.enumerable || !("value" in desc)) fail("InvalidInput");
    result[key] = desc.value;
  }
  return result;
}

function optionsCopy(input = {}) {
  const { signal, deadlineAt } = fields(input, ["signal", "deadlineAt"]);
  if (signal !== undefined && !(signal instanceof AbortSignal)) fail("InvalidInput");
  if (deadlineAt !== undefined && (typeof deadlineAt !== "string" || !Number.isFinite(Date.parse(deadlineAt)))) fail("InvalidDeadline");
  return { signal, deadlineAt, deadline: deadlineAt === undefined ? Infinity : Date.parse(deadlineAt) };
}
function check({ signal, deadline }) {
  if (signal?.aborted) fail("Cancelled");
  if (Date.now() >= deadline) fail("DeadlineExceeded");
}

async function authorize(verifyAccess, access, scope, operation, options) {
  check(options);
  let timer, onAbort;
  const interrupted = new Promise((_, reject) => {
    onAbort = () => reject(new StatePortError("Cancelled"));
    options.signal?.addEventListener("abort", onAbort, { once: true });
    if (options.deadline !== Infinity) {
      const arm = () => {
        const remaining = options.deadline - Date.now();
        if (remaining <= 0) reject(new StatePortError("DeadlineExceeded"));
        else timer = setTimeout(arm, Math.min(remaining, 2147483647));
      };
      arm();
    }
  });
  try {
    const allowed = await Promise.race([Promise.resolve().then(() => {
      check(options);
      return verifyAccess(access, Object.freeze({ scope, operation, signal: options.signal, deadlineAt: options.deadlineAt }));
    }), interrupted]);
    check(options);
    if (allowed !== true) fail("ScopeDenied");
  } catch (error) {
    if (error instanceof StatePortError) throw error;
    fail("AuthorizationUnavailable");
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    options.signal?.removeEventListener("abort", onAbort);
  }
}

/** Creates a single-scope, instance-lifetime state store with a read-only facade. */
export function createMemoryStateStore(config) {
  const { scope, access, initialState, source, verifyAccess, tenancyMode = "multi-tenant" } = fields(config, ["scope", "access", "initialState", "source", "verifyAccess", "tenancyMode"]);
  if (typeof verifyAccess !== "function" || !["multi-tenant", "single-tenant"].includes(tenancyMode)) fail("InvalidConfiguration");
  const singleTenant = tenancyMode === "single-tenant";
  const boundScope = scopeCopy(scope, singleTenant);
  const boundAccess = copy(access);
  const boundSource = sourceCopy(source);
  if (!object(boundAccess) || !boundAccess.scope || !sameScope(scopeCopy(boundAccess.scope, singleTenant), boundScope)) fail("ScopeDenied");
  const initial = stateCopy(initialState);
  const initialRevision = randomUUID();
  const history = new Map([[initialRevision, initial]]);
  let head = initialRevision;
  function assertScope(scopeValue) {
    if (!sameScope(scopeCopy(scopeValue, singleTenant), boundScope)) fail("ScopeDenied");
  }
  async function load(scopeValue, revision, options) {
    const call = optionsCopy(options);
    assertScope(scopeValue);
    if (!text(revision)) fail("InvalidInput");
    await authorize(verifyAccess, boundAccess, boundScope, "load", call);
    if (!history.has(revision)) fail("UnknownRevision");
    check(call);
    return Object.freeze({ scope: boundScope, revision, source: Object.freeze({ ...boundSource, revision }), state: history.get(revision) });
  }
  async function save(input, options) {
    const call = optionsCopy(options);
    const request = fields(input, ["scope", "state", "expectedRevision"]);
    assertScope(request.scope);
    if (!text(request.expectedRevision)) fail("InvalidInput");
    const state = stateCopy(request.state);
    await authorize(verifyAccess, boundAccess, boundScope, "save", call);
    if (request.expectedRevision !== head) fail("VersionConflict");
    check(call);
    const revision = randomUUID();
    history.set(revision, state);
    head = revision;
    return Object.freeze({ revision });
  }
  return Object.freeze({ initialRevision, capabilities: Object.freeze({ durability: "instance", historicalReads: true, idempotentSave: false, crossPortAtomicity: false }), reader: Object.freeze({ load }), store: Object.freeze({ load, save }) });
}
