import type { AccessContext, ContextScope, SourceRef } from "../core/index.js";

export type SemanticProjectionErrorCode = "InvalidInput" | "InvalidConfiguration" | "InvalidScope" | "ScopeDenied" | "InvalidProjection" | "ProjectionTooLarge" | "CatalogTooLarge" | "InvalidQuery" | "InvalidLimit" | "InvalidFilter" | "InvalidDeadline" | "Cancelled" | "DeadlineExceeded" | "SearchTimeout" | "AuthorizationTimeout" | "AuthorizationUnavailable" | "ProjectionDenied" | "SnapshotConflict" | "ResultTooLarge";
export declare class SemanticProjectionError extends Error { constructor(code: SemanticProjectionErrorCode); readonly code: SemanticProjectionErrorCode }
export type SemanticProjectionKind = "message" | "memory" | "knowledge" | "summary" | "topic" | string;
export interface SemanticProjectionLifecycle { readonly createdAt: string; readonly expiresAt?: string; readonly deleted: boolean }
export interface SemanticProjection {
  readonly projectionId: string;
  readonly recordRef: SourceRef;
  readonly recordRevision: string;
  readonly projectionRevision: string;
  readonly scope: ContextScope;
  readonly scopePartition: string;
  readonly kind: SemanticProjectionKind;
  readonly searchText: string;
  readonly topicHints?: readonly string[];
  readonly lifecycle: SemanticProjectionLifecycle;
  readonly lastActiveAt?: string;
}
export interface ProjectionSnapshotRef { readonly readerId: string; readonly indexRevision: string; readonly readerInstanceId: string; readonly consistency: "fixed" }
export interface SemanticSearchResult { readonly candidates: readonly SemanticProjection[]; readonly projectionSnapshot: ProjectionSnapshotRef; readonly searchProfileRevision: string; readonly observedAt: string; readonly completeness: "complete" | "truncated" }
export interface SemanticSearchInput { readonly query: string; readonly scope: ContextScope; readonly limit: number; readonly filters?: { readonly kind?: string; readonly topicHint?: string }; readonly snapshot?: ProjectionSnapshotRef }
export interface SemanticReadOptions { readonly signal?: AbortSignal; readonly deadlineAt?: string }
export interface SemanticCandidateReader { search(input: SemanticSearchInput, options?: SemanticReadOptions): Promise<SemanticSearchResult> }
export interface SemanticReaderLimits { readonly maxProjections?: number; readonly maxCatalogBytes?: number; readonly maxLimit?: number; readonly maxQueryBytes?: number; readonly maxProjectionBytes?: number; readonly maxResultBytes?: number }
export interface MemorySemanticCandidateReaderConfig {
  readonly scope: ContextScope;
  readonly access: AccessContext;
  readonly verifyAccess: (access: AccessContext, context: { readonly scope: ContextScope; readonly operation: "read"; readonly signal?: AbortSignal; readonly deadlineAt?: string }) => boolean | Promise<boolean>;
  readonly verifyProjection: (projection: SemanticProjection, context: { readonly scope: ContextScope; readonly access: AccessContext; readonly signal?: AbortSignal; readonly deadlineAt?: string }) => boolean | Promise<boolean>;
  readonly projections: readonly SemanticProjection[];
  readonly readerId?: string;
  readonly indexRevision?: string;
  readonly clock?: () => Date;
  readonly tenancyMode?: "single-tenant" | "multi-tenant";
  readonly limits?: SemanticReaderLimits;
  readonly verifyTimeoutMs?: number;
  readonly searchTimeoutMs?: number;
}
export interface MemorySemanticCandidateReaderHandle { readonly readerId: string; readonly indexRevision: string; readonly capabilities: { readonly durability: "process"; readonly consistency: "fixed"; readonly search: "lexical-recency"; readonly writer: false }; readonly reader: SemanticCandidateReader; readonly search: SemanticCandidateReader["search"] }
export declare function createMemorySemanticCandidateReader(config: MemorySemanticCandidateReaderConfig): MemorySemanticCandidateReaderHandle;
