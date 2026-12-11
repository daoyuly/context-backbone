import type { CompileOutcome, CompileResult, GoalBinding, JsonObject } from "../core/index.js";
export declare class DispatchGateError extends Error { readonly code: string; constructor(code: string); }
export interface SendGateAttempt { readonly attemptRef: string; readonly key: string; readonly binding: BoundDispatchBinding; readonly state: "authorized" | "transmitting" | "completed" | "failed" | "unknown" }
export interface SendGateService {
  claim(binding: BoundDispatchBinding): SendGateAttempt;
  transition(attempt: SendGateAttempt, state: "transmitting" | "completed" | "failed" | "unknown"): SendGateAttempt;
  get(binding: BoundDispatchBinding): SendGateAttempt | undefined;
  reconcile(binding: BoundDispatchBinding, state: "completed" | "failed"): SendGateAttempt;
}
export interface DispatchBinding {
  readonly runId: string;
  readonly outputDigest: string;
  readonly requestDigest: string;
  readonly accessDigest: string;
  readonly authorizationRevision: string;
  readonly snapshotBinding: JsonObject;
  readonly model: CompileResult["model"];
}
export interface SendReceipt { readonly status: "authorized"; readonly attemptRef: string; readonly binding: DispatchBinding }
export interface SendGate {
  readonly state: "pending" | "verifying" | "consumed" | "transmitting" | "terminal";
  readonly binding: DispatchBinding;
  consume(options?: { readonly signal?: AbortSignal; readonly deadlineAt?: string }): Promise<SendReceipt>;
  beginTransmission(receipt: SendReceipt): { complete(outcome?: "completed" | "failed" | "unknown"): { readonly attemptRef: string; readonly state: "terminal"; readonly outcome: "completed" | "failed" | "unknown" } };
}
export interface BoundDispatchBinding extends DispatchBinding {
  readonly endpoint: string;
  readonly method: string;
  readonly adapterRevision: string;
  readonly payloadDigest: string;
  readonly payloadBytes: number;
  readonly goalBinding: Extract<GoalBinding, { readonly mode: "verified" }>;
}
export interface BoundDispatchInput {
  readonly endpoint: string;
  readonly method?: string;
  readonly adapterRevision: string;
  /** Exact serialized UTF-8 request body. It is fixed at dispatcher creation and cannot be replaced after verification. */
  readonly body: string;
  readonly verify: (binding: BoundDispatchBinding, context: { readonly result: CompileResult; readonly body: string; readonly signal: AbortSignal; readonly deadlineAt?: string }) => boolean | Promise<boolean>;
  /** Trusted transport. It must send the supplied body unchanged and must not retry automatically. */
  readonly transport: (request: { readonly endpoint: string; readonly method: string; readonly body: string; readonly payloadDigest: string; readonly adapterRevision: string; readonly signal: AbortSignal; readonly deadlineAt?: string }) => unknown | Promise<unknown>;
  /** Optional process-shared single-attempt registry. Use a durable host service for production. */
  readonly gateService?: SendGateService;
  readonly clock?: () => number;
  readonly verificationTimeoutMs?: number;
  readonly transmissionTimeoutMs?: number;
}
export type BoundDispatchResult =
  | { readonly status: "completed"; readonly attemptRef: string; readonly binding: BoundDispatchBinding; readonly response: unknown }
  | { readonly status: "unknown"; readonly attemptRef: string; readonly binding: BoundDispatchBinding; readonly errorCode: string };
export interface BoundDispatcher {
  readonly state: "pending" | "verifying" | "transmitting" | "terminal";
  readonly binding: BoundDispatchBinding;
  /** One attempt only. Validation failures before transport reject without calling transport; once transport starts, failures report unknown and are never retried. */
  dispatch(options?: { readonly signal?: AbortSignal; readonly deadlineAt?: string }): Promise<BoundDispatchResult>;
}
export declare function createSendGate(outcome: Extract<CompileOutcome, { readonly ok: true }>, options: {
  readonly verify: (binding: DispatchBinding, context: { readonly signal?: AbortSignal; readonly deadlineAt?: string }) => boolean | Promise<boolean>;
  readonly clock?: () => number;
  readonly verificationTimeoutMs?: number;
}): SendGate;
/**
 * Bind one sealed compile outcome with verified goal provenance to one immutable provider request body and a single trusted dispatch attempt.
 * This does not prove that the adapter mapped the compile result correctly or constrain other network paths.
 */
export declare function createBoundDispatcher(outcome: Extract<CompileOutcome, { readonly ok: true }>, options: BoundDispatchInput): BoundDispatcher;
export declare function createSendGateService(): SendGateService;
