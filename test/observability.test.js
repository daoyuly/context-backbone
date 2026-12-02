import { test } from "node:test";
import assert from "node:assert/strict";
import { projectCompileCompleted } from "../src/observability/index.js";

function outcome(overrides = {}) {
  return {
    ok: true,
    result: {
      messages: [{ content: [{ text: "private message body" }] }],
      budget: { inputTokens: 42, accuracy: "estimated", safetyMarginTokens: 9 },
      reproducibility: "partial",
      manifest: { runId: "raw-run-id", scope: { tenantId: "secret-tenant" } },
      provenance: [{ source: { ref: "private-source" } }],
      diagnostics: [], tools: [], model: {}, snapshot: {},
      ...overrides,
    },
  };
}

test("projects a frozen terminal event with only allowlisted aggregate fields", () => {
  const result = outcome();
  const event = projectCompileCompleted(result, { runRef: "receiver-pseudonym-1", elapsedMs: 15 });
  assert.deepEqual(Object.keys(event).sort(), ["elapsedMs", "eventId", "inputTokens", "outputMessages", "reproducibility", "runRef", "sequence", "type"].sort());
  assert.equal(event.type, "compile.completed");
  assert.equal(event.sequence, 1);
  assert.equal(event.outputMessages, 1);
  assert.equal(event.inputTokens, 42);
  assert.equal(event.runRef, "receiver-pseudonym-1");
  assert.ok(Object.isFrozen(event));
  const serialized = JSON.stringify(event);
  for (const secret of ["private message body", "raw-run-id", "secret-tenant", "private-source"]) assert.equal(serialized.includes(secret), false);
  assert.throws(() => { event.runRef = "changed"; }, TypeError);
  assert.equal(result.result.messages[0].content[0].text, "private message body");
});

test("rejects failed outcomes and malformed telemetry inputs", () => {
  assert.throws(() => projectCompileCompleted({ ok: false, error: {} }, { runRef: "safe-ref", elapsedMs: 1 }), { code: "UnsupportedOutcome" });
  for (const runRef of ["", "tenant/raw", "x".repeat(129)]) assert.throws(() => projectCompileCompleted(outcome(), { runRef, elapsedMs: 1 }), { code: "InvalidRunRef" });
  for (const elapsedMs of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1, NaN]) assert.throws(() => projectCompileCompleted(outcome(), { runRef: "safe-ref", elapsedMs }), { code: "InvalidElapsedTime" });
  assert.throws(() => projectCompileCompleted(outcome({ messages: new Array(1) }), { runRef: "safe-ref", elapsedMs: 1 }), { code: "InvalidOutcome" });
});

test("rejects getters instead of invoking untrusted telemetry input", () => {
  let invoked = false;
  const options = { elapsedMs: 1 };
  Object.defineProperty(options, "runRef", { enumerable: true, get() { invoked = true; return "safe"; } });
  assert.throws(() => projectCompileCompleted(outcome(), options), { code: "InvalidInput" });
  assert.equal(invoked, false);
});
