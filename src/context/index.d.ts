import type { AccessContext, CompileError, CompileResult, ContextScope, EngineConfig, GoalEnvelope, ModelTarget, SnapshotBinding, SnapshotRef } from "../core/index.js";

export declare class ContextError extends Error { readonly code: string; constructor(code: string); }
export interface ContextConfig extends Pick<EngineConfig, "safetyMarginTokens" | "tenancyMode" | "verifyAccess" | "verifySnapshotBinding" | "verifyModelTarget" | "verifyCountCapability" | "authorizeItem" | "clock"> {
  readonly goalMode?: "compat" | "strict";
  readonly verifyGoal?: NonNullable<EngineConfig["verifyGoal"]>;
  readonly countRequest: NonNullable<EngineConfig["countRequest"]>;
  readonly scope: ContextScope;
  readonly snapshot: SnapshotRef;
  readonly access: AccessContext;
  readonly model: ModelTarget;
  readonly snapshotTimeoutMs?: number;
  readonly verifyInitialSnapshot: (context: { readonly scope: ContextScope; readonly snapshot: SnapshotRef; readonly access: AccessContext }) => boolean | Promise<boolean>;
  readonly authorizeWrite: (message: Readonly<{ role: "user" | "assistant"; content: string }>, context: { readonly scope: ContextScope; readonly access: AccessContext; readonly revision: string }) => boolean | Promise<boolean>;
  readonly resolveSnapshotBinding: (context: { readonly scope: ContextScope; readonly snapshot: SnapshotRef; readonly access: AccessContext; readonly signal?: AbortSignal }) => SnapshotBinding | Promise<SnapshotBinding>;
  /** Optional host supplied semantic selector. It receives only this build's candidate text and runtime binding. */
  readonly planner?: ContextPlannerCapability;
  readonly plannerMode?: "propose" | "required";
  readonly programRevision?: string;
  readonly plannerProfileRevision?: string;
  readonly promptTemplateRevision?: string;
  /** Fields disclosed to the Planner. Defaults to id/kind/role. Add content explicitly. */
  readonly plannerCandidateFields?: readonly ("id" | "kind" | "role" | "content")[];
  readonly plannerLimits?: ContextPlanLimits;
  /** Trusted host policy that declares per-build must-keep material IDs. */
  readonly resolveRequiredItemIds?: (context: { readonly scope: ContextScope; readonly snapshot: SnapshotRef; readonly access: AccessContext; readonly candidateIds: readonly string[]; readonly signal?: AbortSignal }) => readonly string[] | Promise<readonly string[]>;
}
export interface ContextPlannerCandidate { readonly id: string; readonly kind?: string; readonly role?: string; readonly content?: string }
export interface ContextPlanBinding { readonly planSchemaVersion: "context-plan/v1"; readonly buildInputDigest: string; readonly programRevision: string; readonly capabilityCatalogDigest: string; readonly policyRevision: string; readonly plannerProfileRevision: string; readonly promptTemplateRevision: string }
export type ContextPlanProposal = { readonly decisions: readonly ({ readonly kind: "select"; readonly target: "candidate"; readonly ids: readonly string[] } | { readonly kind: "rank"; readonly candidateIds: readonly string[]; readonly order: readonly string[] })[] };
export interface ContextPlanLimits { readonly maxCandidates?: number; readonly maxCatalogBytes?: number; readonly maxActions?: number; readonly maxIdsPerAction?: number; readonly maxSerializedBytes?: number }
export interface ContextPlannerCapability {
  /** The host adapter must cap raw provider bytes before parsing; the runtime then enforces IR action and reference limits. */
  (input: { readonly goal: string; readonly query?: string; readonly candidates: readonly ContextPlannerCandidate[]; readonly binding: ContextPlanBinding }, options: { readonly signal?: AbortSignal; readonly deadlineAt?: string }): ContextPlanProposal | Promise<ContextPlanProposal>;
}
export interface ContextPlanReport { readonly status: "planned" | "fallback"; readonly schemaVersion: "context-plan/v1"; readonly planDigest?: string; readonly reasonCode?: string; readonly binding: ContextPlanBinding }
export type ContextBuildOutcome = { readonly ok: true; readonly result: CompileResult & { readonly planner?: ContextPlanReport } } | { readonly ok: false; readonly error: CompileError };
export interface Context {
  readonly revision: string;
  add(message: { readonly role: "user" | "assistant"; readonly content: string }, options?: { readonly expectedRevision?: string }): Promise<{ readonly id: string; readonly revision: string }>;
  /** May reject with ContextError for preflight, policy, planner, or snapshot failures. */
  build(input: { readonly goal: string | GoalEnvelope; readonly query?: string; readonly signal?: AbortSignal; readonly deadlineAt?: string; readonly tools?: readonly [] }): Promise<ContextBuildOutcome>;
}
export declare function createContext(config: ContextConfig): Context;
