import type { AccessContext, CompileOutcome, ContextScope, EngineConfig, ModelTarget, SnapshotBinding, SnapshotRef } from "../core/index.js";

export declare class ContextError extends Error { readonly code: string; constructor(code: string); }
export interface ContextConfig extends Pick<EngineConfig, "safetyMarginTokens" | "tenancyMode" | "verifyAccess" | "verifySnapshotBinding" | "verifyModelTarget" | "verifyCountCapability" | "authorizeItem" | "clock"> {
  readonly countRequest: NonNullable<EngineConfig["countRequest"]>;
  readonly scope: ContextScope;
  readonly snapshot: SnapshotRef;
  readonly access: AccessContext;
  readonly model: ModelTarget;
  readonly snapshotTimeoutMs?: number;
  readonly verifyInitialSnapshot: (context: { readonly scope: ContextScope; readonly snapshot: SnapshotRef; readonly access: AccessContext }) => boolean | Promise<boolean>;
  readonly authorizeWrite: (message: Readonly<{ role: "user" | "assistant"; content: string }>, context: { readonly scope: ContextScope; readonly access: AccessContext; readonly revision: string }) => boolean | Promise<boolean>;
  readonly resolveSnapshotBinding: (context: { readonly scope: ContextScope; readonly snapshot: SnapshotRef; readonly access: AccessContext; readonly signal?: AbortSignal }) => SnapshotBinding | Promise<SnapshotBinding>;
}
export interface Context {
  readonly revision: string;
  add(message: { readonly role: "user" | "assistant"; readonly content: string }, options?: { readonly expectedRevision?: string }): Promise<{ readonly id: string; readonly revision: string }>;
  build(input: { readonly goal: string; readonly query?: string; readonly signal?: AbortSignal; readonly deadlineAt?: string; readonly tools?: readonly [] }): Promise<CompileOutcome>;
}
export declare function createContext(config: ContextConfig): Context;
