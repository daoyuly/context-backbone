import { test } from "node:test";
import assert from "node:assert/strict";
import { createMemoryStateStore } from "../src/state/index.js";

function fixture(verifyAccess = () => true) {
  const scope = { tenantId: "t", sessionId: "s", branchId: "b" };
  const initialState = { kind: "authoritative", schemaRevision: "1", data: { count: 0 } };
  const handle = createMemoryStateStore({ scope, access: { scope }, initialState, source: { type: "memory-state", ref: "task-state" }, verifyAccess });
  return { scope, initialState, ...handle };
}
test("reads exact history and freezes copied state", async () => {
  const f = fixture(); f.initialState.data.count = 99;
  const next = { kind: "eventDerived", schemaRevision: "2", data: { count: 1 }, appliedEventCursor: "event-r", reducerRevision: "reducer-r" };
  const { revision } = await f.store.save({ scope: f.scope, expectedRevision: f.initialRevision, state: next });
  next.data.count = 2;
  const previous = await f.reader.load(f.scope, f.initialRevision);
  const current = await f.reader.load(f.scope, revision);
  assert.equal(previous.state.data.count, 0);
  assert.equal(current.state.data.count, 1);
  assert.equal(current.state.appliedEventCursor, "event-r");
  assert.deepEqual(current.source, { type: "memory-state", ref: "task-state", revision });
  assert.equal(previous.source.revision, f.initialRevision);
  assert.ok(Object.isFrozen(current.source));
  assert.ok(Object.isFrozen(current.state.data));
  assert.equal("save" in f.reader, false);
  await assert.rejects(f.reader.load(f.scope, "missing"), { code: "UnknownRevision" });
});
test("captures a valid source when the store is created", async () => {
  const scope = { tenantId: "t", sessionId: "s", branchId: "b" };
  const source = { type: "memory-state", ref: "original" };
  const config = { scope, access: { scope }, initialState: { kind: "authoritative", schemaRevision: "1", data: {} }, source, verifyAccess: () => true };
  const handle = createMemoryStateStore(config);
  source.ref = "changed";
  assert.equal((await handle.reader.load(scope, handle.initialRevision)).source.ref, "original");
  assert.throws(() => createMemoryStateStore({ ...config, source: { type: "", ref: "x" } }), { code: "InvalidConfiguration" });
  assert.throws(() => createMemoryStateStore({ ...config, source: undefined }), { code: "InvalidInput" });
});
test("conditional writes admit one concurrent writer and do not deduplicate retries", async () => {
  const f = fixture();
  const input = { scope: f.scope, expectedRevision: f.initialRevision, state: f.initialState };
  const results = await Promise.allSettled([f.store.save(input), f.store.save(input)]);
  assert.equal(results.filter(result => result.status === "fulfilled").length, 1);
  assert.equal(results.find(result => result.status === "rejected").reason.code, "VersionConflict");
  await assert.rejects(f.store.save(input), { code: "VersionConflict" });
});
test("reauthorizes reads and saves and denies foreign scope", async () => {
  const operations = []; let allow = true;
  const f = fixture((_access, context) => { operations.push(context.operation); return allow; });
  await f.reader.load(f.scope, f.initialRevision);
  allow = false;
  await assert.rejects(f.reader.load(f.scope, f.initialRevision), { code: "ScopeDenied" });
  await assert.rejects(f.store.save({ scope: f.scope, expectedRevision: f.initialRevision, state: f.initialState }), { code: "ScopeDenied" });
  await assert.rejects(f.reader.load({ ...f.scope, sessionId: "other" }, f.initialRevision), { code: "ScopeDenied" });
  assert.deepEqual(operations, ["load", "load", "save"]);
});
test("cancelled or expired authorization cannot commit a late save", async () => {
  let resolveAuth; let pending = true;
  const f = fixture(() => pending ? new Promise(resolve => { resolveAuth = resolve; }) : true);
  const controller = new AbortController();
  const result = f.store.save({ scope: f.scope, expectedRevision: f.initialRevision, state: f.initialState }, { signal: controller.signal });
  await Promise.resolve(); controller.abort();
  await assert.rejects(result, { code: "Cancelled" });
  resolveAuth(true); await Promise.resolve();
  const retry = f.store.save({ scope: f.scope, expectedRevision: f.initialRevision, state: f.initialState }, { deadlineAt: new Date(Date.now() + 10).toISOString() });
  await assert.rejects(retry, { code: "DeadlineExceeded" });
  pending = false;
  await f.store.save({ scope: f.scope, expectedRevision: f.initialRevision, state: f.initialState });
});
test("rejects malformed state, JSON and cancellation options", async () => {
  const f = fixture();
  for (const state of [{ kind: "eventDerived", schemaRevision: "1", data: {} }, { kind: "authoritative", schemaRevision: "1", data: { list: new Array(1) } }]) {
    await assert.rejects(f.store.save({ scope: f.scope, expectedRevision: f.initialRevision, state }), error => ["InvalidState", "InvalidInput"].includes(error.code));
  }
  await assert.rejects(f.reader.load(f.scope, f.initialRevision, { signal: {} }), { code: "InvalidInput" });
  const options = {}; Object.defineProperty(options, "signal", { enumerable: true, get() { assert.fail("getter invoked"); } });
  await assert.rejects(f.reader.load(f.scope, f.initialRevision, options), { code: "InvalidInput" });
});
