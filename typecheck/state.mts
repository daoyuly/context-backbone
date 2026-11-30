import type { MemoryStateStoreConfig, StateSnapshot, StateStore, TaskState } from "../src/state/index.js";

const initialState: TaskState = { kind: "authoritative", schemaRevision: "1", data: { status: "open" } };
declare const config: MemoryStateStoreConfig;
declare const snapshot: StateSnapshot;
const validConfig: MemoryStateStoreConfig = {
  ...config,
  initialState,
  source: { type: "memory-state", ref: "task" },
  verifyAccess: async (_access, context) => context.operation === "load" || context.operation === "save",
};
declare const store: StateStore;
const saveInput: Parameters<StateStore["save"]>[0] = { scope: snapshot.scope, state: snapshot.state, expectedRevision: snapshot.revision };
// @ts-expect-error State saves require an expected revision.
const invalidSaveInput: Parameters<StateStore["save"]>[0] = { scope: snapshot.scope, state: snapshot.state };
void [validConfig, saveInput, invalidSaveInput, store];
