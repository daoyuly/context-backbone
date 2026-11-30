import { createContext } from "../src/context/index.js";

const scope = { tenantId: "demo", sessionId: "session", branchId: "main" };
const snapshot = { eventRevision: "initial", stateRevision: "state", policyRevision: "policy" };
const access = { principalRef: "demo", authorizationRevision: "auth", scope, grantRefs: [] };
const model = { provider: "demo", api: "chat", id: "model", modelRevision: "1", endpointRef: "demo", endpointRevision: "1", contextWindow: 4096, reservedOutputTokens: 128, capabilityRevision: "1", requestConfiguration: {} };
const context = createContext({ scope, snapshot, access, model, safetyMarginTokens: 128,
  // Synthetic counter for this local example, not a provider tokenizer.
  countRequest: async () => ({ tokens: 1, accuracy: "exact", counterRevision: "synthetic-example-v1", allocation: "measured", allocationValues: { instructionTokens: 0, messageTokens: 1, toolTokens: 0, overheadTokens: 0 } }),
  verifyCountCapability: async ({ count }) => count.counterRevision === "synthetic-example-v1",
  verifyInitialSnapshot: async () => true,
  authorizeWrite: async () => true,
  resolveSnapshotBinding: async ({ scope: currentScope, snapshot: currentSnapshot }) => ({ scope: currentScope, snapshot: currentSnapshot, consistency: { kind: "nonAtomic", reasonCode: "example" } }),
  verifyAccess: async () => true, verifySnapshotBinding: async () => true, verifyModelTarget: async () => true,
  authorizeItem: async (item) => ({ allowed: true, sourceVerified: true, permittedAuthority: item.authority, trust: item.trust }),
});

await context.add({ role: "user", content: "Explain the project." });
const outcome = await context.build({ goal: "Answer the user." });
if (!outcome.ok) throw new Error(outcome.error.code);
console.log(JSON.stringify(outcome.result.messages, null, 2));
