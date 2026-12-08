export type JsonValue = null | boolean | number | string | readonly JsonValue[] | JsonObject;
export interface JsonObject { readonly [key: string]: JsonValue }
export interface ContextScope { readonly tenantId?: string; readonly sessionId: string; readonly branchId: string; readonly taskId?: string }
export interface SnapshotRef { readonly eventRevision: string; readonly stateRevision: string; readonly policyRevision: string }
export type SnapshotConsistency = { readonly kind: "atomic"; readonly boundaryRef: string } | { readonly kind: "coordinated"; readonly proofRef: string } | { readonly kind: "nonAtomic"; readonly reasonCode: string };
export interface SnapshotBinding { readonly scope: ContextScope; readonly snapshot: SnapshotRef; readonly consistency: SnapshotConsistency }
export interface AccessContext { readonly principalRef: string; readonly authorizationRevision: string; readonly scope: ContextScope; readonly grantRefs: readonly string[] }
export interface ModelTarget { readonly provider: string; readonly api: string; readonly id: string; readonly modelRevision: string; readonly endpointRef: string; readonly endpointRevision: string; readonly contextWindow: number; readonly reservedOutputTokens: number; readonly capabilityRevision: string; readonly requestConfiguration: JsonObject }
export interface ToolDefinition { readonly name: string; readonly description: string; readonly inputSchema: JsonObject; readonly schemaRevision: string }
export type InstructionAuthority = "system" | "developer" | "user" | "data";
export interface SourceRef { readonly type: string; readonly ref: string; readonly revision?: string; readonly observedAt?: string }
/** The current prototype renders text only and accepts session lifecycles only. */
export interface ContextItem { readonly id: string; readonly kind: "instruction" | "message" | "state" | "evidence" | "summary"; readonly role?: "system" | "developer" | "user" | "assistant" | "tool"; readonly content: string | { readonly text: string }; readonly source: SourceRef; readonly authority: InstructionAuthority; readonly trust: "trusted" | "untrusted"; readonly lifecycle: { readonly scope: string; readonly expiresAt?: string }; readonly priority?: number; readonly required?: boolean; readonly metadata?: JsonObject; readonly [key: string]: unknown }
export interface GoalEnvelope { readonly text: string; readonly source: Omit<SourceRef, "revision"> & { readonly revision: string }; readonly scope: ContextScope; readonly turnRef?: string; readonly policyRevision?: string }
export interface CompileRequest { readonly scope: ContextScope; readonly snapshot: SnapshotRef; readonly goal: string | GoalEnvelope; readonly phase?: string; readonly step?: string; readonly model: ModelTarget; readonly systemInstructions: readonly ContextItem[]; readonly tools: readonly ToolDefinition[]; readonly query?: string }
export interface TrustedCompileRequest extends Omit<CompileRequest, "goal"> { readonly goal: GoalEnvelope }
export interface CompileOptions { readonly access: AccessContext; readonly snapshotBinding: SnapshotBinding; readonly signal?: AbortSignal; readonly deadlineAt?: string }
export type CompileErrorCode = "InvalidRequest" | "ConfigurationError" | "SnapshotUnavailable" | "SnapshotConflict" | "AuthorizationDenied" | "LifecycleViolation" | "RequiredItemViolation" | "BudgetExceeded" | "ProtocolViolation" | "HookFailed" | "StageFailed" | "DependencyFailed" | "Cancelled" | "DeadlineExceeded";
export interface TextBlock { readonly type: "text"; readonly text: string }
export interface ModelMessage { readonly id: string; readonly itemIds: readonly string[]; readonly role: "system" | "developer" | "user" | "assistant"; readonly content: readonly TextBlock[] }
export interface PluginRef { readonly id: string; readonly version: string }
export interface ProvenanceRecord { readonly id: string; readonly runId: string; readonly itemId: string; readonly source: SourceRef; readonly decision: "included" | "excluded" | "transformed"; readonly stage: string; readonly reasonCode: string; readonly inputItemIds: readonly string[]; readonly parentRecordIds: readonly string[]; readonly outputMessageIds: readonly string[]; readonly plugin?: PluginRef }
export interface Diagnostic { readonly code: string; readonly severity: "info" | "warning" | "error"; readonly stage: string; readonly relatedIds: readonly string[]; readonly reasonCode: string; readonly plugin?: PluginRef }
export interface BudgetAllocation { readonly instructionTokens: number; readonly messageTokens: number; readonly toolTokens: number; readonly overheadTokens: number }
export interface BudgetReport extends BudgetAllocation { readonly inputTokens: number; readonly contextWindow: number; readonly reservedOutputTokens: number; readonly safetyMarginTokens: number; readonly accuracy: "exact" | "estimated"; readonly allocation: "measured" | "estimated"; readonly counterRevision: string }
export interface InputBinding { readonly canonicalizationRevision: string; readonly requestDigest: string; readonly accessDigest: string }
export type GoalBinding = { readonly mode: "compat-unverified"; readonly goalDigest: string } | { readonly mode: "verified"; readonly source: GoalEnvelope["source"]; readonly scope: ContextScope; readonly turnRef?: string; readonly policyRevision?: string; readonly bindingRef: string; readonly resolverRevision: string; readonly sourceDigest: string };
export interface RunManifest { readonly runId: string; readonly startedAt: string; readonly scope: ContextScope; readonly snapshotBinding: SnapshotBinding; readonly authorizationRevision: string; readonly inputBinding: InputBinding; readonly goalBinding: GoalBinding; readonly outputDigest: string; readonly configurationRevision: string; readonly pipelineRevision: string; readonly plugins: readonly PluginRef[]; readonly externalInputs: readonly SourceRef[] }
export interface CompileError { readonly code: CompileErrorCode; readonly runId: string; readonly stage: string; readonly reasonCode: string; readonly retryable: boolean; readonly diagnostics: readonly Diagnostic[] }
export interface CompileResult { readonly messages: readonly ModelMessage[]; readonly tools: readonly ToolDefinition[]; readonly model: ModelTarget; readonly provenance: readonly ProvenanceRecord[]; readonly budget: BudgetReport; readonly diagnostics: readonly Diagnostic[]; readonly snapshot: SnapshotRef; readonly reproducibility: "partial"; readonly manifest: RunManifest }
export type CompileOutcome = { readonly ok: true; readonly result: CompileResult } | { readonly ok: false; readonly error: CompileError };
export interface TokenCount { readonly tokens: number; readonly accuracy: "exact" | "estimated"; readonly counterRevision: string; readonly allocation: "measured" | "estimated"; readonly allocationValues: BudgetAllocation }
export type AuthorizationDecision = { readonly allowed: true; readonly sourceVerified: true; readonly permittedAuthority: InstructionAuthority; readonly trust: "trusted" | "untrusted" } | { readonly allowed: false; readonly reasonCode?: string };
export interface EngineConfig {
  readonly goalMode?: "compat" | "strict";
  readonly verifyGoal?: (goal: GoalEnvelope, context: { readonly scope: ContextScope; readonly access: AccessContext; readonly snapshot: SnapshotRef; readonly signal?: AbortSignal; readonly deadlineAt?: string }) => { readonly verified: true; readonly bindingRef: string; readonly resolverRevision: string } | { readonly verified: false } | Promise<{ readonly verified: true; readonly bindingRef: string; readonly resolverRevision: string } | { readonly verified: false }>;
  readonly items?: readonly ContextItem[];
  readonly context?: MemoryContext;
  readonly scope: ContextScope;
  readonly snapshot: SnapshotRef;
  readonly requiredItemIds: readonly string[];
  readonly safetyMarginTokens: number;
  readonly allowExperimentalEstimate?: boolean;
  readonly tenancyMode?: "multi-tenant" | "single-tenant";
  readonly verifyAccess: (access: AccessContext, context: { readonly scope: ContextScope; readonly signal?: AbortSignal }) => Promise<boolean> | boolean;
  readonly verifySnapshotBinding: (binding: SnapshotBinding, context: { readonly scope: ContextScope; readonly snapshot: SnapshotRef; readonly signal?: AbortSignal }) => Promise<boolean> | boolean;
  readonly verifyModelTarget: (model: ModelTarget, context: { readonly scope: ContextScope; readonly access: AccessContext; readonly signal?: AbortSignal }) => Promise<boolean> | boolean;
  readonly verifyCountCapability: (input: { readonly request: { readonly model: ModelTarget; readonly messages: readonly ModelMessage[]; readonly tools: readonly ToolDefinition[] }; readonly count: TokenCount }, context: { readonly scope: ContextScope; readonly access: AccessContext; readonly signal?: AbortSignal; readonly deadlineAt?: string }) => Promise<boolean> | boolean;
  readonly clock?: () => Date;
  readonly configurationRevision?: string;
  readonly pipelineRevision?: string;
  readonly authorizeItem: (item: ContextItem, context: { readonly operation: "finalize"; readonly runId: string; readonly scope: ContextScope; readonly access: AccessContext; readonly signal?: AbortSignal }) => Promise<AuthorizationDecision> | AuthorizationDecision;
  readonly countRequest?: (input: { readonly model: ModelTarget; readonly messages: readonly ModelMessage[]; readonly tools: readonly ToolDefinition[] }, options: { readonly signal?: AbortSignal; readonly deadlineAt?: string }) => Promise<TokenCount> | TokenCount;
}
export interface MemoryContext { add(item: ContextItem): string; list(): readonly ContextItem[]; snapshot(): ContextItem[] }
export declare class CompileFailure extends Error { constructor(code: CompileErrorCode, reasonCode: string, stage?: string, retryable?: boolean); readonly code: CompileErrorCode; readonly reasonCode: string; readonly stage: string; readonly retryable: boolean }
export declare const COMPILE_ERROR_CODES: readonly CompileErrorCode[];
export declare function createMemoryContext(items?: readonly ContextItem[]): MemoryContext;
export declare function createEngine(config: EngineConfig): { readonly context: MemoryContext; compile(request: CompileRequest, options: CompileOptions): Promise<CompileOutcome> };
export declare function createAllowListAuthorizer(allowedItems: Iterable<ContextItem>): EngineConfig["authorizeItem"];
