import { createHash, randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { isSealedCompileResult } from "../internal/sealed-result.js";

const receiptOwners = new WeakMap();

/** Shared in-process attempt registry. Production callers should back this with a durable service. */
export function createSendGateService() {
  const attempts = new Map();
  const keyFor = (binding) => `${binding.runId}:${binding.outputDigest}:${binding.payloadDigest}`;
  const get = (binding) => attempts.get(keyFor(binding));
  const transition = (attempt, state) => {
    const current = attempt && attempts.get(attempt.key);
    if (!current || current.attemptRef !== attempt.attemptRef) throw new DispatchGateError("UnknownDispatchAttempt");
    const allowed = current.state === "authorized" ? ["transmitting", "failed"] : current.state === "transmitting" ? ["completed", "failed", "unknown"] : [];
    if (!allowed.includes(state)) throw new DispatchGateError("InvalidAttemptTransition");
    const next = Object.freeze({ ...current, state });
    attempts.set(current.key, next);
    return next;
  };
  return Object.freeze({
    claim(binding) {
      const key = keyFor(binding);
      const existing = attempts.get(key);
      if (existing && existing.state !== "failed") throw new DispatchGateError("DispatchAlreadyClaimed");
      const attempt = Object.freeze({ attemptRef: randomUUID(), key, binding, state: "authorized" });
      attempts.set(key, attempt);
      return attempt;
    },
    transition,
    get,
    reconcile(binding, state) {
      const current = get(binding);
      if (!current || current.state !== "unknown") throw new DispatchGateError("DispatchReconciliationRequired");
      if (!["completed", "failed"].includes(state)) throw new DispatchGateError("InvalidReconciliationOutcome");
      const next = Object.freeze({ ...current, state });
      attempts.set(current.key, next);
      return next;
    },
  });
}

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

function validateBoundRequest({ endpoint, method, adapterRevision, body }) {
  if (typeof endpoint !== "string" || endpoint.length > 4096) throw new DispatchGateError("InvalidEndpoint");
  let parsed;
  try { parsed = new URL(endpoint); } catch { throw new DispatchGateError("InvalidEndpoint"); }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.search || parsed.hash) throw new DispatchGateError("InvalidEndpoint");
  if (typeof method !== "string" || !/^[A-Z]{3,10}$/.test(method)) throw new DispatchGateError("InvalidMethod");
  if (typeof adapterRevision !== "string" || !adapterRevision || adapterRevision.length > 256) throw new DispatchGateError("InvalidAdapterRevision");
  if (typeof body !== "string" || Buffer.byteLength(body, "utf8") > 10 * 1024 * 1024) throw new DispatchGateError("InvalidRequestBody");
  return Object.freeze({ endpoint, method, adapterRevision, body, bodyDigest: createHash("sha256").update(Buffer.from(body, "utf8")).digest("hex"), bodyBytes: Buffer.byteLength(body, "utf8") });
}

function boundRequestBinding(result, request) {
  if (!result.manifest.goalBinding || result.manifest.goalBinding.mode !== "verified") throw new DispatchGateError("VerifiedGoalBindingRequired");
  const compile = buildBinding(result);
  return freeze({
    ...compile,
    goalBinding: structuredClone(result.manifest.goalBinding),
    endpoint: request.endpoint,
    method: request.method,
    adapterRevision: request.adapterRevision,
    payloadDigest: request.bodyDigest,
    payloadBytes: request.bodyBytes,
  });
}

/**
 * Create a single-use dispatcher for one sealed compile outcome and one exact UTF-8 request body.
 * The caller must be a trusted adapter: this function cannot prove that the body is correctly
 * derived from the compile result or control network paths outside the supplied transport.
 */
export function createBoundDispatcher(outcome, {
  endpoint,
  method = "POST",
  adapterRevision,
  body,
  verify,
  transport,
  gateService,
  clock = () => Date.now(),
  verificationTimeoutMs = 30000,
  transmissionTimeoutMs = 60000,
} = {}) {
  if (!outcome || outcome.ok !== true || !isSealedCompileResult(outcome.result)) throw new DispatchGateError("UnsealedCompileResult");
  if (typeof verify !== "function") throw new TypeError("verify is required");
  if (typeof transport !== "function") throw new TypeError("transport is required");
  if (typeof clock !== "function") throw new TypeError("clock must be a function");
  for (const [name, value] of Object.entries({ verificationTimeoutMs, transmissionTimeoutMs })) {
    if (!Number.isSafeInteger(value) || value <= 0 || value > 2147483647) throw new TypeError(`${name} must be a positive integer`);
  }
  const request = validateBoundRequest({ endpoint, method, adapterRevision, body });
  const binding = boundRequestBinding(outcome.result, request);
  if (gateService !== undefined && (!gateService || typeof gateService.claim !== "function" || typeof gateService.transition !== "function")) throw new TypeError("gateService must be a send gate service");
  let state = "pending";

  return Object.freeze({
    get state() { return state; },
    get binding() { return binding; },
    async dispatch(options = {}) {
      if (state !== "pending") throw new DispatchGateError(state === "verifying" ? "AlreadyVerifying" : "AlreadyDispatched");
      const { signal, deadlineAt } = options;
      const deadline = parseDeadline(deadlineAt);
      checkSignal(signal, deadline, clock);
      state = "verifying";
      const verificationController = new AbortController();
      const verificationTimeoutAt = performance.now() + verificationTimeoutMs;
      let verificationTimer;
      let abortHandler;
      try {
        const verifyDelay = Math.min(verificationTimeoutMs, deadline - clock());
        if (verifyDelay <= 0) throw new DispatchGateError("DeadlineExceeded");
        const approved = await new Promise((resolve, reject) => {
          let settled = false;
          const finish = (fn, value) => {
            if (settled) return;
            settled = true;
            clearTimeout(verificationTimer);
            signal?.removeEventListener("abort", abortHandler);
            fn(value);
            verificationController.abort();
          };
          abortHandler = () => finish(reject, new DispatchGateError("Cancelled"));
          signal?.addEventListener("abort", abortHandler, { once: true });
          verificationTimer = setTimeout(() => finish(reject, new DispatchGateError(deadline <= clock() ? "DeadlineExceeded" : "VerificationTimeout")), verifyDelay);
          Promise.resolve().then(() => {
            if (settled) return;
            checkSignal(signal, deadline, clock);
            if (performance.now() >= verificationTimeoutAt) throw new DispatchGateError("VerificationTimeout");
            return verify(binding, Object.freeze({ result: outcome.result, body: request.body, signal: verificationController.signal, deadlineAt }));
          }).then((value) => {
            try {
              checkSignal(signal, deadline, clock);
              if (performance.now() >= verificationTimeoutAt) throw new DispatchGateError("VerificationTimeout");
              finish(resolve, value);
            }
            catch (error) { finish(reject, error); }
          }, (error) => finish(reject, error instanceof DispatchGateError ? error : new DispatchGateError("DispatchVerificationFailed")));
        });
        checkSignal(signal, deadline, clock);
        if (performance.now() >= verificationTimeoutAt) throw new DispatchGateError("VerificationTimeout");
        if (approved !== true) throw new DispatchGateError("DispatchVerificationDenied");
      } catch (error) {
        state = "terminal";
        if (error instanceof DispatchGateError) throw error;
        throw new DispatchGateError("DispatchVerificationFailed");
      } finally {
        clearTimeout(verificationTimer);
        signal?.removeEventListener("abort", abortHandler);
        if (!verificationController.signal.aborted) verificationController.abort();
      }

      // The transition occurs before calling the transport. From this point any interruption
      // has an unknown delivery outcome; this API never retries automatically.
      try { checkSignal(signal, deadline, clock); }
      catch (error) { state = "terminal"; throw error; }
      const remaining = Math.min(transmissionTimeoutMs, deadline - clock());
      if (remaining <= 0) {
        state = "terminal";
        throw new DispatchGateError("DeadlineExceeded");
      }
      let sharedAttempt;
      try { sharedAttempt = gateService?.claim(binding); }
      catch (error) { state = "terminal"; throw error; }
      const attemptRef = sharedAttempt?.attemptRef ?? randomUUID();
      if (sharedAttempt) gateService.transition(sharedAttempt, "transmitting");
      state = "transmitting";
      const transportController = new AbortController();
      let timer;
      let onAbort;
      let transportStarted = false;
      let transportCompleted = false;
      const transmissionTimeoutAt = performance.now() + transmissionTimeoutMs;
      try {
        const response = await new Promise((resolve, reject) => {
          let settled = false;
          const finish = (fn, value) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            signal?.removeEventListener("abort", onAbort);
            fn(value);
            if (fn === reject) transportController.abort();
          };
          onAbort = () => finish(reject, new DispatchGateError("Cancelled"));
          signal?.addEventListener("abort", onAbort, { once: true });
          timer = setTimeout(() => finish(reject, new DispatchGateError(deadline <= clock() ? "DeadlineExceeded" : "TransmissionTimeout")), remaining);
          Promise.resolve().then(() => {
            if (settled) return;
            checkSignal(signal, deadline, clock);
            if (performance.now() >= transmissionTimeoutAt) throw new DispatchGateError("TransmissionTimeout");
            transportStarted = true;
            return transport(Object.freeze({
              endpoint: request.endpoint,
              method: request.method,
              body: request.body,
              payloadDigest: request.bodyDigest,
              adapterRevision: request.adapterRevision,
              signal: transportController.signal,
              deadlineAt,
            }));
          }).then((value) => {
            if (settled) return;
            try {
              checkSignal(signal, deadline, clock);
              if (performance.now() >= transmissionTimeoutAt) throw new DispatchGateError("TransmissionTimeout");
              finish(resolve, value);
            } catch (error) { finish(reject, error); }
          }, (error) => finish(reject, error instanceof DispatchGateError ? error : new DispatchGateError("TransmissionFailed")));
        });
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        transportCompleted = true;
        state = "terminal";
        if (sharedAttempt) gateService.transition(sharedAttempt, "completed");
        return Object.freeze({ status: "completed", attemptRef, binding, response });
      } catch (error) {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        if (!transportStarted) {
          state = "terminal";
          if (sharedAttempt) gateService.transition(sharedAttempt, "failed");
          throw error instanceof DispatchGateError ? error : new DispatchGateError("Cancelled");
        }
        state = "terminal";
        if (sharedAttempt) gateService.transition(sharedAttempt, "unknown");
        return Object.freeze({ status: "unknown", attemptRef, binding, errorCode: error instanceof DispatchGateError ? error.code : "TransmissionFailed" });
      } finally {
        if (!transportCompleted && !transportController.signal.aborted) transportController.abort();
      }
    },
  });
}
