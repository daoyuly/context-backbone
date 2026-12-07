import { createAllowListAuthorizer, createEngine } from "../src/core/index.js";
import { createSendGate } from "../src/dispatch/index.js";

const scope = { tenantId: "demo", sessionId: "session", branchId: "main" };
const snapshot = { eventRevision: "e1", stateRevision: "s1", policyRevision: "p1" };
const access = { principalRef: "demo", authorizationRevision: "auth-v1", scope, grantRefs: [] };
const snapshotBinding = { scope, snapshot, consistency: { kind: "nonAtomic", reasonCode: "example" } };
const model = { provider: "demo", api: "chat", id: "model", modelRevision: "1", endpointRef: "demo", endpointRevision: "1", contextWindow: 2048, reservedOutputTokens: 128, capabilityRevision: "1", requestConfiguration: {} };
const instruction = { id: "system", kind: "instruction", role: "system", authority: "system", trust: "trusted", lifecycle: { scope: "session" }, source: { type: "example", ref: "instruction" }, content: "Answer from the supplied context." };
const engine = createEngine({ scope, snapshot, items: [instruction], requiredItemIds: [], safetyMarginTokens: 64,
  countRequest: async () => ({ tokens: 1, accuracy: "estimated", counterRevision: "synthetic-example", allocation: "estimated", allocationValues: { instructionTokens: 1, messageTokens: 0, toolTokens: 0, overheadTokens: 0 } }),
  verifyCountCapability: async () => true, verifyModelTarget: async () => true,
  verifyAccess: async () => true, verifySnapshotBinding: async () => true,
  authorizeItem: createAllowListAuthorizer([instruction]),
});
const outcome = await engine.compile({ scope, snapshot, goal: "Explain the gate boundary.", model, systemInstructions: [], tools: [] }, { access, snapshotBinding });
if (!outcome.ok) throw new Error(outcome.error.code);
const gate = createSendGate(outcome, {
  // Host callback must re-check current authorization, snapshot and target before authorizing a dispatch attempt.
  verify: async (binding) => binding.authorizationRevision === access.authorizationRevision && binding.model.id === model.id,
});
const receipt = await gate.consume();
// This example stops before any network/provider call.
const attempt = gate.beginTransmission(receipt);
console.log(attempt.complete("completed"));
