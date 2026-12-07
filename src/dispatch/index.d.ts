import type { CompileOutcome, CompileResult, JsonObject } from "../core/index.js";
export declare class DispatchGateError extends Error { readonly code: string; constructor(code: string); }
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
export declare function createSendGate(outcome: Extract<CompileOutcome, { readonly ok: true }>, options: {
  readonly verify: (binding: DispatchBinding, context: { readonly signal?: AbortSignal; readonly deadlineAt?: string }) => boolean | Promise<boolean>;
  readonly clock?: () => number;
  readonly verificationTimeoutMs?: number;
}): SendGate;
