import { randomUUID } from "node:crypto";

export class MemoryPortError extends Error {
  constructor(code) {
    super(code);
    this.name = "MemoryPortError";
    this.code = code;
  }
}

const text = (value) => typeof value === "string" && value.length > 0;

function jsonCopy(value, seen = new Set()) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (!value || typeof value !== "object" || seen.has(value)) throw new MemoryPortError("InvalidInput");
  const proto = Object.getPrototypeOf(value);
  if (!Array.isArray(value) && proto !== Object.prototype && proto !== null) throw new MemoryPortError("InvalidInput");
  seen.add(value);
  const result = Array.isArray(value) ? [] : Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    if (Array.isArray(value) && key === "length") continue;
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== "string" || !descriptor || !("value" in descriptor) || !descriptor.enumerable) throw new MemoryPortError("InvalidInput");
    Object.defineProperty(result, key, { value: jsonCopy(descriptor.value, seen), enumerable: true, writable: true, configurable: true });
  }
  if (Array.isArray(value)) {
    const keys = Object.keys(value);
    if (keys.length !== value.length || keys.some((key, index) => key !== String(index))) throw new MemoryPortError("InvalidInput");
  }
  seen.delete(value);
  return result;
}

function freeze(value) {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

function checkScope(scope, singleTenant) {
  const copy = jsonCopy(scope);
  if (!copy || Array.isArray(copy) || !text(copy.sessionId) || !text(copy.branchId) || (!singleTenant && !text(copy.tenantId)) || (copy.tenantId !== undefined && !text(copy.tenantId)) || (copy.taskId !== undefined && !text(copy.taskId)) || Object.keys(copy).some((key) => !["tenantId", "sessionId", "branchId", "taskId"].includes(key))) throw new MemoryPortError("InvalidScope");
  return freeze(copy);
}

function captureOptions(options = {}) {
  if (!options || typeof options !== "object" || Array.isArray(options) || ![Object.prototype, null].includes(Object.getPrototypeOf(options))) throw new MemoryPortError("InvalidInput");
  for (const key of Reflect.ownKeys(options)) {
    const descriptor = Object.getOwnPropertyDescriptor(options, key);
    if (typeof key !== "string" || !["signal", "deadlineAt"].includes(key) || !descriptor || !("value" in descriptor)) throw new MemoryPortError("InvalidInput");
  }
  const signal = Object.getOwnPropertyDescriptor(options, "signal")?.value;
  const deadlineAt = Object.getOwnPropertyDescriptor(options, "deadlineAt")?.value;
  const captured = Object.freeze({ signal, deadlineAt });
  checkOptions(captured);
  return captured;
}

function checkOptions(options) {
  if (options.signal?.aborted) throw new MemoryPortError("Cancelled");
  if (options.deadlineAt !== undefined) {
    if (typeof options.deadlineAt !== "string" || !Number.isFinite(Date.parse(options.deadlineAt))) throw new MemoryPortError("InvalidDeadline");
    if (Date.parse(options.deadlineAt) <= Date.now()) throw new MemoryPortError("DeadlineExceeded");
  }
}

async function authorize(verifyAccess, access, scope, operation, options) {
  checkOptions(options);
  const signal = options?.signal;
  const deadline = options?.deadlineAt === undefined ? undefined : Date.parse(options.deadlineAt);
  let timer;
  let abort;
  try {
    const stopped = new Promise((_, reject) => {
      abort = () => reject(new MemoryPortError("Cancelled"));
      signal?.addEventListener("abort", abort, { once: true });
      if (deadline !== undefined) {
        const arm = () => {
          const remaining = deadline - Date.now();
          if (remaining <= 0) return reject(new MemoryPortError("DeadlineExceeded"));
          timer = setTimeout(arm, Math.min(remaining, 2147483647));
        };
        arm();
      }
    });
    const verified = await Promise.race([Promise.resolve().then(() => {
      checkOptions(options);
      return verifyAccess(access, { scope, operation, signal });
    }), stopped]);
    checkOptions(options);
    if (verified !== true) throw new MemoryPortError("ScopeDenied");
  } catch (error) {
    if (error instanceof MemoryPortError) throw error;
    throw new MemoryPortError("AuthorizationUnavailable");
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

function validateEvent(event) {
  if (!event || Array.isArray(event) || !text(event.id) || !text(event.type) || !text(event.schemaRevision) || !text(event.occurredAt) || !Number.isFinite(Date.parse(event.occurredAt)) || !event.payload || typeof event.payload !== "object" || Array.isArray(event.payload) || Object.keys(event).some((key) => !["id", "type", "schemaRevision", "occurredAt", "payload"].includes(key))) throw new MemoryPortError("InvalidEvent");
}

/** Creates a host-owned, single-scope in-memory event store and a read-only facade. */
export function createMemoryEventStore({ scope, access, verifyAccess, tenancyMode = "multi-tenant" }) {
  if (tenancyMode !== "multi-tenant" && tenancyMode !== "single-tenant") throw new MemoryPortError("InvalidConfiguration");
  if (typeof verifyAccess !== "function") throw new MemoryPortError("InvalidConfiguration");
  const boundScope = checkScope(scope, tenancyMode === "single-tenant");
  const boundAccess = freeze(jsonCopy(access));
  if (!boundAccess || !boundAccess.scope || canonical(checkScope(boundAccess.scope, tenancyMode === "single-tenant")) !== canonical(boundScope)) throw new MemoryPortError("ScopeDenied");
  const scopeKey = canonical(boundScope);
  const genesisRevision = randomUUID();
  const events = [];
  const revisions = new Map([[genesisRevision, -1]]);
  const ids = new Set();
  const idempotency = new Map();
  let head = genesisRevision;

  function assertScope(inputScope) {
    if (canonical(checkScope(inputScope, tenancyMode === "single-tenant")) !== scopeKey) throw new MemoryPortError("ScopeDenied");
  }

  function read(input, options = {}) {
    options = captureOptions(options);
    const request = jsonCopy(input);
    if (!request || typeof request !== "object" || Array.isArray(request) || Object.keys(request).some((key) => !["scope", "after", "until"].includes(key))) throw new MemoryPortError("InvalidInput");
    assertScope(request.scope);
    const until = request.until ?? head;
    const after = request.after ?? genesisRevision;
    const capturedLength = events.length;
    return (async function* () {
      await authorize(verifyAccess, boundAccess, boundScope, "read", options);
      if (!text(after) || !text(until) || !revisions.has(after) || !revisions.has(until)) throw new MemoryPortError("UnknownRevision");
      const start = revisions.get(after);
      const end = revisions.get(until);
      if (start >= capturedLength || end >= capturedLength) throw new MemoryPortError("UnknownRevision");
      if (start > end) throw new MemoryPortError("InconsistentSnapshot");
      const captured = events.slice(start + 1, end + 1);
      for (const event of captured) {
        checkOptions(options);
        yield freeze(structuredClone(event));
      }
    })();
  }

  async function append(input, options = {}) {
    options = captureOptions(options);
    const request = jsonCopy(input);
    if (!request || typeof request !== "object" || Array.isArray(request) || Object.keys(request).some((key) => !["scope", "events", "expectedRevision", "idempotencyKey"].includes(key))) throw new MemoryPortError("InvalidInput");
    assertScope(request.scope);
    if (!Array.isArray(request.events) || request.events.length === 0 || !text(request.expectedRevision) || !text(request.idempotencyKey)) throw new MemoryPortError("InvalidInput");
    for (const event of request.events) validateEvent(event);
    const requestKey = canonical({ scope: request.scope, events: request.events, expectedRevision: request.expectedRevision });
    await authorize(verifyAccess, boundAccess, boundScope, "append", options);
    const prior = idempotency.get(request.idempotencyKey);
    if (prior) {
      if (prior.requestKey !== requestKey) throw new MemoryPortError("IdempotencyConflict");
      return Object.freeze({ revision: prior.revision });
    }
    if (request.expectedRevision !== head) throw new MemoryPortError("VersionConflict");
    const batchIds = new Set();
    for (const event of request.events) {
      if (ids.has(event.id) || batchIds.has(event.id)) throw new MemoryPortError("EventConflict");
      batchIds.add(event.id);
    }
    checkOptions(options);
    const prepared = request.events.map((event) => {
      const revision = randomUUID();
      return freeze({ ...event, scope: boundScope, revision, source: { type: "memory-event", ref: event.id, revision } });
    });
    for (const event of prepared) {
      events.push(event);
      ids.add(event.id);
      revisions.set(event.revision, events.length - 1);
    }
    head = prepared.at(-1).revision;
    idempotency.set(request.idempotencyKey, { requestKey, revision: head });
    return Object.freeze({ revision: head });
  }

  return Object.freeze({
    genesisRevision,
    capabilities: Object.freeze({ branches: "isolated-only", durability: "process", idempotencyRetention: "process-lifetime", historicalReads: true }),
    reader: Object.freeze({ read }),
    store: Object.freeze({ read, append }),
  });
}
