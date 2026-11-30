import { createMemoryStateStore } from "../src/state/index.js";

const scope = { tenantId: "demo", sessionId: "session", branchId: "main" };
const store = createMemoryStateStore({
  scope, access: { scope, principalRef: "demo-user", authorizationRevision: "demo", grantRefs: [] },
  initialState: { kind: "authoritative", schemaRevision: "1", data: { status: "open" } },
  source: { type: "memory-state", ref: "demo-task" },
  verifyAccess: () => true, // Demonstration only, not production authorization.
});
const { revision } = await store.store.save({ scope, expectedRevision: store.initialRevision, state: { kind: "eventDerived", schemaRevision: "1", data: { status: "updated" }, appliedEventCursor: "demo-event", reducerRevision: "demo-reducer" } });
console.log(await store.reader.load(scope, revision));
