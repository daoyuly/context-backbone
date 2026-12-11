export type ResourceStatus = "reserved" | "settled" | "released" | "unknown";
export interface ResourceEntry {
  readonly id: string;
  readonly kind: string;
  readonly owner: "context" | "tenant" | "run";
  readonly reservationId: string;
  readonly status: ResourceStatus;
  readonly inputTokens: number | "unknown";
  readonly outputTokens: number | "unknown";
  readonly auxiliaryTokens: number | "unknown";
  readonly retrievalCalls: number;
  readonly plannerCalls: number;
  readonly reservedCost: number | "unknown";
  readonly actualInputTokens?: number | "unknown";
  readonly actualOutputTokens?: number | "unknown";
  readonly actualAuxiliaryTokens?: number | "unknown";
  readonly actualCost?: number | "unknown";
}
export interface ResourceLedger {
  readonly owner: "context" | "tenant" | "run";
  readonly reservationId: string;
  reserve(input?: { readonly kind?: string; readonly inputTokens?: number | "unknown"; readonly outputTokens?: number | "unknown"; readonly auxiliaryTokens?: number | "unknown"; readonly retrievalCalls?: number; readonly plannerCalls?: number; readonly reservedCost?: number | "unknown" }): { readonly id: string; readonly owner: ResourceLedger["owner"]; readonly reservationId: string; readonly status: "reserved" };
  settle(id: string, actual?: { readonly inputTokens?: number | "unknown"; readonly outputTokens?: number | "unknown"; readonly auxiliaryTokens?: number | "unknown"; readonly cost?: number | "unknown" }): ResourceEntry;
  release(id: string): ResourceEntry;
  markUnknown(id: string): ResourceEntry;
  snapshot(): { readonly owner: ResourceLedger["owner"]; readonly reservationId: string; readonly entries: readonly ResourceEntry[] };
  close(): { readonly owner: ResourceLedger["owner"]; readonly reservationId: string; readonly entries: readonly ResourceEntry[] };
}
export declare function createResourceLedger(options?: { readonly owner?: ResourceLedger["owner"]; readonly reservationId?: string }): ResourceLedger;
