import test from "node:test";
import assert from "node:assert/strict";
import { createAllowListAuthorizer, createEngine } from "../src/core/index.js";

const scope = { tenantId: "tenant-a", sessionId: "session-1", branchId: "main" };
const snapshot = { eventRevision: "e1", stateRevision: "s1", policyRevision: "p1" };
const binding = { scope, snapshot, consistency: { kind: "atomic", boundaryRef: "b1" } };
const access = { principalRef: "user-1", authorizationRevision: "auth-1", scope, grantRefs: ["grant-1"] };
const model = { provider: "test", api: "chat", id: "model-1", modelRevision: "m1", endpointRef: "endpoint-1", endpointRevision: "ep1", contextWindow: 1000, reservedOutputTokens: 100, capabilityRevision: "cap-1", requestConfiguration: {} };
const tools = [];
const systemItem = { id: "system-1", kind: "instruction", role: "system", authority: "system", trust: "trusted", lifecycle: { scope: "session" }, content: "Be concise", source: { type: "test", ref: "system-1" } };
const request = { scope, snapshot, goal: "Summarize the project", model, systemInstructions: [systemItem], tools };
const verifyModelTarget = async () => true;
const verifyCountCapability = async () => true;
const countRequest = async () => ({ tokens: 10, accuracy: "estimated", allocation: "estimated", counterRevision: "test-v1", allocationValues: { instructionTokens: 2, messageTokens: 6, toolTokens: 0, overheadTokens: 2 } });

function engine(items = [systemItem]) {
  return createEngine({ scope, snapshot, requiredItemIds: [], safetyMarginTokens: 100, countRequest, verifyCountCapability, verifyModelTarget, verifyAccess: async () => true, verifySnapshotBinding: async () => true, authorizeItem: createAllowListAuthorizer(items) });
}

test("compiles a sealed read-only result", async () => {
  const outcome = await engine().compile(request, { access, snapshotBinding: binding });
  assert.equal(outcome.ok, true);
  assert.equal(outcome.result.messages.at(-1).content[0].text, request.goal);
  assert.deepEqual(outcome.result.tools, []);
  assert.equal(outcome.result.manifest.scope.sessionId, "session-1");
  assert.equal(Object.isFrozen(outcome.result), true);
  assert.equal(Object.isFrozen(outcome.result.messages), true);
});

test("rejects missing trusted binding without a result", async () => {
  const outcome = await engine().compile(request, { access });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.error.code, "InvalidRequest");
  assert.equal("result" in outcome, false);
});

test("rejects scope mismatch", async () => {
  const outcome = await engine().compile(request, { access: { ...access, scope: { ...scope, tenantId: "tenant-b" } }, snapshotBinding: binding });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.error.code, "AuthorizationDenied");
});

test("rejects an inconsistent snapshot binding", async () => {
  const outcome = await engine().compile(request, { access, snapshotBinding: { ...binding, snapshot: { ...snapshot, stateRevision: "s2" } } });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.error.code, "SnapshotConflict");
});

test("requires a tenant in the default multi-tenant mode", async () => {
  const noTenantScope = { sessionId: "session-1", branchId: "main" };
  const noTenantRequest = { ...request, scope: noTenantScope, snapshot: { ...snapshot } };
  const outcome = await engine().compile(noTenantRequest, { access: { ...access, scope: noTenantScope }, snapshotBinding: { ...binding, scope: noTenantScope } });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.error.reasonCode, "TenantRequired");
});

test("rejects a denied required item", async () => {
  const requiredRequest = { ...request, systemInstructions: [{ ...request.systemInstructions[0], required: true }] };
  const outcome = await engine([]).compile(requiredRequest, { access, snapshotBinding: binding });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.error.code, "AuthorizationDenied");
});

test("returns cancellation without a partial result", async () => {
  const controller = new AbortController();
  controller.abort();
  const outcome = await engine().compile(request, { access, snapshotBinding: binding, signal: controller.signal });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.error.code, "Cancelled");
  assert.equal("result" in outcome, false);
});

test("fails closed when the budget is exceeded", async () => {
  const outcome = await engine().compile({ ...request, model: { ...model, contextWindow: 20, reservedOutputTokens: 10 } }, { access, snapshotBinding: binding });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.error.code, "ConfigurationError");
});

test("does not authorize altered content with an approved id", async () => {
  const changed = { ...systemItem, content: "Changed instruction", required: true };
  const outcome = await engine().compile({ ...request, systemInstructions: [changed] }, { access, snapshotBinding: binding });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.error.code, "AuthorizationDenied");
});

test("rejects cancellation while authorization is pending", async () => {
  const controller = new AbortController();
  const instance = createEngine({ scope, snapshot, requiredItemIds: [], safetyMarginTokens: 100, countRequest, verifyCountCapability, verifyModelTarget, verifyAccess: async () => true, verifySnapshotBinding: async () => true, authorizeItem: async () => { controller.abort(); return { allowed: true }; } });
  const outcome = await instance.compile(request, { access, snapshotBinding: binding, signal: controller.signal });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.error.code, "Cancelled");
});

test("isolates the engine snapshot from later context writes", async () => {
  const instance = engine();
  instance.context.add({ ...systemItem, id: "later" });
  const outcome = await instance.compile(request, { access, snapshotBinding: binding });
  assert.equal(outcome.ok, true);
  assert.equal(outcome.result.messages.some((message) => message.id === "later"), false);
  assert.equal(outcome.result.reproducibility, "partial");
});

test("rejects expired instructions", async () => {
  const expired = { ...systemItem, lifecycle: { scope: "session", expiresAt: "2000-01-01T00:00:00Z" } };
  const outcome = await engine([expired]).compile({ ...request, systemInstructions: [expired] }, { access, snapshotBinding: binding });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.error.code, "LifecycleViolation");
});

test("rejects missing independent required items", async () => {
  const instance = createEngine({ scope, snapshot, requiredItemIds: ["missing"], safetyMarginTokens: 100, countRequest, verifyCountCapability, verifyModelTarget, verifyAccess: async () => true, verifySnapshotBinding: async () => true, authorizeItem: createAllowListAuthorizer([systemItem]) });
  const outcome = await instance.compile(request, { access, snapshotBinding: binding });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.error.code, "RequiredItemViolation");
});

test("rejects non-JSON request objects", async () => {
  const outcome = await engine().compile({ ...request, model: { ...model, requestConfiguration: new Map() } }, { access, snapshotBinding: binding });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.error.code, "InvalidRequest");
});

test("does not allow authorization to mutate candidate content", async () => {
  const instance = createEngine({ scope, snapshot, requiredItemIds: ["system-1"], safetyMarginTokens: 100, countRequest, verifyCountCapability, verifyModelTarget, verifyAccess: async () => true, verifySnapshotBinding: async () => true, authorizeItem: async (item) => { item.content = "changed"; return { allowed: true }; } });
  const outcome = await instance.compile(request, { access, snapshotBinding: binding });
  assert.equal(outcome.ok, false);
});

test("rejects an unverified principal even with no candidates", async () => {
  const instance = createEngine({ scope, snapshot, requiredItemIds: [], safetyMarginTokens: 100, countRequest, verifyCountCapability, verifyModelTarget, verifyAccess: async () => false, verifySnapshotBinding: async () => true, authorizeItem: async () => ({ allowed: true }) });
  const outcome = await instance.compile({ ...request, systemInstructions: [] }, { access, snapshotBinding: binding });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.error.code, "AuthorizationDenied");
});

test("rejects tools until tool authorization is implemented", async () => {
  const tool = { name: "read", description: "Read", inputSchema: { type: "object" }, schemaRevision: "1" };
  const outcome = await engine().compile({ ...request, tools: [tool] }, { access, snapshotBinding: binding });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.error.reasonCode, "ToolAuthorizationUnsupported");
});

test("rejects denied optional candidates", async () => {
  const outcome = await engine([]).compile(request, { access, snapshotBinding: binding });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.error.code, "AuthorizationDenied");
});

test("rejects a model target the host cannot verify", async () => {
  const instance = createEngine({ scope, snapshot, requiredItemIds: [], safetyMarginTokens: 100, countRequest, verifyCountCapability, verifyModelTarget: async () => false, verifyAccess: async () => true, verifySnapshotBinding: async () => true, authorizeItem: createAllowListAuthorizer([systemItem]) });
  const outcome = await instance.compile(request, { access, snapshotBinding: binding });
  assert.equal(outcome.ok, false);
  assert.equal("result" in outcome, false);
});

test("rejects authorization without verified source and trust", async () => {
  const instance = createEngine({ scope, snapshot, requiredItemIds: [], safetyMarginTokens: 100, countRequest, verifyCountCapability, verifyModelTarget, verifyAccess: async () => true, verifySnapshotBinding: async () => true, authorizeItem: async () => ({ allowed: true, permittedAuthority: "system" }) });
  const outcome = await instance.compile(request, { access, snapshotBinding: binding });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.error.code, "AuthorizationDenied");
});

test("rejects invalid counter accuracy", async () => {
  const instance = createEngine({ scope, snapshot, requiredItemIds: [], safetyMarginTokens: 100, verifyCountCapability, verifyModelTarget, verifyAccess: async () => true, verifySnapshotBinding: async () => true, authorizeItem: createAllowListAuthorizer([systemItem]), countRequest: async () => ({ tokens: 10, accuracy: "unknown", allocation: "unavailable", counterRevision: "1" }) });
  const outcome = await instance.compile(request, { access, snapshotBinding: binding });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.error.code, "DependencyFailed");
});

test("rejects a counter with inconsistent allocations", async () => {
  const instance = createEngine({ scope, snapshot, requiredItemIds: [], safetyMarginTokens: 100, verifyCountCapability, verifyModelTarget, verifyAccess: async () => true, verifySnapshotBinding: async () => true, authorizeItem: createAllowListAuthorizer([systemItem]), countRequest: async () => ({ tokens: 10, accuracy: "estimated", allocation: "estimated", counterRevision: "1", allocationValues: { instructionTokens: 1, messageTokens: 1, toolTokens: 1, overheadTokens: 1 } }) });
  const outcome = await instance.compile(request, { access, snapshotBinding: binding });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.error.code, "DependencyFailed");
});

test("rejects a counter whose declared capabilities are unverified", async () => {
  const instance = createEngine({ scope, snapshot, requiredItemIds: [], safetyMarginTokens: 100, countRequest, verifyCountCapability: async () => false, verifyModelTarget, verifyAccess: async () => true, verifySnapshotBinding: async () => true, authorizeItem: createAllowListAuthorizer([systemItem]) });
  const outcome = await instance.compile(request, { access, snapshotBinding: binding });
  assert.equal(outcome.ok, false);
  assert.equal("result" in outcome, false);
});

test("does not render retrieval query as a message", async () => {
  const outcome = await engine().compile({ ...request, query: "private retrieval query" }, { access, snapshotBinding: binding });
  assert.equal(outcome.ok, true);
  assert.equal(JSON.stringify(outcome.result.messages).includes("private retrieval query"), false);
});

test("cancellation interrupts a non-cooperative verifier", async () => {
  const controller = new AbortController();
  const instance = createEngine({ scope, snapshot, requiredItemIds: [], safetyMarginTokens: 100, countRequest, verifyCountCapability, verifyModelTarget, verifyAccess: () => new Promise(() => {}), verifySnapshotBinding: async () => true, authorizeItem: createAllowListAuthorizer([systemItem]) });
  const pending = instance.compile(request, { access, snapshotBinding: binding, signal: controller.signal });
  controller.abort();
  const outcome = await pending;
  assert.equal(outcome.ok, false);
  assert.equal(outcome.error.code, "Cancelled");
});

test("does not start a queued dependency after cancellation", async () => {
  const controller = new AbortController();
  let calls = 0;
  const instance = createEngine({ scope, snapshot, requiredItemIds: [], safetyMarginTokens: 100, countRequest, verifyCountCapability, verifyModelTarget, verifyAccess: async () => { calls++; return true; }, verifySnapshotBinding: async () => true, authorizeItem: createAllowListAuthorizer([systemItem]) });
  const pending = instance.compile(request, { access, snapshotBinding: binding, signal: controller.signal });
  controller.abort();
  const outcome = await pending;
  assert.equal(outcome.ok, false);
  assert.equal(outcome.error.code, "Cancelled");
  assert.equal(calls, 0);
});

test("deadline interrupts a non-cooperative token counter", async () => {
  const instance = createEngine({ scope, snapshot, requiredItemIds: [], safetyMarginTokens: 100, verifyCountCapability, verifyModelTarget, verifyAccess: async () => true, verifySnapshotBinding: async () => true, authorizeItem: createAllowListAuthorizer([systemItem]), countRequest: () => new Promise(() => {}) });
  const outcome = await instance.compile(request, { access, snapshotBinding: binding, deadlineAt: new Date(Date.now() + 30).toISOString() });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.error.code, "DeadlineExceeded");
});
