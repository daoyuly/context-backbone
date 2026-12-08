import test from "node:test";
import assert from "node:assert/strict";
import { createContext } from "../src/context/index.js";

const scope = { tenantId: "tenant", sessionId: "session", branchId: "main" };
const snapshot = { eventRevision: "initial", stateRevision: "state", policyRevision: "policy" };
const access = { principalRef: "user", authorizationRevision: "auth", scope, grantRefs: [] };
const model = { provider: "test", api: "chat", id: "model", modelRevision: "1", endpointRef: "endpoint", endpointRevision: "1", contextWindow: 4096, reservedOutputTokens: 128, capabilityRevision: "1", requestConfiguration: {} };

function makeContext(overrides = {}) {
  return createContext({ scope, snapshot, access, model, safetyMarginTokens: 128,
    countRequest: async () => ({ tokens: 1, accuracy: "exact", counterRevision: "synthetic-test-v1", allocation: "measured", allocationValues: { instructionTokens: 0, messageTokens: 1, toolTokens: 0, overheadTokens: 0 } }),
    verifyCountCapability: async ({ count }) => count.counterRevision === "synthetic-test-v1",
    verifyInitialSnapshot: async () => true,
    authorizeWrite: async () => true,
    resolveSnapshotBinding: async ({ scope: currentScope, snapshot: currentSnapshot }) => ({ scope: currentScope, snapshot: currentSnapshot, consistency: { kind: "nonAtomic", reasonCode: "in-memory" } }),
    verifyAccess: async () => true, verifySnapshotBinding: async () => true, verifyModelTarget: async () => true,
    authorizeItem: async (item) => ({ allowed: true, sourceVerified: true, permittedAuthority: item.authority, trust: item.trust }),
    ...overrides,
  });
}

test("writes messages explicitly and compiles the fixed snapshot", async () => {
  const context = makeContext();
  const written = await context.add({ role: "user", content: "first message" }, { expectedRevision: "initial" });
  assert.notEqual(written.revision, "initial");
  const outcome = await context.build({ goal: "answer" });
  assert.equal(outcome.ok, true);
  assert.equal(outcome.result.snapshot.eventRevision, written.revision);
  assert.equal(outcome.result.messages[0].content[0].text, "first message");
});

test("does not repeat final verifiers when no planner is configured", async () => {
  const calls = { access: 0, model: 0, snapshot: 0 };
  const context = makeContext({
    verifyAccess: async () => { calls.access += 1; return calls.access === 1; },
    verifyModelTarget: async () => { calls.model += 1; return calls.model === 1; },
    verifySnapshotBinding: async () => { calls.snapshot += 1; return calls.snapshot === 1; },
  });
  await context.add({ role: "user", content: "message" });
  calls.access = 0;
  const outcome = await context.build({ goal: "answer" });
  assert.equal(outcome.ok, true);
  assert.deepEqual(calls, { access: 1, model: 1, snapshot: 1 });
});

test("serializes conditional writes and rejects a stale revision", async () => {
  const context = makeContext();
  const writes = await Promise.allSettled([
    context.add({ role: "user", content: "one" }, { expectedRevision: "initial" }),
    context.add({ role: "user", content: "two" }, { expectedRevision: "initial" }),
  ]);
  assert.equal(writes[0].status, "fulfilled");
  assert.equal(writes[1].status, "rejected");
  assert.equal(writes[1].reason.code, "VersionConflict");
});

test("captures snapshot before asynchronous binding resolution", async () => {
  let release;
  let entered;
  const waiting = new Promise((resolve) => { entered = resolve; });
  const context = makeContext({ resolveSnapshotBinding: async ({ scope: currentScope, snapshot: currentSnapshot }) => {
    entered();
    await new Promise((resolve) => { release = resolve; });
    return { scope: currentScope, snapshot: currentSnapshot, consistency: { kind: "nonAtomic", reasonCode: "in-memory" } };
  } });
  await context.add({ role: "user", content: "before" });
  const pending = context.build({ goal: "answer" });
  await waiting;
  await context.add({ role: "user", content: "after" });
  release();
  const outcome = await pending;
  assert.equal(outcome.ok, true);
  assert.deepEqual(outcome.result.messages.map((message) => message.content[0].text), ["before", "answer"]);
});

test("denied writes do not change the revision", async () => {
  const context = makeContext({ authorizeWrite: async () => false });
  await assert.rejects(context.add({ role: "user", content: "denied" }), { code: "WriteDenied" });
  assert.equal(context.revision, "initial");
});

test("rejects tool and external material input", async () => {
  const context = makeContext();
  await assert.rejects(context.add({ role: "tool", content: "result" }), { code: "UnsupportedMaterial" });
  await assert.rejects(context.add({ role: "user", content: "text", ref: "external" }), { code: "UnsupportedMaterial" });
  await assert.rejects(context.build({ goal: "answer", tools: [{ name: "read" }] }), { code: "UnsupportedBuildInput" });
});

test("captures build input before asynchronous binding resolution", async () => {
  let release;
  let notify;
  const entered = new Promise((resolve) => { notify = resolve; });
  const context = makeContext({ resolveSnapshotBinding: async ({ scope: currentScope, snapshot: currentSnapshot }) => {
    await new Promise((resolve) => { release = resolve; notify(); });
    return { scope: currentScope, snapshot: currentSnapshot, consistency: { kind: "nonAtomic", reasonCode: "in-memory" } };
  } });
  const input = { goal: "original" };
  const pending = context.build(input);
  input.goal = "changed";
  await entered;
  release();
  const outcome = await pending;
  assert.equal(outcome.ok, true);
  assert.equal(outcome.result.messages.at(-1).content[0].text, "original");
});

test("rejects writes when access or initial snapshot is not verified", async () => {
  const denied = makeContext({ verifyAccess: async () => false });
  await assert.rejects(denied.add({ role: "user", content: "text" }), { code: "AccessDenied" });
  const invalid = makeContext({ verifyInitialSnapshot: async () => false });
  await assert.rejects(invalid.build({ goal: "answer" }), { code: "InitialSnapshotUnverified" });
});

test("bounds a stalled snapshot resolver and honors cancellation", async () => {
  const context = makeContext({ snapshotTimeoutMs: 10, resolveSnapshotBinding: () => new Promise(() => {}) });
  await assert.rejects(context.build({ goal: "answer" }), { code: "SnapshotResolutionTimeout" });
  const controller = new AbortController();
  const pending = context.build({ goal: "answer", signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { code: "Cancelled" });
});

test("rejects non-JSON model configuration", () => {
  assert.throws(() => makeContext({ model: { ...model, requestConfiguration: new Map() } }), TypeError);
});

test("requires the initial event revision to match the verified snapshot", () => {
  assert.throws(() => makeContext({ snapshot: { stateRevision: "state", policyRevision: "policy" } }), /eventRevision/);
});

test("write verification timeout releases the queue", async () => {
  let attempt = 0;
  const context = makeContext({ snapshotTimeoutMs: 10, verifyAccess: () => ++attempt === 1 ? new Promise(() => {}) : true });
  await assert.rejects(context.add({ role: "user", content: "one" }), { code: "AccessVerificationTimeout" });
  const result = await context.add({ role: "user", content: "two" });
  assert.notEqual(result.revision, "initial");
});

test("write authorization timeout releases the queue", async () => {
  let attempt = 0;
  const context = makeContext({ snapshotTimeoutMs: 10, authorizeWrite: () => ++attempt === 1 ? new Promise(() => {}) : true });
  await assert.rejects(context.add({ role: "user", content: "one" }), { code: "WriteAuthorizationTimeout" });
  const result = await context.add({ role: "user", content: "two" });
  assert.notEqual(result.revision, "initial");
});

test("rejects configuration getters without invoking them", () => {
  let reads = 0;
  const badScope = { tenantId: "tenant", get sessionId() { reads++; return "session"; }, branchId: "main" };
  assert.throws(() => makeContext({ scope: badScope }), TypeError);
  assert.equal(reads, 0);
  const config = { get scope() { reads++; return scope; } };
  assert.throws(() => createContext(config), TypeError);
  assert.equal(reads, 0);
});

test("rejects inherited configuration capabilities without invoking getters", () => {
  let reads = 0;
  const config = Object.create({ get verifyAccess() { reads++; return () => true; } });
  Object.assign(config, { scope, snapshot, access, model });
  assert.throws(() => createContext(config), /plain object/);
  assert.equal(reads, 0);
});

test("rejects timeout beyond the Node timer limit", () => {
  assert.throws(() => makeContext({ snapshotTimeoutMs: 2147483648 }), /snapshotTimeoutMs/);
});

test("propagates counter capability rejection", async () => {
  const context = makeContext({ verifyCountCapability: async () => false });
  const outcome = await context.build({ goal: "answer" });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.error.code, "DependencyFailed");
});
