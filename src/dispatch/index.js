import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { isSealedCompileResult } from "../internal/sealed-result.js";

const receiptOwners = new WeakMap();

function freeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

function parseDeadline(deadlineAt) {
  if (deadlineAt === undefined) return Infinity;
  if (typeof deadlineAt !== "string") throw new DispatchGateError("InvalidDeadline");
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(deadlineAt)) throw new DispatchGateError("InvalidDeadline");
  const timestamp = Date.parse(deadlineAt);
  if (!Number.isFinite(timestamp)) throw new DispatchGateError("InvalidDeadline");
  const parts = /^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})/.exec(deadlineAt);
  const [year, month, day, hour, minute, second] = parts.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day || hour > 23 || minute > 59 || second > 59) throw new DispatchGateError("InvalidDeadline");
  return timestamp;
}

function checkSignal(signal, deadlineAt, now) {
  if (signal !== undefined && !(signal instanceof AbortSignal)) throw new DispatchGateError("InvalidSignal");
  if (signal?.aborted) throw new DispatchGateError("Cancelled");
  if (deadlineAt <= now()) throw new DispatchGateError("DeadlineExceeded");
}

function runWithDeadline(action, { signal, deadlineAt, clock, timeoutMs }) {
  const deadline = parseDeadline(deadlineAt);
  const timeoutAt = performance.now() + timeoutMs;
  const delay = Math.min(timeoutMs, deadline - clock());
  checkSignal(signal, deadline, clock);
  if (delay <= 0) throw new DispatchGateError("DeadlineExceeded");
  return new Promise((resolve, reject) => {
    let settled = false;
    const controller = new AbortController();
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      fn(value);
      controller.abort();
    };
    const checkTerminal = () => {
      checkSignal(signal, deadline, clock);
      if (performance.now() >= timeoutAt) throw new DispatchGateError("VerificationTimeout");
    };
    const timer = setTimeout(() => finish(reject, new DispatchGateError(deadline <= clock() ? "DeadlineExceeded" : "VerificationTimeout")), delay);
    const abort = () => finish(reject, new DispatchGateError("Cancelled"));
    signal?.addEventListener("abort", abort, { once: true });
    Promise.resolve().then(() => {
      if (settled) return;
      checkTerminal();
      return action(controller.signal);
    }).then((value) => {
      if (settled) return;
      try {
        checkTerminal();
        finish(resolve, { value, checkTerminal });
      } catch (error) {
        finish(reject, error);
      }
    }, (error) => finish(reject, error));
  });
}

export class DispatchGateError extends Error {
  constructor(code) {
    super(code);
    this.name = "DispatchGateError";
    this.code = code;
  }
}

function buildBinding(result) {
  const manifest = result.manifest;
  return freeze({
    runId: manifest.runId,
    outputDigest: manifest.outputDigest,
    requestDigest: manifest.inputBinding.requestDigest,
    accessDigest: manifest.inputBinding.accessDigest,
    authorizationRevision: manifest.authorizationRevision,
    snapshotBinding: structuredClone(manifest.snapshotBinding),
    model: structuredClone(result.model),
  });
}

/**
 * Create a one-shot authorization receipt for a sealed compile result.
 * This does not call a provider and does not itself authorize network delivery.
 */
export function createSendGate(outcome, { verify, clock = () => Date.now(), verificationTimeoutMs = 30000 } = {}) {
  if (!outcome || outcome.ok !== true || !isSealedCompileResult(outcome.result)) throw new DispatchGateError("UnsealedCompileResult");
  if (typeof verify !== "function") throw new TypeError("verify is required");
  if (typeof clock !== "function") throw new TypeError("clock must be a function");
  if (!Number.isSafeInteger(verificationTimeoutMs) || verificationTimeoutMs <= 0 || verificationTimeoutMs > 2147483647) throw new TypeError("verificationTimeoutMs must be a positive integer");
  const binding = buildBinding(outcome.result);
  const gateToken = Object.freeze({});
  let state = "pending";
  let attemptRef;
  return Object.freeze({
    get state() { return state; },
    get binding() { return binding; },
    async consume(options = {}) {
      if (state !== "pending") throw new DispatchGateError(state === "verifying" ? "AlreadyVerifying" : "AlreadyConsumed");
      const { signal, deadlineAt } = options;
      const deadline = parseDeadline(deadlineAt);
      checkSignal(signal, deadline, clock);
      state = "verifying";
      try {
        const { value: approved, checkTerminal } = await runWithDeadline((verificationSignal) => verify(binding, { signal: verificationSignal, deadlineAt }), { signal, deadlineAt, clock, timeoutMs: verificationTimeoutMs });
        checkTerminal();
        if (approved !== true) throw new DispatchGateError("DispatchVerificationDenied");
        attemptRef = randomUUID();
        state = "consumed";
        const receipt = freeze({ status: "authorized", attemptRef, binding });
        receiptOwners.set(receipt, { gate: gateToken, state: "authorized" });
        return receipt;
      } catch (error) {
        state = "pending";
        if (error instanceof DispatchGateError) throw error;
        throw new DispatchGateError("DispatchVerificationFailed");
      }
    },
    beginTransmission(receipt) {
      const owner = receipt && typeof receipt === "object" ? receiptOwners.get(receipt) : undefined;
      if (!owner || owner.gate !== gateToken || owner.state !== "authorized") throw new DispatchGateError("InvalidOrConsumedReceipt");
      owner.state = "transmitting";
      state = "transmitting";
      let terminal = false;
      return Object.freeze({
        complete(outcome = "completed") {
          if (terminal) throw new DispatchGateError("AttemptAlreadyTerminal");
          if (!["completed", "failed", "unknown"].includes(outcome)) throw new DispatchGateError("InvalidAttemptOutcome");
          terminal = true;
          owner.state = "terminal";
          state = "terminal";
          return Object.freeze({ attemptRef, state: "terminal", outcome });
        },
      });
    },
  });
}
