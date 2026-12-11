import { randomUUID } from "node:crypto";

function freeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

function nonNegative(value, name) {
  if (value === "unknown") return value;
  if (!Number.isSafeInteger(value) || value < 0) throw new TypeError(`${name} must be a non-negative integer or unknown`);
  return value;
}

function nonNegativeCost(value, name) {
  if (value === "unknown") return value;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new TypeError(`${name} must be a non-negative finite number or unknown`);
  return value;
}

/**
 * In-process resource ledger for one build/dispatch owner.
 * It is intentionally separate from sealed CompileResult because provider usage
 * and delivery outcome are only known after compilation.
 */
export function createResourceLedger({ owner = "run", reservationId = randomUUID() } = {}) {
  if (!["context", "tenant", "run"].includes(owner) || typeof reservationId !== "string" || !reservationId) throw new TypeError("invalid resource ledger identity");
  const entries = new Map();
  let closed = false;

  function reserve(input = {}) {
    if (closed) throw new Error("ResourceLedgerClosed");
    const entry = {
      id: randomUUID(),
      kind: typeof input.kind === "string" && input.kind ? input.kind : "build",
      inputTokens: nonNegative(input.inputTokens ?? 0, "inputTokens"),
      outputTokens: nonNegative(input.outputTokens ?? 0, "outputTokens"),
      auxiliaryTokens: nonNegative(input.auxiliaryTokens ?? 0, "auxiliaryTokens"),
      retrievalCalls: nonNegative(input.retrievalCalls ?? 0, "retrievalCalls"),
      plannerCalls: nonNegative(input.plannerCalls ?? 0, "plannerCalls"),
      reservedCost: input.reservedCost === undefined ? "unknown" : nonNegativeCost(input.reservedCost, "reservedCost"),
      status: "reserved",
    };
    entries.set(entry.id, entry);
    return Object.freeze({ id: entry.id, owner, reservationId, status: entry.status });
  }

  function update(id, status, actual = {}) {
    const entry = entries.get(id);
    if (!entry) throw new Error("UnknownResourceReservation");
    if (entry.status !== "reserved") throw new Error("ResourceReservationSettled");
    if (!["settled", "released", "unknown"].includes(status)) throw new TypeError("invalid resource status");
    entry.status = status;
    if (status === "settled") {
      entry.actualInputTokens = nonNegative(actual.inputTokens ?? entry.inputTokens, "actual inputTokens");
      entry.actualOutputTokens = nonNegative(actual.outputTokens ?? entry.outputTokens, "actual outputTokens");
      entry.actualAuxiliaryTokens = nonNegative(actual.auxiliaryTokens ?? entry.auxiliaryTokens, "actual auxiliaryTokens");
      entry.actualCost = actual.cost === undefined ? "unknown" : nonNegativeCost(actual.cost, "actual cost");
    } else if (status === "unknown") {
      entry.actualInputTokens = "unknown";
      entry.actualOutputTokens = "unknown";
      entry.actualAuxiliaryTokens = "unknown";
      entry.actualCost = "unknown";
    }
    return snapshotEntry(entry);
  }

  function snapshotEntry(entry) {
    return freeze({
      id: entry.id, kind: entry.kind, owner, reservationId, status: entry.status,
      inputTokens: entry.inputTokens, outputTokens: entry.outputTokens, auxiliaryTokens: entry.auxiliaryTokens,
      retrievalCalls: entry.retrievalCalls, plannerCalls: entry.plannerCalls,
      reservedCost: entry.reservedCost,
      ...(entry.status === "settled" ? { actualInputTokens: entry.actualInputTokens, actualOutputTokens: entry.actualOutputTokens, actualAuxiliaryTokens: entry.actualAuxiliaryTokens, actualCost: entry.actualCost } : {}),
      ...(entry.status === "unknown" ? { actualInputTokens: "unknown", actualOutputTokens: "unknown", actualAuxiliaryTokens: "unknown", actualCost: "unknown" } : {}),
    });
  }

  function snapshot() {
    return freeze({ owner, reservationId, entries: [...entries.values()].map(snapshotEntry) });
  }

  return Object.freeze({
    owner,
    reservationId,
    reserve,
    settle: (id, actual) => update(id, "settled", actual),
    release: (id) => update(id, "released"),
    markUnknown: (id) => update(id, "unknown"),
    snapshot,
    close() { closed = true; return snapshot(); },
  });
}
