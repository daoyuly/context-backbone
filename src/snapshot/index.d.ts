import type { AccessContext, ContextItem, ContextScope, SnapshotBinding, SnapshotRef } from "../core/index.js";
import type { EventReadInput, PortCallOptions, StoredEvent } from "../memory/index.js";

export type SnapshotLoadErrorCode = "InvalidInput" | "InvalidDeadline" | "Cancelled" | "DeadlineExceeded" | "AuthorizationDenied" | "SnapshotConflict" | "InvalidEventStream" | "InvalidEvent" | "InvalidEventSource" | "DependencyFailed";
export declare class SnapshotLoadError extends Error { constructor(code: SnapshotLoadErrorCode); readonly code: SnapshotLoadErrorCode }
export interface SnapshotLoadContext { readonly scope: ContextScope; readonly snapshot: SnapshotRef; readonly access: AccessContext; readonly signal: AbortSignal; readonly deadlineAt?: string }
export interface SnapshotEventReader { read(input: EventReadInput, options?: PortCallOptions): AsyncIterable<StoredEvent> | Promise<AsyncIterable<StoredEvent>> }
export type MappedSnapshotItem = Pick<ContextItem, "id" | "kind" | "content" | "authority" | "trust" | "lifecycle"> & { readonly role?: ContextItem["role"]; readonly priority?: number; readonly required?: boolean; readonly metadata?: ContextItem["metadata"]; readonly source?: ContextItem["source"]; readonly [key: string]: unknown };
export interface SnapshotLoadOptions {
  readonly reader: SnapshotEventReader;
  readonly scope: ContextScope;
  readonly snapshot: SnapshotRef;
  readonly access: AccessContext;
  readonly snapshotBinding: SnapshotBinding;
  readonly signal?: AbortSignal;
  readonly deadlineAt?: string;
  readonly verifyAccess: (access: AccessContext, context: SnapshotLoadContext) => boolean | Promise<boolean>;
  readonly verifySnapshotBinding: (binding: SnapshotBinding, context: SnapshotLoadContext) => boolean | Promise<boolean>;
  readonly verifyEventSource: (event: StoredEvent, context: SnapshotLoadContext) => boolean | Promise<boolean>;
  /** Validate the event schema and return an item; its source is always replaced by the read event's source. */
  readonly mapEvent: (event: StoredEvent, context: SnapshotLoadContext) => MappedSnapshotItem | Promise<MappedSnapshotItem>;
}
export declare function loadSnapshot(options: SnapshotLoadOptions): Promise<readonly ContextItem[]>;
