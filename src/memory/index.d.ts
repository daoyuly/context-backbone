import type { AccessContext, ContextScope, JsonObject, SourceRef } from "../core/index.js";

export type MemoryPortErrorCode = "InvalidInput" | "InvalidScope" | "InvalidConfiguration" | "InvalidEvent" | "InvalidDeadline" | "Cancelled" | "DeadlineExceeded" | "ScopeDenied" | "AuthorizationUnavailable" | "UnknownRevision" | "InconsistentSnapshot" | "IdempotencyConflict" | "VersionConflict" | "EventConflict";
export declare class MemoryPortError extends Error { constructor(code: MemoryPortErrorCode); readonly code: MemoryPortErrorCode }
export interface EventToAppend { readonly id: string; readonly type: string; readonly schemaRevision: string; readonly occurredAt: string; readonly payload: JsonObject }
export interface StoredEvent extends EventToAppend { readonly scope: ContextScope; readonly revision: string; readonly source: SourceRef }
export interface PortCallOptions { readonly signal?: AbortSignal; readonly deadlineAt?: string }
export interface EventReadInput { readonly scope: ContextScope; readonly after?: string; readonly until?: string }
export interface EventAppendInput { readonly scope: ContextScope; readonly events: readonly EventToAppend[]; readonly expectedRevision: string; readonly idempotencyKey: string }
export interface EventReader { read(input: EventReadInput, options?: PortCallOptions): AsyncIterable<StoredEvent> }
export interface EventStore extends EventReader { append(input: EventAppendInput, options?: PortCallOptions): Promise<{ readonly revision: string }> }
export interface MemoryEventStoreConfig { readonly scope: ContextScope; readonly access: AccessContext; readonly tenancyMode?: "single-tenant" | "multi-tenant"; readonly verifyAccess: (access: AccessContext, context: { readonly scope: ContextScope; readonly operation: "read" | "append"; readonly signal?: AbortSignal }) => boolean | Promise<boolean> }
export interface MemoryEventStoreHandle { readonly genesisRevision: string; readonly capabilities: { readonly branches: "isolated-only"; readonly durability: "process"; readonly idempotencyRetention: "process-lifetime"; readonly historicalReads: true }; readonly reader: EventReader; readonly store: EventStore }
export declare function createMemoryEventStore(config: MemoryEventStoreConfig): MemoryEventStoreHandle;
