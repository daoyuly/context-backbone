import { createContext } from "../src/context/index.js";

const scope = { tenantId: "demo", sessionId: "session", branchId: "main" };
const snapshot = { eventRevision: "initial", stateRevision: "state", policyRevision: "policy-v1" };
const access = { principalRef: "demo", authorizationRevision: "auth-v1", scope, grantRefs: [] };
const model = { provider: "demo", api: "chat", id: "model", modelRevision: "1", endpointRef: "demo", endpointRevision: "1", contextWindow: 4096, reservedOutputTokens: 128, capabilityRevision: "1", requestConfiguration: {} };
const context = createContext({
  scope, snapshot, access, model, safetyMarginTokens: 128,
  countRequest: async () => ({ tokens: 1, accuracy: "exact", counterRevision: "example-v1", allocation: "measured", allocationValues: { instructionTokens: 0, messageTokens: 1, toolTokens: 0, overheadTokens: 0 } }),
  verifyCountCapability: async () => true,
  verifyInitialSnapshot: async () => true,
  authorizeWrite: async () => true,
  resolveSnapshotBinding: async ({ scope: currentScope, snapshot: currentSnapshot }) => ({ scope: currentScope, snapshot: currentSnapshot, consistency: { kind: "nonAtomic", reasonCode: "example" } }),
  verifyAccess: async () => true,
  verifySnapshotBinding: async () => true,
  verifyModelTarget: async () => true,
  authorizeItem: async (item) => ({ allowed: true, sourceVerified: true, permittedAuthority: item.authority, trust: item.trust }),
  plannerProfileRevision: "example-selector-v1",
  promptTemplateRevision: "example-prompt-v1",
  // A deterministic local stand-in. A real host adapter owns provider choice and outbound data policy.
  planner: async ({ candidates, goal }) => ({ decisions: [{ kind: "select", target: "candidate", ids: candidates.filter(({ content }) => content.toLowerCase().includes(goal.toLowerCase())).map(({ id }) => id) }] }),
  plannerCandidateFields: ["id", "kind", "role", "content"],
});

await context.add({ role: "user", content: "The project stores context materials." });
await context.add({ role: "assistant", content: "Unrelated note about another topic." });
const outcome = await context.build({ goal: "context" });
if (!outcome.ok) throw new Error(outcome.error.code);
console.log(JSON.stringify({ planner: outcome.result.planner, messages: outcome.result.messages }, null, 2));
