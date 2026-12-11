import test from "node:test";
import assert from "node:assert/strict";
import { createContextPlanBinding, validateContextPlan } from "../src/planner/index.js";
import { ContextError, createContext } from "../src/context/index.js";
import { isSealedCompileResult } from "../src/internal/sealed-result.js";

const binding = createContextPlanBinding({ buildInput: { goal: "g" }, programRevision: "p1", capabilityCatalog: [{ id: "a" }, { id: "b" }], policyRevision: "policy-1", plannerProfileRevision: "profile-1", promptTemplateRevision: "prompt-1" });

function plan(decisions) { return { decisions }; }

test("binds validated select and stable rank to runtime inputs", () => {
  const validated = validateContextPlan(plan([
    { kind: "select", target: "candidate", ids: ["a", "b"] },
    { kind: "rank", candidateIds: ["a", "b"], order: ["b", "a"] },
  ]), { binding, candidateIds: ["a", "b"] });
  assert.deepEqual(validated.selectedIds, ["b", "a"]);
  assert.equal(validated.schemaVersion, "context-plan/v1");
  assert.equal(validated.digest.length, 64);
});

test("rejects unknown, duplicate, missing required, and malformed references", () => {
  assert.throws(() => validateContextPlan(plan([{ kind: "select", target: "candidate", ids: ["outside"] }]), { binding, candidateIds: ["a", "b"] }), { code: "PlanRejected", reasonCode: "UnknownCandidateId" });
  assert.throws(() => validateContextPlan(plan([{ kind: "select", target: "candidate", ids: ["a", "a"] }]), { binding, candidateIds: ["a", "b"] }), { code: "PlanRejected", reasonCode: "DuplicatePlanId" });
  assert.throws(() => validateContextPlan(plan([{ kind: "select", target: "candidate", ids: ["a"] }]), { binding, candidateIds: ["a", "b"], requiredIds: ["b"] }), { code: "PlanRejected", reasonCode: "RequiredCandidateRemoved" });
  assert.throws(() => validateContextPlan({ ...plan([{ kind: "select", target: "candidate", ids: ["a"] }]), binding }, { binding, candidateIds: ["a", "b"] }), { code: "PlanRejected", reasonCode: "InvalidPlanShape" });
  assert.throws(() => validateContextPlan(plan([{ kind: "select", target: "candidate", ids: ["a"] }]), { binding: { ...binding, planSchemaVersion: "context-plan/v0" }, candidateIds: ["a", "b"] }), { code: "PlanRejected", reasonCode: "PlanBindingMismatch" });
});

test("rejects action and payload limits", () => {
  assert.throws(() => validateContextPlan(plan([{ kind: "select", target: "candidate", ids: ["a"] }, { kind: "select", target: "candidate", ids: ["a"] }]), { binding, candidateIds: ["a"], limits: { maxActions: 1 } }), { code: "PlanRejected", reasonCode: "PlanLimitExceeded" });
  assert.throws(() => validateContextPlan(plan([{ kind: "select", target: "candidate", ids: ["a"] }]), { binding, candidateIds: ["a"], limits: { maxSerializedBytes: 10 } }), { code: "PlanRejected", reasonCode: "PlanLimitExceeded" });
  const sparseIds = new Array(1);
  assert.throws(() => validateContextPlan(plan([{ kind: "select", target: "candidate", ids: sparseIds }]), { binding, candidateIds: ["a"] }), { code: "PlanRejected", reasonCode: "InvalidPlanIds" });
  assert.throws(() => validateContextPlan(plan([{ kind: "select", target: "candidate", ids: new Array(1_000_000) }]), { binding, candidateIds: ["a"] }), { code: "PlanRejected", reasonCode: "InvalidPlanIds" });
  const accessorAction = { kind: "select", target: "candidate", get ids() { throw new Error("must not run"); } };
  assert.throws(() => validateContextPlan(plan([accessorAction]), { binding, candidateIds: ["a"] }), { code: "PlanRejected", reasonCode: "InvalidPlanAction" });
});

const scope = { tenantId: "tenant", sessionId: "session", branchId: "main" };
const snapshot = { eventRevision: "initial", stateRevision: "state", policyRevision: "policy" };
const access = { principalRef: "user", authorizationRevision: "auth", scope, grantRefs: [] };
const model = { provider: "test", api: "chat", id: "model", modelRevision: "1", endpointRef: "endpoint", endpointRevision: "1", contextWindow: 4096, reservedOutputTokens: 128, capabilityRevision: "1", requestConfiguration: {} };
function makeContext(overrides = {}) {
  return createContext({ scope, snapshot, access, model, safetyMarginTokens: 128,
    countRequest: async () => ({ tokens: 1, accuracy: "exact", counterRevision: "test-v1", allocation: "measured", allocationValues: { instructionTokens: 0, messageTokens: 1, toolTokens: 0, overheadTokens: 0 } }),
    verifyCountCapability: async () => true, verifyInitialSnapshot: async () => true, authorizeWrite: async () => true,
    resolveSnapshotBinding: async ({ scope: currentScope, snapshot: currentSnapshot }) => ({ scope: currentScope, snapshot: currentSnapshot, consistency: { kind: "nonAtomic", reasonCode: "test" } }),
    verifyAccess: async () => true, verifySnapshotBinding: async () => true, verifyModelTarget: async () => true,
    authorizeItem: async (item) => ({ allowed: true, sourceVerified: true, permittedAuthority: item.authority, trust: item.trust }), ...overrides,
  });
}

test("Context build uses only planner selected candidates and reports the bound plan", async () => {
  const context = makeContext({ planner: async ({ candidates }) => ({ decisions: [{ kind: "select", target: "candidate", ids: [candidates[1].id] }] }), plannerProfileRevision: "fixture-v1" });
  await context.add({ role: "user", content: "first" });
  await context.add({ role: "assistant", content: "second" });
  const outcome = await context.build({ goal: "answer" });
  assert.equal(outcome.ok, true);
  assert.deepEqual(outcome.result.messages.map((message) => message.content[0].text), ["second", "answer"]);
  assert.equal(outcome.result.planner.status, "planned");
  assert.equal(outcome.result.planner.binding.plannerProfileRevision, "fixture-v1");
  assert.equal(outcome.result.planner.planDigest.length, 64);
  assert.equal(isSealedCompileResult(outcome.result), true);
});

test("keeps host required items through planning and core validation", async () => {
  const context = makeContext({
    resolveRequiredItemIds: ({ candidateIds }) => [candidateIds[0]],
    planner: async ({ candidates }) => ({ decisions: [{ kind: "select", target: "candidate", ids: [candidates[1].id] }] }),
  });
  await context.add({ role: "user", content: "required" });
  await context.add({ role: "assistant", content: "optional" });
  await assert.rejects(context.build({ goal: "answer" }), { code: "RequiredCandidateRemoved" });

  const deterministic = makeContext({ resolveRequiredItemIds: ({ candidateIds }) => [candidateIds[0]] });
  await deterministic.add({ role: "user", content: "required" });
  const outcome = await deterministic.build({ goal: "answer" });
  assert.equal(outcome.ok, true);
  assert.equal(outcome.result.messages[0].content[0].text, "required");
});

test("bounds and interrupts required-item policy resolution", async () => {
  const oversized = makeContext({ resolveRequiredItemIds: () => new Array(1_000_000) });
  await assert.rejects(oversized.build({ goal: "answer" }), { code: "InvalidRequiredItemIds" });

  const timedOut = makeContext({ snapshotTimeoutMs: 5, resolveRequiredItemIds: () => new Promise(() => {}) });
  await assert.rejects(timedOut.build({ goal: "answer" }), { code: "RequiredItemsResolutionTimeout" });

  let entered;
  const started = new Promise((resolve) => { entered = resolve; });
  const controller = new AbortController();
  const cancelled = makeContext({ resolveRequiredItemIds: () => { entered(); return new Promise(() => {}); } });
  const pending = cancelled.build({ goal: "answer", signal: controller.signal });
  await started;
  controller.abort();
  await assert.rejects(pending, { code: "Cancelled" });
});

test("Context rejects invalid plans, falls back only on capability failure, and supports fail-closed mode", async () => {
  const invalid = makeContext({ planner: async () => ({ decisions: [{ kind: "select", target: "candidate", ids: ["foreign"] }] }) });
  await invalid.add({ role: "user", content: "kept" });
  await assert.rejects(invalid.build({ goal: "answer" }), { code: "UnknownCandidateId" });

  const fallback = makeContext({ planner: async () => { throw new ContextError("ProviderUnavailable"); } });
  await fallback.add({ role: "user", content: "kept" });
  const outcome = await fallback.build({ goal: "answer" });
  assert.equal(outcome.ok, true);
  assert.equal(outcome.result.messages[0].content[0].text, "kept");
  assert.equal(outcome.result.planner.status, "fallback");
  assert.equal(outcome.result.planner.reasonCode, "ProviderUnavailable");

  const cancelled = makeContext({ planner: async () => ({ decisions: [{ kind: "select", target: "candidate", ids: [] }] }) });
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(cancelled.build({ goal: "answer", signal: controller.signal }), { code: "Cancelled" });

  const required = makeContext({ plannerMode: "required", planner: async () => { throw new ContextError("ProviderUnavailable"); } });
  await assert.rejects(required.build({ goal: "answer" }), { code: "ProviderUnavailable" });

  const rejected = makeContext({ planner: async () => { const error = new Error("invalid plan"); error.code = "PlanRejected"; throw error; } });
  await rejected.add({ role: "user", content: "kept" });
  await assert.rejects(rejected.build({ goal: "answer" }), { code: "PlanRejected" });

  const unknownFailure = makeContext({ planner: async () => { throw new Error("programming error"); } });
  await unknownFailure.add({ role: "user", content: "kept" });
  await assert.rejects(unknownFailure.build({ goal: "answer" }), { code: "PlannerFailed" });
});

test("planner receives only configured disclosure fields", async () => {
  let received;
  const context = makeContext({ planner: async ({ candidates }) => {
    received = candidates;
    return { decisions: [{ kind: "select", target: "candidate", ids: candidates.map(({ id }) => id) }] };
  } });
  await context.add({ role: "user", content: "sensitive body" });
  await context.build({ goal: "task" });
  assert.deepEqual(Object.keys(received[0]).sort(), ["id", "kind", "role"]);
  assert.equal(JSON.stringify(received).includes("sensitive body"), false);
});

test("does not expose candidates to Planner before current access and item authorization", async () => {
  let called = false;
  const deniedAccess = makeContext({ verifyAccess: async () => false, planner: async () => { called = true; return plan([{ kind: "select", target: "candidate", ids: [] }]); } });
  await assert.rejects(deniedAccess.build({ goal: "answer" }), { code: "AccessDenied" });
  assert.equal(called, false);

  const deniedItem = makeContext({ planner: async () => { called = true; return plan([{ kind: "select", target: "candidate", ids: [] }]); }, authorizeItem: async () => ({ allowed: false }) });
  await deniedItem.add({ role: "user", content: "private" });
  await assert.rejects(deniedItem.build({ goal: "answer" }), { code: "CandidateAuthorizationFailed" });
  assert.equal(called, false);

  const deniedSnapshot = makeContext({ planner: async () => { called = true; return plan([{ kind: "select", target: "candidate", ids: [] }]); }, verifySnapshotBinding: async () => false });
  await assert.rejects(deniedSnapshot.build({ goal: "answer" }), { code: "SnapshotBindingUnverified" });
  assert.equal(called, false);
});

test("bounds candidate count and bytes before invoking Planner", async () => {
  let called = false;
  const context = makeContext({ planner: async () => { called = true; return plan([{ kind: "select", target: "candidate", ids: [] }]); }, plannerLimits: { maxCatalogBytes: 16 } });
  await context.add({ role: "user", content: "catalog payload exceeds the configured limit" });
  await assert.rejects(context.build({ goal: "answer" }), { code: "PlanLimitExceeded" });
  assert.equal(called, false);
});
