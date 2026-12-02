import type { CompileOutcome } from "../core/index.js";

export type ObservationProjectionErrorCode = "InvalidInput" | "InvalidOutcome" | "UnsupportedOutcome" | "InvalidRunRef" | "InvalidElapsedTime";
export declare class ObservationProjectionError extends Error { constructor(code: ObservationProjectionErrorCode); readonly code: ObservationProjectionErrorCode }
export interface CompileCompletedEvent {
  readonly eventId: string;
  readonly runRef: string;
  readonly sequence: 1;
  readonly type: "compile.completed";
  readonly elapsedMs: number;
  readonly outputMessages: number;
  readonly inputTokens: number;
  readonly reproducibility: "replayable" | "partial";
}
export interface CompileCompletedProjectionOptions { readonly runRef: string; readonly elapsedMs: number }
export declare function projectCompileCompleted(outcome: Extract<CompileOutcome, { readonly ok: true }>, options: CompileCompletedProjectionOptions): CompileCompletedEvent;
