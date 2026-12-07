import { createMemorySemanticCandidateReader } from "../src/semantic/index.js";

const scope = { tenantId: "demo", sessionId: "session", branchId: "main" };
const access = { principalRef: "demo-reader", authorizationRevision: "auth-v1", scope, grantRefs: [] };
const reader = createMemorySemanticCandidateReader({
  scope,
  access,
  readerId: "demo-memory-reader",
  indexRevision: "demo-index-v1",
  projections: [
    { projectionId: "event-1", recordRef: { type: "event", ref: "event-1", revision: "r1" }, recordRevision: "r1", projectionRevision: "p1", scope, scopePartition: "host-derived-partition", kind: "message", searchText: "User prefers short answers with clear examples.", topicHints: ["response-style"], lifecycle: { createdAt: "2026-12-01T00:00:00.000Z", deleted: false }, lastActiveAt: "2026-12-02T00:00:00.000Z" },
    { projectionId: "memory-2", recordRef: { type: "memory", ref: "memory-2", revision: "r4" }, recordRevision: "r4", projectionRevision: "p4", scope, scopePartition: "host-derived-partition", kind: "memory", searchText: "Project uses a deterministic context compilation pipeline.", topicHints: ["architecture"], lifecycle: { createdAt: "2026-11-29T00:00:00.000Z", deleted: false }, lastActiveAt: "2026-12-01T00:00:00.000Z" },
  ],
  verifyAccess: async (currentAccess, context) => currentAccess.authorizationRevision === "auth-v1" && context.scope.sessionId === "session",
  verifyProjection: async (projection, context) => projection.scope.tenantId === context.scope.tenantId && projection.scope.branchId === context.scope.branchId,
});

const result = await reader.search({ query: "short answers examples", scope, limit: 5 });
console.log(JSON.stringify(result, null, 2));
