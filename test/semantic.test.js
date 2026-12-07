import test from "node:test";
import assert from "node:assert/strict";
import { createMemorySemanticCandidateReader } from "../src/semantic/index.js";

const scope = { tenantId: "tenant-a", sessionId: "session-a", branchId: "main" };
const access = { principalRef: "reader", authorizationRevision: "auth-1", scope, grantRefs: [] };
const now = new Date("2026-01-01T00:00:00.000Z");
function projection(id, text, overrides = {}) {
  return {
    projectionId: id,
    recordRef: { type: "event", ref: id, revision: `record-${id}` },
    recordRevision: `record-${id}`,
    projectionRevision: `projection-${id}`,
    scope,
    scopePartition: "opaque-tenant-partition",
    kind: "message",
    searchText: text,
    topicHints: [],
    lifecycle: { createdAt: "2025-01-01T00:00:00.000Z", deleted: false },
    lastActiveAt: "2025-12-01T00:00:00.000Z",
    ...overrides,
  };
}
function reader(projections = [], overrides = {}) {
  return createMemorySemanticCandidateReader({
    scope, access, projections, clock: () => now,
    verifyAccess: async (_access, context) => context.scope.tenantId === "tenant-a",
    verifyProjection: async (candidate, context) => candidate.scope.tenantId === context.scope.tenantId,
    ...overrides,
  });
}

test("searches lexical matches in deterministic score, recency, and id order", async () => {
  const handle = reader([
    projection("b", "authentication token refresh", { lastActiveAt: "2025-12-02T00:00:00.000Z" }),
    projection("a", "token refresh", { lastActiveAt: "2025-12-02T00:00:00.000Z" }),
    projection("c", "token only", { lastActiveAt: "2025-12-03T00:00:00.000Z" }),
  ]);
  const result = await handle.search({ query: "authentication token refresh", scope, limit: 10 });
  assert.deepEqual(result.candidates.map((item) => item.projectionId), ["b", "a", "c"]);
  assert.equal(result.completeness, "complete");
  assert.equal(result.projectionSnapshot.readerId, handle.readerId);
  assert.equal(result.searchProfileRevision, "memory-lexical-recency-v1");
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.candidates) && Object.isFrozen(result.candidates[0]));
});

test("enforces scope/branch and explicit filters, excludes expired or tombstoned projections", async () => {
  const otherScope = { ...scope, branchId: "other" };
  const handle = reader([
    projection("allowed", "planning proposal", { topicHints: ["roadmap"] }),
    projection("foreign", "planning proposal", { scope: otherScope }),
    projection("expired", "planning proposal", { lifecycle: { createdAt: "2025-01-01T00:00:00Z", expiresAt: "2025-12-31T00:00:00Z", deleted: false } }),
    projection("deleted", "planning proposal", { lifecycle: { createdAt: "2025-01-01T00:00:00Z", deleted: true } }),
  ]);
  const result = await handle.search({ query: "planning proposal", scope, limit: 10, filters: { kind: "message", topicHint: "roadmap" } });
  assert.deepEqual(result.candidates.map((item) => item.projectionId), ["allowed"]);
  await assert.rejects(handle.search({ query: "planning", scope: otherScope, limit: 10 }), { code: "ScopeDenied" });
});

test("caps limit and returns explicit truncation", async () => {
  const handle = reader([projection("a", "alpha beta"), projection("b", "alpha beta")]);
  const result = await handle.search({ query: "alpha beta", scope, limit: 1 });
  assert.equal(result.candidates.length, 1);
  assert.equal(result.completeness, "truncated");
  await assert.rejects(handle.search({ query: "alpha", scope, limit: 101 }), { code: "InvalidLimit" });
});

test("enforces query, projection, catalog and result byte limits", async () => {
  assert.throws(() => reader([projection("large", "x".repeat(200))], { limits: { maxProjectionBytes: 64 } }), { code: "ProjectionTooLarge" });
  assert.throws(() => reader([projection("a", "x"), projection("b", "x")], { limits: { maxProjections: 1 } }), { code: "InvalidConfiguration" });
  assert.throws(() => reader([projection("a", "x"), projection("b", "x")], { limits: { maxCatalogBytes: 256 } }), { code: "CatalogTooLarge" });
  const handle = reader([projection("a", "x".repeat(30))], { limits: { maxQueryBytes: 8 } });
  await assert.rejects(handle.search({ query: "x".repeat(10), scope, limit: 1 }), { code: "InvalidQuery" });
  const resultBounded = reader([projection("a", "x".repeat(40))], { limits: { maxResultBytes: 64 } });
  await assert.rejects(resultBounded.search({ query: "x", scope, limit: 1 }), { code: "ResultTooLarge" });
});

test("checks access and projection authorization on each search", async () => {
  let accessAllowed = true;
  let projectionAllowed = true;
  const handle = reader([projection("a", "secret note")], {
    verifyAccess: async () => accessAllowed,
    verifyProjection: async () => projectionAllowed,
  });
  assert.equal((await handle.search({ query: "secret", scope, limit: 5 })).candidates.length, 1);
  accessAllowed = false;
  await assert.rejects(handle.search({ query: "secret", scope, limit: 5 }), { code: "ScopeDenied" });
  accessAllowed = true;
  projectionAllowed = false;
  await assert.rejects(handle.search({ query: "secret", scope, limit: 5 }), { code: "ProjectionDenied" });
});

test("requires a fixed matching snapshot and never exposes a writer", async () => {
  const handle = reader([projection("a", "snapshot data")]);
  const result = await handle.search({ query: "snapshot", scope, limit: 5 });
  assert.equal(result.projectionSnapshot.readerId, handle.readerId);
  assert.equal(result.projectionSnapshot.indexRevision, handle.indexRevision);
  assert.equal(result.projectionSnapshot.consistency, "fixed");
  await assert.rejects(handle.search({ query: "snapshot", scope, limit: 5, snapshot: { ...result.projectionSnapshot, indexRevision: "old" } }), { code: "SnapshotConflict" });
  await assert.rejects(handle.search({ query: "snapshot", scope, limit: 5, snapshot: { ...result.projectionSnapshot, sourceWatermark: "forged" } }), { code: "SnapshotConflict" });
  assert.equal("writer" in handle, false);
  assert.equal(handle.capabilities.writer, false);
});

test("rejects snapshots from other reader instances even with identical configured identities", async () => {
  const first = reader([projection("a", "snapshot")], { readerId: "shared", indexRevision: "v1" });
  const second = reader([projection("b", "snapshot")], { readerId: "shared", indexRevision: "v1" });
  const snapshot = (await first.search({ query: "snapshot", scope, limit: 5 })).projectionSnapshot;
  await assert.rejects(second.search({ query: "snapshot", scope, limit: 5, snapshot }), { code: "SnapshotConflict" });
  assert.notEqual(reader().readerId, reader().readerId);
});

test("does not start queued authorization after immediate cancellation", async () => {
  const controller = new AbortController();
  let calls = 0;
  const handle = reader([], { verifyAccess: () => { calls += 1; return true; } });
  const pending = handle.search({ query: "snapshot", scope, limit: 5 }, { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { code: "Cancelled" });
  assert.equal(calls, 0);
});

test("honors cancellation and deadline, including non-cooperative authorization", async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(reader([projection("a", "query")]).search({ query: "query", scope, limit: 5 }, { signal: controller.signal }), { code: "Cancelled" });
  await assert.rejects(reader([projection("a", "query")]).search({ query: "query", scope, limit: 5 }, { deadlineAt: new Date(Date.now() - 1).toISOString() }), { code: "DeadlineExceeded" });
  const stalled = reader([projection("a", "query")], { verifyAccess: () => new Promise(() => {}) });
  await assert.rejects(stalled.search({ query: "query", scope, limit: 5 }, { deadlineAt: new Date(Date.now() + 5).toISOString() }), { code: "DeadlineExceeded" });
  const bounded = reader([projection("a", "query")], { verifyTimeoutMs: 5, verifyAccess: () => new Promise(() => {}) });
  await assert.rejects(bounded.search({ query: "query", scope, limit: 5 }), { code: "AuthorizationTimeout" });
});

test("requires UTC RFC 3339 timestamps with valid calendar fields", () => {
  assert.throws(() => reader([projection("date-only", "query", { lifecycle: { createdAt: "2025-01-01", deleted: false } })]), { code: "InvalidProjection" });
  assert.throws(() => reader([projection("bad-date", "query", { lifecycle: { createdAt: "2025-02-30T00:00:00Z", deleted: false } })]), { code: "InvalidProjection" });
  assert.doesNotThrow(() => reader([projection("early-year", "query", { lifecycle: { createdAt: "0001-01-01T00:00:00Z", deleted: false } })]));
});

test("applies one total deadline across authorization callbacks", async () => {
  let observedSignal;
  const handle = reader([projection("a", "query"), projection("b", "query")], {
    searchTimeoutMs: 8,
    verifyTimeoutMs: 100,
    verifyProjection: (_projection, context) => {
      observedSignal = context.signal;
      return new Promise(() => {});
    },
  });
  await assert.rejects(handle.search({ query: "query", scope, limit: 5 }), { code: "SearchTimeout" });
  assert.equal(observedSignal.aborted, true);
});

test("relays caller cancellation and deadline to the active verifier", async () => {
  const controller = new AbortController();
  let observedSignal;
  let entered;
  const started = new Promise((resolve) => { entered = resolve; });
  const handle = reader([projection("a", "query")], {
    verifyAccess: (_access, context) => {
      observedSignal = context.signal;
      entered();
      return new Promise(() => {});
    },
  });
  const pending = handle.search({ query: "query", scope, limit: 5 }, { signal: controller.signal });
  await started;
  controller.abort();
  await assert.rejects(pending, { code: "Cancelled" });
  assert.equal(observedSignal.aborted, true);

  let deadlineSignal;
  const deadlineHandle = reader([projection("b", "query")], {
    verifyAccess: (_access, context) => {
      deadlineSignal = context.signal;
      return new Promise(() => {});
    },
  });
  await assert.rejects(deadlineHandle.search({ query: "query", scope, limit: 5 }, { deadlineAt: new Date(Date.now() + 8).toISOString() }), { code: "DeadlineExceeded" });
  assert.equal(deadlineSignal.aborted, true);
});

test("aborts verifier work when its authorization timeout expires", async () => {
  let observedSignal;
  const handle = reader([projection("a", "query")], {
    verifyTimeoutMs: 5,
    verifyAccess: (_access, context) => {
      observedSignal = context.signal;
      return new Promise(() => {});
    },
  });
  await assert.rejects(handle.search({ query: "query", scope, limit: 5 }), { code: "AuthorizationTimeout" });
  assert.equal(observedSignal.aborted, true);
});

test("rejects accessor and malformed projection input without invoking getters", () => {
  const bad = projection("a", "term");
  Object.defineProperty(bad, "searchText", { enumerable: true, get() { throw new Error("getter executed"); } });
  assert.throws(() => reader([bad]), { code: "InvalidInput" });
  assert.throws(() => reader([projection("a", "term"), projection("a", "duplicate")]), { code: "InvalidProjection" });
  assert.throws(() => reader([projection("a", "term", { recordRef: { type: "event", ref: "a", revision: "different" } })]), { code: "InvalidProjection" });
});
