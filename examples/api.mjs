import { createAllowListAuthorizer, createEngine } from "../src/core/index.js";

const scope = { tenantId: "demo", sessionId: "session-1", branchId: "main" };
const snapshot = { eventRevision: "event-1", stateRevision: "state-1", policyRevision: "policy-1" };
const access = { principalRef: "developer", authorizationRevision: "auth-1", scope, grantRefs: ["demo-read"] };
const model = { provider: "demo", api: "chat", id: "demo-model", modelRevision: "1", endpointRef: "demo-endpoint", endpointRevision: "1", contextWindow: 2048, reservedOutputTokens: 256, capabilityRevision: "demo-cap-1", requestConfiguration: {} };
const systemItem = { id: "system", kind: "instruction", role: "system", authority: "system", trust: "trusted", lifecycle: { scope: "session" }, content: "Answer using the supplied context.", source: { type: "example", ref: "system" } };

const context = createEngine({
  scope,
  snapshot,
  requiredItemIds: ["system"],
  safetyMarginTokens: 256,
  countRequest: async () => ({ tokens: 20, accuracy: "estimated", allocation: "estimated", counterRevision: "example-only", allocationValues: { instructionTokens: 5, messageTokens: 10, toolTokens: 0, overheadTokens: 5 } }),
  verifyCountCapability: async () => true,
  verifyModelTarget: async (candidate) => candidate.id === "demo-model",
  verifyAccess: async (candidate) => candidate.principalRef === "developer" && candidate.authorizationRevision === "auth-1",
  verifySnapshotBinding: async (candidate) => candidate.consistency.kind === "atomic" && candidate.consistency.boundaryRef === "demo-boundary",
  authorizeItem: createAllowListAuthorizer([systemItem]),
  items: [systemItem],
});

const outcome = await context.compile({
  scope,
  snapshot,
  goal: "Explain the compile boundary.",
  model,
  systemInstructions: [],
  tools: [],
}, {
  access,
  snapshotBinding: { scope, snapshot, consistency: { kind: "atomic", boundaryRef: "demo-boundary" } },
});

if (!outcome.ok) throw new Error(`${outcome.error.code}: ${outcome.error.reasonCode}`);
console.log(JSON.stringify({ messages: outcome.result.messages, budget: outcome.result.budget, outputDigest: outcome.result.manifest.outputDigest }, null, 2));
// The host must perform its own send gate before passing this sealed view to a provider.
