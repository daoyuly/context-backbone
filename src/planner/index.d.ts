import type { ContextPlanBinding, ContextPlanLimits, ContextPlanProposal } from "../context/index.js";
export declare const CONTEXT_PLAN_SCHEMA_VERSION: "context-plan/v1";
export interface BoundContextPlan {
  readonly schemaVersion: "context-plan/v1";
  readonly binding: ContextPlanBinding;
  readonly decisions: ContextPlanProposal["decisions"];
  readonly selectedIds: readonly string[];
  readonly digest: string;
}
export declare function createContextPlanBinding(input: {
  readonly buildInput: unknown;
  readonly programRevision: string;
  readonly capabilityCatalog: readonly unknown[];
  readonly policyRevision: string;
  readonly plannerProfileRevision: string;
  readonly promptTemplateRevision: string;
}): ContextPlanBinding;
export declare function validateContextPlan(proposal: ContextPlanProposal, input: {
  readonly binding: ContextPlanBinding;
  readonly candidateIds: readonly string[];
  readonly requiredIds?: readonly string[];
  readonly limits?: ContextPlanLimits;
}): BoundContextPlan;
