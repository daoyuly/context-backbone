import { loadSnapshot } from "../src/snapshot/index.js";

const scope = { sessionId: "session-1", branchId: "main" };
const snapshot = { eventRevision: "rev-1", stateRevision: "state-1", policyRevision: "policy-1" };
const access = { principalRef: "user-1", authorizationRevision: "auth-1", scope, grantRefs: ["grant-1"] };
const snapshotBinding = { scope, snapshot, consistency: { kind: "nonAtomic", reasonCode: "example" } };
const event = { id: "event-1", type: "message", schemaRevision: "1", occurredAt: "2026-01-01T00:00:00Z", payload: { text: "Hello" }, scope, revision: "rev-1", source: { type: "event", ref: "event-1", revision: "rev-1" } };
const items = await loadSnapshot({
  scope, snapshot, access, snapshotBinding,
  reader: { async *read() { yield event; } },
  verifyAccess: () => true,
  verifySnapshotBinding: () => true,
  verifyEventSource: e => e.source.ref === e.id && e.source.revision === e.revision,
  mapEvent: e => {
    if (e.type !== "message" || e.schemaRevision !== "1" || typeof e.payload.text !== "string") throw new Error("Unknown schema");
    return { id: e.id, kind: "message", role: "user", content: e.payload.text, authority: "user", trust: "untrusted", lifecycle: { scope: "session" } };
  },
});
console.log(items);
