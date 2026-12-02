import { randomUUID } from "node:crypto";

export class ObservationProjectionError extends Error {
  constructor(code) { super(code); this.name = "ObservationProjectionError"; this.code = code; }
}

const fail = code => { throw new ObservationProjectionError(code); };
const opaqueRef = value => typeof value === "string" && /^[A-Za-z0-9._:-]{1,128}$/.test(value);

function fields(value, allowed, errorCode = "InvalidInput", rejectUnknown = true) {
  if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail(errorCode);
  const output = Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== "string" || (rejectUnknown && !allowed.includes(key)) || !descriptor?.enumerable || !("value" in descriptor)) fail(errorCode);
    output[key] = descriptor.value;
  }
  return output;
}

function denseLength(value) {
  if (!Array.isArray(value)) fail("InvalidOutcome");
  for (let index = 0; index < value.length; index++) {
    if (!Object.hasOwn(value, index)) fail("InvalidOutcome");
  }
  return value.length;
}

/** Structurally project only allowlisted aggregate fields from a successful compile outcome. */
export function projectCompileCompleted(outcome, options) {
  const outcomeFields = fields(outcome, ["ok", "result", "error"], "InvalidOutcome");
  if (outcomeFields.ok !== true) fail("UnsupportedOutcome");
  const result = fields(outcomeFields.result, ["messages", "budget", "reproducibility", "manifest", "tools", "model", "provenance", "diagnostics", "snapshot"], "InvalidOutcome");
  const budget = fields(result.budget, ["inputTokens", "accuracy"], "InvalidOutcome", false);
  const config = fields(options, ["runRef", "elapsedMs"]);
  if (Object.keys(config).length !== 2 || !opaqueRef(config.runRef)) fail("InvalidRunRef");
  if (!Number.isSafeInteger(config.elapsedMs) || config.elapsedMs < 0) fail("InvalidElapsedTime");
  if (!Number.isSafeInteger(budget.inputTokens) || budget.inputTokens < 0 || !["exact", "estimated"].includes(budget.accuracy)) fail("InvalidOutcome");
  if (!["replayable", "partial"].includes(result.reproducibility)) fail("InvalidOutcome");
  return Object.freeze({
    eventId: randomUUID(),
    runRef: config.runRef,
    sequence: 1,
    type: "compile.completed",
    elapsedMs: config.elapsedMs,
    outputMessages: denseLength(result.messages),
    inputTokens: budget.inputTokens,
    reproducibility: result.reproducibility,
  });
}
