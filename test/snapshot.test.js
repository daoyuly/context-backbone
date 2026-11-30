import { test } from "node:test";
import assert from "node:assert/strict";
import { loadSnapshot } from "../src/snapshot/index.js";

function fixture() {
  const scope = { sessionId: "s", branchId: "b" };
  const snapshot = { eventRevision: "r", stateRevision: "s", policyRevision: "p" };
  const event = { id: "1", type: "message", schemaRevision: "1", occurredAt: "2026-01-01T00:00:00Z", payload: { text: "hello" }, scope, revision: "r", source: { type: "event", ref: "1" } };
  return { scope, snapshot, access: { scope }, snapshotBinding: { scope, snapshot }, reader: { async *read(input) { assert.equal(input.until, "r"); yield event; } }, verifyAccess: () => true, verifySnapshotBinding: () => true, verifyEventSource: () => true, mapEvent: e => ({ id: e.id, kind: "message", content: e.payload.text, source: { type: "fake", ref: "fake" }, authority: "user", trust: "untrusted", lifecycle: { scope: "session" } }) };
}
test("loads immutable items with the actual source", async () => {
  const items = await loadSnapshot(fixture());
  assert.equal(items[0].source.ref, "1");
  assert.ok(Object.isFrozen(items) && Object.isFrozen(items[0].source));
});
test("accepts an asynchronous reader and a mapped item without a source", async () => {
  const f = fixture();
  const read = f.reader.read;
  f.reader = { read: async input => read(input) };
  const map = f.mapEvent;
  f.mapEvent = event => { const { source, ...item } = map(event); return item; };
  const items = await loadSnapshot(f);
  assert.equal(items[0].source.ref, "1");
});
test("rejects denied access before reading", async () => {
  const f = fixture(); f.verifyAccess = () => false; f.reader = { read() { assert.fail("read called"); } };
  await assert.rejects(loadSnapshot(f), { code: "AuthorizationDenied" });
});
test("rejects out-of-scope events and closes the iterator", async () => {
  const f = fixture(); let closed = false;
  f.reader = { async *read() { try { yield { id: "1", scope: { sessionId: "other", branchId: "b" } }; } finally { closed = true; } } };
  await assert.rejects(loadSnapshot(f), { code: "InvalidEvent" });
  await new Promise(resolve => setImmediate(resolve)); assert.equal(closed, true);
});
test("does not close an iterator that naturally finishes", async () => {
  const f = fixture(); let closeCalls = 0;
  f.reader = { read: () => ({ [Symbol.asyncIterator]: () => ({
    next: async () => ({ done: true }),
    return: () => { closeCalls++; },
  }) }) };
  assert.deepEqual(await loadSnapshot(f), []);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(closeCalls, 0);
});
test("closes an iterator when cancellation interrupts a pending read", async () => {
  const f = fixture(); const controller = new AbortController(); let closeCalls = 0; let nextStarted;
  const started = new Promise(resolve => { nextStarted = resolve; });
  f.signal = controller.signal;
  f.reader = { read: () => ({ [Symbol.asyncIterator]: () => ({
    next: () => { nextStarted(); return new Promise(() => {}); },
    return: () => { closeCalls++; },
  }) }) };
  const result = loadSnapshot(f);
  await started; controller.abort();
  await assert.rejects(result, { code: "Cancelled" });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(closeCalls, 1);
});
test("cancellation interrupts a non-cooperative dependency", async () => {
  const f = fixture(); const controller = new AbortController(); f.signal = controller.signal; f.verifyAccess = () => new Promise(() => {});
  const result = loadSnapshot(f); controller.abort(); await assert.rejects(result, { code: "Cancelled" });
});
test("does not start a queued dependency after cancellation", async () => {
  const f = fixture(); const controller = new AbortController(); let called = false;
  f.signal = controller.signal; f.verifyAccess = () => { called = true; return true; };
  const result = loadSnapshot(f); controller.abort();
  await assert.rejects(result, { code: "Cancelled" });
  await Promise.resolve(); assert.equal(called, false);
});
test("rejects missing or null required data with a structured error", async () => {
  await assert.rejects(loadSnapshot(), { code: "InvalidInput" });
  for (const field of ["scope", "snapshot", "access", "snapshotBinding"]) {
    for (const value of [undefined, null]) {
      const f = fixture(); f[field] = value;
      await assert.rejects(loadSnapshot(f), { code: "InvalidInput" });
    }
  }
});
test("rejects sparse arrays and getters without invoking them", async () => {
  let called = false; const f = fixture();
  f.access.grantRefs = new Array(1);
  await assert.rejects(loadSnapshot(f), { code: "InvalidInput" });
  const nested = fixture(); Object.defineProperty(nested.access, "grantRefs", { enumerable: true, get() { called = true; return []; } });
  await assert.rejects(loadSnapshot(nested), { code: "InvalidInput" });
  const options = fixture(); Object.defineProperty(options, "scope", { enumerable: true, get() { called = true; return {}; } });
  await assert.rejects(loadSnapshot(options), { code: "InvalidInput" });
  assert.equal(called, false);
});
test("iterator cleanup calls a method returned by a getter", async () => {
  let closed = false;
  const iterator = { next: async () => ({ value: null, done: false }) };
  Object.defineProperty(iterator, "return", { get() { return function () { closed = this === iterator; }; } });
  const f = fixture(); f.reader = { read: () => ({ [Symbol.asyncIterator]: () => iterator }) };
  await assert.rejects(loadSnapshot(f), { code: "InvalidEvent" });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(closed, true);
});
test("rejects invalid cancellation signals", async () => {
  for (const signal of [null, {}, { aborted: true }, "signal"]) {
    const f = fixture(); f.signal = signal;
    await assert.rejects(loadSnapshot(f), { code: "InvalidInput" });
  }
});
test("rejects reader accessors without invoking them", async () => {
  for (const inherited of [false, true]) {
    let called = false;
    const owner = Object.defineProperty({}, "read", { get() { called = true; throw new Error("getter"); } });
    const f = fixture(); f.reader = inherited ? Object.create(owner) : owner;
    await assert.rejects(loadSnapshot(f), { code: "InvalidInput" });
    assert.equal(called, false);
  }
});
test("captures the reader method before asynchronous authorization", async () => {
  const f = fixture(); const reader = f.reader;
  f.verifyAccess = () => { reader.read = () => { throw new Error("changed reader"); }; return true; };
  const items = await loadSnapshot(f);
  assert.equal(items[0].id, "1");
});
test("invalid event and mapped data use InvalidEvent", async () => {
  for (const value of [null, undefined, new Array(1)]) {
    const f = fixture(); f.reader = { async *read() { yield value; } };
    await assert.rejects(loadSnapshot(f), { code: "InvalidEvent" });
  }
  const f = fixture(); f.mapEvent = () => ({ id: "1", kind: "message", content: "hello", extra: new Array(1) });
  await assert.rejects(loadSnapshot(f), { code: "InvalidEvent" });
});
test("iterator cleanup accessor cannot replace the original error", async () => {
  let called = false;
  const iterator = { next: async () => ({ value: null, done: false }) };
  Object.defineProperty(iterator, "return", { get() { called = true; throw new Error("cleanup getter"); } });
  const f = fixture(); f.reader = { read: () => ({ [Symbol.asyncIterator]: () => iterator }) };
  await assert.rejects(loadSnapshot(f), { code: "InvalidEvent" });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(called, true);
});
