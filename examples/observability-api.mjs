import { createAllowListAuthorizer, createEngine } from "../src/core/index.js";
import { projectCompileCompleted } from "../src/observability/index.js";

const scope = { tenantId: "demo", sessionId: "session", branchId: "main" };
const snapshot = { eventRevision: "events-1", stateRevision: "state-1", policyRevision: "policy-1" };
const access = { principalRef: "demo-user", authorizationRevision: "auth-1", scope, grantRefs: ["demo"] };
const model = { provider: "demo", api: "chat", id: "demo-model", modelRevision: "1", endpointRef: "demo-endpoint", endpointRevision: "1", contextWindow: 2048, reservedOutputTokens: 256, capabilityRevision: "demo", requestConfiguration: {} };
const instruction = { id: "system", kind: "instruction", role: "system", authority: "system", trust: "trusted", lifecycle: { scope: "session" }, content: "Answer briefly.", source: { type: "example", ref: "system" } };
const engine = createEngine({
  scope, snapshot, items: [instruction], requiredItemIds: ["system"], safetyMarginTokens: 128,
  authorizeItem: createAllowListAuthorizer([instruction]),
  verifyAccess: () => true,
  verifySnapshotBinding: () => true,
  verifyModelTarget: () => true,
  verifyCountCapability: () => true,
  countRequest: () => ({ tokens: 24, accuracy: "estimated", allocation: "estimated", counterRevision: "example", allocationValues: { instructionTokens: 5, messageTokens: 12, toolTokens: 0, overheadTokens: 7 } }),
});
const outcome = await engine.compile({ scope, snapshot, goal: "Summarize the compile result.", model, systemInstructions: [], tools: [] }, { access, snapshotBinding: { scope, snapshot, consistency: { kind: "nonAtomic", reasonCode: "example" } } });
if (!outcome.ok) throw new Error(outcome.error.code);

// This is a structural projection, not an authenticity proof or audit record.
// The host must derive runRef for the specific receiver.
const event = projectCompileCompleted(outcome, { runRef: "receiver-scoped-ref", elapsedMs: 12 });
console.log(event);
