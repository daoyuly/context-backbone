import { randomUUID } from "node:crypto";
import { createEngine } from "../core/index.js";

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

function validScope(scope) {
  return scope && typeof scope === "object" && typeof scope.sessionId === "string" && scope.sessionId.length > 0 && typeof scope.branchId === "string" && scope.branchId.length > 0;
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
      if (!input || typeof input.goal !== "string" || !input.goal || (input.query !== undefined && typeof input.query !== "string") || (input.tools !== undefined && (!Array.isArray(input.tools) || input.tools.length))) throw new ContextError("UnsupportedBuildInput");
      const { goal, query, signal, deadlineAt } = input;
      const capturedItems = copy(materials);
      const capturedSnapshot = freeze({ eventRevision: revision, stateRevision, policyRevision });
      let binding;
      await withLimit(initialize, signal, deadlineAt, snapshotTimeoutMs);
      try { binding = await withLimit(() => resolveSnapshotBinding({ scope, snapshot: capturedSnapshot, access, signal }), signal, deadlineAt, snapshotTimeoutMs); } catch (error) { if (error instanceof ContextError) throw error; throw new ContextError("SnapshotResolutionFailed"); }
      const engine = createEngine({
        scope, snapshot: capturedSnapshot, items: capturedItems,
        requiredItemIds: [], safetyMarginTokens,
        verifyAccess, verifySnapshotBinding, verifyCountCapability,
        verifyModelTarget, authorizeItem,
        countRequest, clock, tenancyMode,
      });
      return engine.compile({ scope, snapshot: capturedSnapshot, goal, ...(query === undefined ? {} : { query }), model, systemInstructions: [], tools: [] }, { access, snapshotBinding: binding, signal, deadlineAt });
    },
  });
}
