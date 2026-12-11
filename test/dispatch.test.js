import test from "node:test";
import assert from "node:assert/strict";
import { createAllowListAuthorizer, createEngine } from "../src/core/index.js";
import { isSealedCompileResult } from "../src/internal/sealed-result.js";
import { createBoundDispatcher, createSendGate, createSendGateService } from "../src/dispatch/index.js";

const scope = { tenantId: "tenant", sessionId: "session", branchId: "main" };
const snapshot = { eventRevision: "e1", stateRevision: "s1", policyRevision: "p1" };
const access = { principalRef: "user", authorizationRevision: "a1", scope, grantRefs: [] };
const snapshotBinding = { scope, snapshot, consistency: { kind: "nonAtomic", reasonCode: "test" } };
const model = { provider: "test", api: "chat", id: "m", modelRevision: "1", endpointRef: "e", endpointRevision: "1", contextWindow: 1000, reservedOutputTokens: 100, capabilityRevision: "c1", requestConfiguration: {} };
const countRequest = async () => ({ tokens: 1, accuracy: "exact", counterRevision: "test", allocation: "measured", allocationValues: { instructionTokens: 0, messageTokens: 1, toolTokens: 0, overheadTokens: 0 } });
const item = { id: "system", kind: "instruction", role: "system", authority: "system", trust: "trusted", lifecycle: { scope: "session" }, source: { type: "fixture", ref: "system" }, content: "Use context." };

async function compile(options = {}) {
  const engine = createEngine({ scope, snapshot, requiredItemIds: [], safetyMarginTokens: 32,
    countRequest, verifyCountCapability: async () => true, verifyModelTarget: async () => true,
    verifyAccess: async () => true, verifySnapshotBinding: async () => true,
    authorizeItem: createAllowListAuthorizer([item]), items: [item], ...options,
  });
  const goal = options.goal ?? "answer";
  return engine.compile({ scope, snapshot, goal, model, systemInstructions: [], tools: [] }, { access, snapshotBinding });
}

test("shared send gate service claims one attempt across dispatcher instances", async () => {
  const goal = { text: "answer", source: { type: "turn", ref: "turn-1", revision: "r1" }, scope };
  const outcome = await compile({ goalMode: "strict", verifyGoal: async () => ({ verified: true, bindingRef: "binding-1", resolverRevision: "resolver-1" }), goal });
  const service = createSendGateService();
  const input = (transport) => ({ endpoint: "https://provider.example.test/v1", adapterRevision: "adapter-1", body: "{}", verify: async () => true, transport, gateService: service });
  let release;
  const first = createBoundDispatcher(outcome, input(() => new Promise((resolve) => { release = resolve; })));
  const second = createBoundDispatcher(outcome, input(async () => ({ ok: true })));
  const pending = first.dispatch();
  await new Promise((resolve) => setImmediate(resolve));
  await assert.rejects(second.dispatch(), { code: "DispatchAlreadyClaimed" });
  release({ ok: true });
  const result = await pending;
  assert.equal(result.status, "completed");
  assert.equal(service.get(first.binding).state, "completed");
});

test("creates a one-shot receipt only from a sealed SDK result", async () => {
  const outcome = await compile();
  assert.equal(outcome.ok, true);
  assert.equal(isSealedCompileResult(outcome.result), true);
  const gate = createSendGate(outcome, { verify: async (binding) => binding.outputDigest === outcome.result.manifest.outputDigest });
  assert.deepEqual(gate.binding.model, outcome.result.model);
  assert.ok(Object.isFrozen(gate.binding.model));
  const receipt = await gate.consume();
  assert.equal(gate.state, "consumed");
  assert.equal(receipt.status, "authorized");
  await assert.rejects(gate.consume(), { code: "AlreadyConsumed" });
  const transmission = gate.beginTransmission(receipt);
  assert.equal(gate.state, "transmitting");
  assert.deepEqual(transmission.complete("completed"), { attemptRef: receipt.attemptRef, state: "terminal", outcome: "completed" });
  assert.equal(gate.state, "terminal");
  assert.throws(() => transmission.complete(), { code: "AttemptAlreadyTerminal" });
});

test("rejects fabricated outcomes and receipts from other gates", async () => {
  const outcome = await compile();
  await assert.rejects(async () => createSendGate({ ok: true, result: structuredClone(outcome.result) }, { verify: async () => true }), { code: "UnsealedCompileResult" });
  const gateA = createSendGate(outcome, { verify: async () => true });
  const gateB = createSendGate(outcome, { verify: async () => true });
  const receiptA = await gateA.consume();
  assert.throws(() => gateB.beginTransmission(receiptA), { code: "InvalidOrConsumedReceipt" });
});

test("verification denial, cancellation, timeout and deadline do not consume a receipt", async () => {
  const outcome = await compile();
  const denied = createSendGate(outcome, { verify: async () => false });
  await assert.rejects(denied.consume(), { code: "DispatchVerificationDenied" });
  assert.equal(denied.state, "pending");

  const controller = new AbortController();
  let entered;
  const started = new Promise((resolve) => { entered = resolve; });
  const cancelled = createSendGate(outcome, { verify: () => { entered(); return new Promise(() => {}); } });
  const attempt = cancelled.consume({ signal: controller.signal });
  await started;
  controller.abort();
  await assert.rejects(attempt, { code: "Cancelled" });
  assert.equal(cancelled.state, "pending");

  const deadline = createSendGate(outcome, { verify: async () => true });
  await assert.rejects(deadline.consume({ deadlineAt: "2000-01-01T00:00:00.000Z" }), { code: "DeadlineExceeded" });
  assert.equal(deadline.state, "pending");

  const timeout = createSendGate(outcome, { verificationTimeoutMs: 5, verify: () => new Promise(() => {}) });
  await assert.rejects(timeout.consume(), { code: "VerificationTimeout" });
  assert.equal(timeout.state, "pending");
});

test("rejects verifier success after the deadline or verification timeout", async () => {
  const outcome = await compile();
  let now = Date.parse("2026-01-01T00:00:00Z");
  const deadline = createSendGate(outcome, {
    clock: () => now,
    verify: () => { now += 1000; return true; },
  });
  await assert.rejects(deadline.consume({ deadlineAt: "2026-01-01T00:00:00.500Z" }), { code: "DeadlineExceeded" });
  assert.equal(deadline.state, "pending");

  const timeout = createSendGate(outcome, {
    verificationTimeoutMs: 5,
    verify: () => {
      const until = performance.now() + 10;
      while (performance.now() < until) {}
      return true;
    },
  });
  await assert.rejects(timeout.consume(), { code: "VerificationTimeout" });
  assert.equal(timeout.state, "pending");
});

test("cancellation prevents queued verification and timeout aborts active verification", async () => {
  const outcome = await compile();
  let called = false;
  const controller = new AbortController();
  const gate = createSendGate(outcome, { verify: () => { called = true; return true; } });
  const pending = gate.consume({ signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { code: "Cancelled" });
  assert.equal(called, false);
  assert.equal(gate.state, "pending");

  let verificationSignal;
  const timeout = createSendGate(outcome, { verificationTimeoutMs: 5, verify: (_binding, context) => {
    verificationSignal = context.signal;
    return new Promise(() => {});
  } });
  await assert.rejects(timeout.consume(), { code: "VerificationTimeout" });
  assert.equal(verificationSignal.aborted, true);
  assert.equal(timeout.state, "pending");
});

test("checks cancellation again before issuing the receipt", async () => {
  const outcome = await compile();
  const controller = new AbortController();
  const gate = createSendGate(outcome, { verify: (_binding, context) => {
    context.signal.addEventListener("abort", () => controller.abort(), { once: true });
    return true;
  } });
  await assert.rejects(gate.consume({ signal: controller.signal }), { code: "Cancelled" });
  assert.equal(gate.state, "pending");
});
