import { createHash } from "node:crypto";

const PLAN_SCHEMA_VERSION = "context-plan/v1";
const DEFAULT_LIMITS = Object.freeze({ maxCandidates: 512, maxCatalogBytes: 65536, maxActions: 2, maxIdsPerAction: 256, maxSerializedBytes: 32768 });

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

function hasOnlyDataProperties(value, allowed, exact = false) {
  const keys = Reflect.ownKeys(value);
  if (keys.some((key) => typeof key !== "string" || !allowed.includes(key)) || (exact && keys.length !== allowed.length)) return false;
  return keys.every((key) => {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    return descriptor && "value" in descriptor && descriptor.enumerable;
  });
}

function isDenseArray(value, maximum = Number.MAX_SAFE_INTEGER) {
  if (!Array.isArray(value) || value.length > maximum || Object.getPrototypeOf(value) !== Array.prototype) return false;
  const keys = Reflect.ownKeys(value);
  if (keys.length !== value.length + 1 || keys[keys.length - 1] !== "length") return false;
  for (let index = 0; index < value.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor || !("value" in descriptor) || !descriptor.enumerable) return false;
  }
  return true;
}

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (isRecord(value)) return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

function digest(value) {
  return createHash("sha256").update(canonical(value)).digest("hex");
}

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function fail(reasonCode) {
  const error = new Error(reasonCode);
  error.name = "ContextPlanError";
  error.code = "PlanRejected";
  error.reasonCode = reasonCode;
  return error;
}

function assertIdList(ids, maximum, reason = "InvalidPlanIds") {
  if (!isDenseArray(ids, maximum)) throw fail(reason);
  for (const id of ids) if (typeof id !== "string" || !id || Buffer.byteLength(id, "utf8") > 256) throw fail(reason);
  if (new Set(ids).size !== ids.length) throw fail("DuplicatePlanId");
}

/** Build a plan binding from runtime-owned, fixed inputs. Planner output is never trusted to supply it. */
export function createContextPlanBinding({ buildInput, programRevision, capabilityCatalog, policyRevision, plannerProfileRevision, promptTemplateRevision }) {
  for (const [name, value] of Object.entries({ programRevision, policyRevision, plannerProfileRevision, promptTemplateRevision })) {
    if (typeof value !== "string" || !value) throw new TypeError(`${name} must be a non-empty string`);
  }
  if (!Array.isArray(capabilityCatalog)) throw new TypeError("capabilityCatalog must be an array");
  return Object.freeze({
    planSchemaVersion: PLAN_SCHEMA_VERSION,
    buildInputDigest: digest(buildInput),
    programRevision,
    capabilityCatalogDigest: digest(capabilityCatalog),
    policyRevision,
    plannerProfileRevision,
    promptTemplateRevision,
  });
}

/** Validate a planner proposal against runtime-owned catalog and binding values. */
export function validateContextPlan(proposal, { binding, candidateIds, requiredIds = [], limits = {} }) {
  if (!isRecord(limits) || !hasOnlyDataProperties(limits, Object.keys(DEFAULT_LIMITS))) throw fail("InvalidPlanLimits");
  const bounds = { ...DEFAULT_LIMITS };
  for (const key of Object.keys(DEFAULT_LIMITS)) {
    if (limits[key] !== undefined) {
      if (!Number.isSafeInteger(limits[key]) || limits[key] <= 0) throw fail("InvalidPlanLimits");
      bounds[key] = Math.min(bounds[key], limits[key]);
    }
  }
  if (!isRecord(proposal) || !hasOnlyDataProperties(proposal, ["decisions"], true) || !Array.isArray(proposal.decisions)) throw fail("InvalidPlanShape");
  if (proposal.decisions.length > bounds.maxActions) throw fail("PlanLimitExceeded");
  if (!isDenseArray(proposal.decisions, bounds.maxActions)) throw fail("InvalidPlanShape");
  if (!isRecord(binding) || !hasOnlyDataProperties(binding, ["planSchemaVersion", "buildInputDigest", "programRevision", "capabilityCatalogDigest", "policyRevision", "plannerProfileRevision", "promptTemplateRevision"], true)
    || binding.planSchemaVersion !== PLAN_SCHEMA_VERSION) throw fail("PlanBindingMismatch");
  for (const key of ["buildInputDigest", "programRevision", "capabilityCatalogDigest", "policyRevision", "plannerProfileRevision", "promptTemplateRevision"]) {
    if (typeof binding[key] !== "string" || !binding[key]) throw fail("PlanBindingMismatch");
  }
  if (!Array.isArray(candidateIds) || candidateIds.length > bounds.maxCandidates) throw fail("PlanLimitExceeded");
  assertIdList(candidateIds, bounds.maxCandidates, "InvalidCandidateCatalog");
  assertIdList(requiredIds, bounds.maxIdsPerAction, "InvalidRequiredIds");
  const available = new Set(candidateIds);
  if (requiredIds.some((id) => !available.has(id))) throw fail("RequiredCandidateMissing");
  if (proposal.decisions.length === 0 || proposal.decisions.length > bounds.maxActions) throw fail("PlanLimitExceeded");

  let selected;
  let order;
  const seenKinds = new Set();
  for (const action of proposal.decisions) {
    if (!isRecord(action) || !hasOnlyDataProperties(action, ["kind", "target", "ids", "candidateIds", "order"]) || !["select", "rank"].includes(action.kind) || seenKinds.has(action.kind)) throw fail("InvalidPlanAction");
    seenKinds.add(action.kind);
    if (action.kind === "select") {
      if (Object.keys(action).some((key) => !["kind", "target", "ids"].includes(key)) || action.target !== "candidate") throw fail("InvalidPlanAction");
      assertIdList(action.ids, bounds.maxIdsPerAction);
      if (action.ids.some((id) => !available.has(id))) throw fail("UnknownCandidateId");
      selected = action.ids;
    } else {
      if (Object.keys(action).some((key) => !["kind", "candidateIds", "order"].includes(key))) throw fail("InvalidPlanAction");
      assertIdList(action.candidateIds, bounds.maxIdsPerAction);
      assertIdList(action.order, bounds.maxIdsPerAction);
      if (action.candidateIds.some((id) => !available.has(id)) || action.order.some((id) => !available.has(id))) throw fail("UnknownCandidateId");
      if (action.order.length !== action.candidateIds.length || action.order.some((id) => !action.candidateIds.includes(id))) throw fail("InvalidRankOrder");
      order = action.order;
    }
  }
  if (!selected) throw fail("SelectActionRequired");
  if (requiredIds.some((id) => !selected.includes(id))) throw fail("RequiredCandidateRemoved");
  if (order && (order.length !== selected.length || order.some((id) => !selected.includes(id)))) throw fail("InvalidRankOrder");
  const plan = { schemaVersion: PLAN_SCHEMA_VERSION, binding: { ...binding }, decisions: proposal.decisions.map((action) => ({ ...action, ...(action.ids ? { ids: [...action.ids] } : {}), ...(action.order ? { order: [...action.order] } : {}), ...(action.candidateIds ? { candidateIds: [...action.candidateIds] } : {}) })) };
  if (Buffer.byteLength(canonical(plan), "utf8") > bounds.maxSerializedBytes) throw fail("PlanLimitExceeded");
  return deepFreeze({ ...plan, selectedIds: [...(order ?? selected)], digest: digest(plan) });
}

export const CONTEXT_PLAN_SCHEMA_VERSION = PLAN_SCHEMA_VERSION;
