import { pathToFileURL } from "node:url";
import { createMemoryEventStore } from "../src/memory/index.js";
import { loadSnapshot } from "../src/snapshot/index.js";
import { createEngine } from "../src/core/index.js";

// Demonstration adapters only: production hosts must supply real authorization,
// snapshot binding, provenance, model capability, and token counting services.
export async function runIntegrationExample({ denySource = false, denyCompileAccess = false, denyItem = false, onPhase = () => {} } = {}) {
  const scope = { tenantId: "demo", sessionId: "session", branchId: "main" };
  const access = { principalRef: "demo-user", authorizationRevision: "auth-1", scope, grantRefs: ["events-read"] };
  const memory = createMemoryEventStore({ scope, access, verifyAccess: (_access, { operation }) => { onPhase(`memory:${operation}`); return true; } });
  const event = (id, text) => ({ id, type: "message", schemaRevision: "1", occurredAt: "2026-11-19T00:00:00Z", payload: { text } });
  const first = await memory.store.append({ scope, expectedRevision: memory.genesisRevision, idempotencyKey: "first", events: [event("first", "Hello at the snapshot")] });
  const snapshot = { eventRevision: first.revision, stateRevision: "state-1", policyRevision: "policy-1" };
  const binding = { scope, snapshot, consistency: { kind: "nonAtomic", reasonCode: "example-only" } };
  await memory.store.append({ scope, expectedRevision: first.revision, idempotencyKey: "later", events: [event("later", "Not in the snapshot")] });

  const verifyBinding = candidate => candidate.snapshot.eventRevision === first.revision && candidate.consistency.reasonCode === "example-only";
  const items = await loadSnapshot({
    reader: memory.reader, scope, snapshot, access, snapshotBinding: binding,
    verifyAccess: () => { onPhase("snapshot:access"); return true; },
    verifySnapshotBinding: verifyBinding,
    verifyEventSource: candidate => {
      onPhase("snapshot:source");
      return !denySource && candidate.id === "first" && candidate.revision === first.revision && candidate.source.type === "memory-event" && candidate.source.ref === candidate.id && candidate.source.revision === candidate.revision;
    },
    mapEvent: candidate => {
      if (candidate.type !== "message" || candidate.schemaRevision !== "1" || typeof candidate.payload.text !== "string") throw new Error("Unsupported event schema");
      return { id: candidate.id, kind: "message", role: "user", content: candidate.payload.text, source: candidate.source, authority: "user", trust: "untrusted", lifecycle: { scope: "session" } };
    },
  });
  const model = { provider: "demo", api: "chat", id: "demo-model", modelRevision: "1", endpointRef: "demo-endpoint", endpointRevision: "1", contextWindow: 2048, reservedOutputTokens: 256, capabilityRevision: "demo-cap-1", requestConfiguration: {} };
  const engine = createEngine({
    scope, snapshot, items, requiredItemIds: ["first"], safetyMarginTokens: 256,
    verifyAccess: () => { onPhase("compile:access"); return !denyCompileAccess; },
    verifySnapshotBinding: verifyBinding,
    verifyModelTarget: candidate => candidate.id === model.id,
    authorizeItem: item => {
      onPhase("compile:item");
      return !denyItem && item.id === "first" && item.source.ref === "first" && item.source.revision === first.revision
        ? { allowed: true, sourceVerified: true, permittedAuthority: "user", trust: "untrusted" }
        : { allowed: false };
    },
    countRequest: () => ({ tokens: 20, accuracy: "estimated", allocation: "estimated", counterRevision: "example-only", allocationValues: { instructionTokens: 0, messageTokens: 15, toolTokens: 0, overheadTokens: 5 } }),
    verifyCountCapability: () => true,
  });
  return engine.compile({ scope, snapshot, goal: "Use the fixed snapshot", model, systemInstructions: [], tools: [] }, { access, snapshotBinding: binding });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const outcome = await runIntegrationExample();
  if (!outcome.ok) throw new Error(`${outcome.error.code}: ${outcome.error.reasonCode}`);
  console.log(JSON.stringify({ messages: outcome.result.messages, snapshot: outcome.result.snapshot }, null, 2));
  // A successful compile is not a provider send authorization.
}
