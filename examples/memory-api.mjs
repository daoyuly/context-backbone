import { createMemoryEventStore } from "../src/memory/index.js";

const scope = { tenantId: "demo", sessionId: "session", branchId: "main" };
const access = { principalRef: "demo-user", authorizationRevision: "demo-1", scope, grantRefs: ["demo-events"] };
const memory = createMemoryEventStore({ scope, access, verifyAccess: async (candidate) => candidate.principalRef === "demo-user" });
const { revision } = await memory.store.append({ scope, expectedRevision: memory.genesisRevision, idempotencyKey: "write-1", events: [{ id: "event-1", type: "message", schemaRevision: "1", occurredAt: "2026-11-19T00:00:00Z", payload: { text: "Hello" } }] });
for await (const event of memory.reader.read({ scope, until: revision })) console.log(event);
