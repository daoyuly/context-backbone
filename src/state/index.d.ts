import type { AccessContext, ContextScope, JsonObject, SourceRef } from "../core/index.js";
import type { PortCallOptions } from "../memory/index.js";

export type StatePortErrorCode = "InvalidInput" | "InvalidScope" | "InvalidConfiguration" | "InvalidState" | "InvalidDeadline" | "Cancelled" | "DeadlineExceeded" | "ScopeDenied" | "AuthorizationUnavailable" | "UnknownRevision" | "VersionConflict";
export declare class StatePortError extends Error { constructor(code: StatePortErrorCode); readonly code: StatePortErrorCode }
export type TaskState = { readonly kind: "authoritative"; readonly schemaRevision: string; readonly data: JsonObject } | { readonly kind: "eventDerived"; readonly schemaRevision: string; readonly data: JsonObject; readonly appliedEventCursor: string; readonly reducerRevision: string };
export interface StateSnapshot { readonly scope: ContextScope; readonly revision: string; readonly source: SourceRef; readonly state: TaskState }
export interface StateReader { load(scope: ContextScope, revision: string, options?: PortCallOptions): Promise<StateSnapshot> }
export interface StateStore extends StateReader { save(input: { readonly scope: ContextScope; readonly state: TaskState; readonly expectedRevision: string }, options?: PortCallOptions): Promise<{ readonly revision: string }> }
export interface MemoryStateStoreConfig { readonly scope: ContextScope; readonly access: AccessContext; readonly initialState: TaskState; readonly source: Pick<SourceRef, "type" | "ref">; readonly tenancyMode?: "single-tenant" | "multi-tenant"; readonly verifyAccess: (access: AccessContext, context: { readonly scope: ContextScope; readonly operation: "load" | "save"; readonly signal?: AbortSignal; readonly deadlineAt?: string }) => boolean | Promise<boolean> }
export interface MemoryStateStoreHandle { readonly initialRevision: string; readonly capabilities: { readonly durability: "instance"; readonly historicalReads: true; readonly idempotentSave: false; readonly crossPortAtomicity: false }; readonly reader: StateReader; readonly store: StateStore }
export declare function createMemoryStateStore(config: MemoryStateStoreConfig): MemoryStateStoreHandle;
