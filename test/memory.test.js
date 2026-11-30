import test from "node:test";
import assert from "node:assert/strict";
import { createMemoryEventStore } from "../src/memory/index.js";

const scope = { tenantId: "a", sessionId: "session", branchId: "main" };
const access = { principalRef: "user", authorizationRevision: "auth-1", scope, grantRefs: ["read-write"] };
const event = (id) => ({ id, type: "message", schemaRevision: "1", occurredAt: "2026-11-19T00:00:00Z", payload: { text: id } });
const create = (verifyAccess = async () => true) => createMemoryEventStore({ scope, access, verifyAccess });
async function collect(iterable) { const values = []; for await (const value of iterable) values.push(value); return values; }

test("appends an atomic batch and reads an exact interval", async () => {
  const handle = create();
  const first = await handle.store.append({ scope, events: [event("one"), event("two")], expectedRevision: handle.genesisRevision, idempotencyKey: "a" });
  const values = await collect(handle.reader.read({ scope, until: first.revision }));
  assert.deepEqual(values.map((item) => item.id), ["one", "two"]);
  assert.deepEqual((await collect(handle.reader.read({ scope, after: values[0].revision, until: first.revision }))).map((item) => item.id), ["two"]);
  assert.equal(Object.isFrozen(values[0].payload), true);
  assert.equal("append" in handle.reader, false);
});

test("read fixes head at read invocation", async () => {
  const handle = create();
  const first = await handle.store.append({ scope, events: [event("one")], expectedRevision: handle.genesisRevision, idempotencyKey: "a" });
  const pending = handle.reader.read({ scope });
  await handle.store.append({ scope, events: [event("two")], expectedRevision: first.revision, idempotencyKey: "b" });
  assert.deepEqual((await collect(pending)).map((item) => item.id), ["one"]);
});

test("idempotent retry returns original revision and rejects key reuse", async () => {
  const handle = create();
  const request = { scope, events: [event("one")], expectedRevision: handle.genesisRevision, idempotencyKey: "a" };
  const first = await handle.store.append(request);
  assert.deepEqual(await handle.store.append(request), first);
  await assert.rejects(handle.store.append({ ...request, events: [event("different")] }), { code: "IdempotencyConflict" });
  assert.equal((await collect(handle.reader.read({ scope }))).length, 1);
});

test("concurrent CAS writes admit one and failed batches are invisible", async () => {
  const handle = create();
  const writes = await Promise.allSettled(["one", "two"].map((id) => handle.store.append({ scope, events: [event(id)], expectedRevision: handle.genesisRevision, idempotencyKey: id })));
  assert.equal(writes.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(writes.find((result) => result.status === "rejected").reason.code, "VersionConflict");
  const current = (await collect(handle.reader.read({ scope })))[0];
  await assert.rejects(handle.store.append({ scope, events: [event("new"), event(current.id)], expectedRevision: current.revision, idempotencyKey: "batch" }), { code: "EventConflict" });
  assert.equal((await collect(handle.reader.read({ scope }))).length, 1);
});

test("rejects unknown, reversed and foreign scope cursors", async () => {
  const handle = create();
  const first = await handle.store.append({ scope, events: [event("one")], expectedRevision: handle.genesisRevision, idempotencyKey: "a" });
  await assert.rejects(collect(handle.reader.read({ scope, until: "unknown" })), { code: "UnknownRevision" });
  await assert.rejects(collect(handle.reader.read({ scope, after: first.revision, until: handle.genesisRevision })), { code: "InconsistentSnapshot" });
  assert.throws(() => handle.reader.read({ scope: { ...scope, tenantId: "b" } }), { code: "ScopeDenied" });
  assert.deepEqual(await collect(handle.reader.read({ scope, after: first.revision, until: first.revision })), []);
});

test("reauthorizes retries and reads; cancellation does not commit", async () => {
  let permitted = true;
  const handle = create(async () => permitted);
  const request = { scope, events: [event("one")], expectedRevision: handle.genesisRevision, idempotencyKey: "a" };
  await handle.store.append(request);
  permitted = false;
  await assert.rejects(handle.store.append(request), { code: "ScopeDenied" });
  await assert.rejects(collect(handle.reader.read({ scope })), { code: "ScopeDenied" });
  await assert.rejects(collect(handle.reader.read({ scope, until: "missing" })), { code: "ScopeDenied" });
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(handle.store.append({ ...request, idempotencyKey: "b" }, { signal: controller.signal }), { code: "Cancelled" });
});

test("rejects malformed payload and caller-supplied revision", async () => {
  const handle = create();
  await assert.rejects(handle.store.append({ scope, events: [{ ...event("one"), revision: "injected" }], expectedRevision: handle.genesisRevision, idempotencyKey: "a" }), { code: "InvalidEvent" });
  await assert.rejects(handle.store.append({ scope, events: [{ ...event("one"), payload: { value: NaN } }], expectedRevision: handle.genesisRevision, idempotencyKey: "a" }), { code: "InvalidInput" });
});

test("uses the originally supplied signal even when options are changed", async () => {
  let release;
  const handle = create(() => new Promise((resolve) => { release = resolve; }));
  const controller = new AbortController();
  const options = { signal: controller.signal };
  const pending = handle.store.append({ scope, events: [event("one")], expectedRevision: handle.genesisRevision, idempotencyKey: "a" }, options);
  await Promise.resolve();
  options.signal = new AbortController().signal;
  controller.abort();
  await assert.rejects(pending, { code: "Cancelled" });
  release(true);
});

test("uses the originally supplied deadline when options change", async () => {
  let release;
  const handle = create(() => new Promise((resolve) => { release = resolve; }));
  const options = { deadlineAt: new Date(Date.now() + 20).toISOString() };
  const pending = handle.store.append({ scope, events: [event("one")], expectedRevision: handle.genesisRevision, idempotencyKey: "a" }, options);
  await Promise.resolve();
  options.deadlineAt = new Date(Date.now() + 60_000).toISOString();
  await assert.rejects(pending, { code: "DeadlineExceeded" });
  release(true);
});

test("rejects sparse arrays even when extra properties match length", async () => {
  const handle = create();
  const sparse = Array(1);
  sparse.extra = "value";
  await assert.rejects(handle.store.append({ scope, events: [{ ...event("one"), payload: { sparse } }], expectedRevision: handle.genesisRevision, idempotencyKey: "a" }), { code: "InvalidInput" });
});

test("rejects inherited option getters without invoking them", async () => {
  const handle = create();
  let invoked = false;
  const options = Object.create({ get signal() { invoked = true; return undefined; } });
  await assert.rejects(handle.store.append({ scope, events: [event("one")], expectedRevision: handle.genesisRevision, idempotencyKey: "a" }, options), { code: "InvalidInput" });
  assert.equal(invoked, false);
});
