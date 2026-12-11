import test from "node:test";
import assert from "node:assert/strict";
import { createResourceLedger } from "../src/resources/index.js";

test("resource ledger reserves and settles build resources", () => {
  const ledger = createResourceLedger({ owner: "run", reservationId: "run-1" });
  const reservation = ledger.reserve({ kind: "planner", inputTokens: 12, reservedCost: 3 });
  assert.equal(reservation.status, "reserved");
  const settled = ledger.settle(reservation.id, { inputTokens: 10, outputTokens: 4, cost: 2 });
  assert.equal(settled.status, "settled");
  assert.equal(settled.actualCost, 2);
  assert.equal(ledger.snapshot().entries.length, 1);
});

test("unknown delivery usage is not settled as zero", () => {
  const ledger = createResourceLedger({ owner: "tenant", reservationId: "attempt-1" });
  const reservation = ledger.reserve({ kind: "dispatch", reservedCost: 5 });
  const unknown = ledger.markUnknown(reservation.id);
  assert.equal(unknown.status, "unknown");
  assert.equal(unknown.actualCost, "unknown");
  assert.throws(() => ledger.settle(reservation.id), { message: "ResourceReservationSettled" });
});

test("closed ledgers reject new reservations", () => {
  const ledger = createResourceLedger();
  ledger.close();
  assert.throws(() => ledger.reserve(), { message: "ResourceLedgerClosed" });
});
