export class SnapshotLoadError extends Error {
  constructor(code) { super(code); this.name = "SnapshotLoadError"; this.code = code; }
}

const fail = code => { throw new SnapshotLoadError(code); };
const text = value => typeof value === "string" && value.length > 0;
const sameScope = (a, b) => ["tenantId", "sessionId", "branchId", "taskId"].every(k => a?.[k] === b?.[k]);

function dataMethod(object, key) {
  for (let current = object; current !== null; current = Object.getPrototypeOf(current)) {
    const descriptor = Object.getOwnPropertyDescriptor(current, key);
    if (descriptor) return "value" in descriptor ? descriptor.value : undefined;
  }
}

function copy(value, seen = new Set()) {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "object" || seen.has(value)) fail("InvalidInput");
  if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) fail("InvalidInput");
  if (Array.isArray(value)) {
    const keys = Object.keys(value);
    if (keys.length !== value.length || keys.some((key, index) => key !== String(index))) fail("InvalidInput");
  }
  seen.add(value);
  const out = Array.isArray(value) ? [] : Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    if (Array.isArray(value) && key === "length") continue;
    const desc = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== "string" || !desc.enumerable || !("value" in desc)) fail("InvalidInput");
    Object.defineProperty(out, key, { value: copy(desc.value, seen), enumerable: true, writable: false, configurable: false });
  }
  seen.delete(value);
  return Object.freeze(out);
}

/** Load a complete fixed event snapshot through trusted host callbacks. */
export async function loadSnapshot(options) {
  if (!options || typeof options !== "object" || Array.isArray(options) || ![Object.prototype, null].includes(Object.getPrototypeOf(options))) fail("InvalidInput");
  const fields = Object.create(null);
  for (const key of Reflect.ownKeys(options)) {
    const descriptor = Object.getOwnPropertyDescriptor(options, key);
    if (typeof key !== "string" || !descriptor.enumerable || !("value" in descriptor)) fail("InvalidInput");
    fields[key] = descriptor.value;
  }
  const { reader, scope, snapshot, access, snapshotBinding, verifyAccess, verifySnapshotBinding, verifyEventSource, mapEvent, signal, deadlineAt } = fields;
  let read;
  try { if (reader && (typeof reader === "object" || typeof reader === "function")) read = dataMethod(reader, "read"); } catch { fail("InvalidInput"); }
  if (typeof read !== "function" || [verifyAccess, verifySnapshotBinding, verifyEventSource, mapEvent].some(fn => typeof fn !== "function")) fail("InvalidInput");
  if (signal !== undefined && !(signal instanceof AbortSignal)) fail("InvalidInput");
  const fixedScope = copy(scope), fixedSnapshot = copy(snapshot), fixedAccess = copy(access), fixedBinding = copy(snapshotBinding);
  if (![fixedScope, fixedSnapshot, fixedAccess, fixedBinding].every(value => value !== null && typeof value === "object" && !Array.isArray(value))) fail("InvalidInput");
  if (!text(fixedScope.sessionId) || !text(fixedScope.branchId) || !text(fixedSnapshot.eventRevision) || !text(fixedSnapshot.stateRevision) || !text(fixedSnapshot.policyRevision) || !sameScope(fixedScope, fixedAccess.scope) || !sameScope(fixedScope, fixedBinding.scope) || ["eventRevision", "stateRevision", "policyRevision"].some(k => fixedSnapshot[k] !== fixedBinding.snapshot?.[k])) fail("InvalidInput");
  if (deadlineAt !== undefined && typeof deadlineAt !== "string") fail("InvalidDeadline");
  const deadline = deadlineAt === undefined ? Infinity : Date.parse(deadlineAt);
  if (!Number.isFinite(deadline) && deadline !== Infinity) fail("InvalidDeadline");
  const controller = new AbortController();
  let timer, iterator, stop, exhausted = false;
  const interrupted = new Promise((_, reject) => { stop = code => { controller.abort(); reject(new SnapshotLoadError(code)); }; });
  interrupted.catch(() => {});
  const onAbort = () => stop("Cancelled");
  if (signal?.aborted) onAbort();
  else signal?.addEventListener("abort", onAbort, { once: true });
  if (deadline !== Infinity) {
    if (deadline <= Date.now()) stop("DeadlineExceeded");
    else {
      const schedule = () => {
        const remaining = deadline - Date.now();
        if (remaining <= 0) stop("DeadlineExceeded");
        else timer = setTimeout(schedule, Math.min(remaining, 2147483647));
      };
      schedule();
    }
  }
  const check = () => { if (signal?.aborted) fail("Cancelled"); if (Date.now() >= deadline) fail("DeadlineExceeded"); };
  const call = async fn => { check(); const result = await Promise.race([Promise.resolve().then(() => { check(); return fn(); }), interrupted]); check(); return result; };
  try {
    const context = Object.freeze({ scope: fixedScope, snapshot: fixedSnapshot, access: fixedAccess, signal: controller.signal, deadlineAt });
    if (await call(() => verifyAccess(fixedAccess, context)) !== true) fail("AuthorizationDenied");
    if (await call(() => verifySnapshotBinding(fixedBinding, context)) !== true) fail("SnapshotConflict");
    const iterable = await call(() => read.call(reader, Object.freeze({ scope: fixedScope, until: fixedSnapshot.eventRevision }), Object.freeze({ signal: controller.signal, deadlineAt })));
    iterator = iterable?.[Symbol.asyncIterator]?.();
    if (!iterator || typeof iterator.next !== "function") fail("InvalidEventStream");
    const items = [];
    while (true) {
      const step = await call(() => iterator.next());
      if (!step || typeof step !== "object") fail("InvalidEventStream");
      if (step.done) { exhausted = true; break; }
      let event;
      try { event = copy(step.value); } catch (error) { if (error instanceof SnapshotLoadError && error.code === "InvalidInput") fail("InvalidEvent"); throw error; }
      if (!event || typeof event !== "object" || Array.isArray(event)) fail("InvalidEvent");
      if (!sameScope(event.scope, fixedScope) || !text(event.id) || !text(event.type) || !text(event.schemaRevision) || !text(event.revision) || !event.source || !text(event.source.type) || !text(event.source.ref)) fail("InvalidEvent");
      if (await call(() => verifyEventSource(event, context)) !== true) fail("InvalidEventSource");
      const mapped = await call(() => mapEvent(event, context));
      if (!mapped || typeof mapped !== "object" || Array.isArray(mapped)) fail("InvalidEvent");
      let safeMapped;
      try { safeMapped = copy(mapped); } catch (error) { if (error instanceof SnapshotLoadError && error.code === "InvalidInput") fail("InvalidEvent"); throw error; }
      const item = copy({ ...safeMapped, source: event.source });
      if (!text(item.id) || !text(item.kind) || !(typeof item.content === "string" || typeof item.content?.text === "string")) fail("InvalidEvent");
      items.push(item);
    }
    check();
    return Object.freeze(items);
  } catch (error) {
    if (error instanceof SnapshotLoadError) throw error;
    throw new SnapshotLoadError("DependencyFailed");
  } finally {
    if (timer) clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
    controller.abort();
    if (iterator && !exhausted) Promise.resolve().then(() => {
      const close = iterator.return;
      if (typeof close === "function") return close.call(iterator);
    }).catch(() => {});
  }
}
