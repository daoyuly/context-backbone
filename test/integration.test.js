import { test } from "node:test";
import assert from "node:assert/strict";
import { runIntegrationExample } from "../examples/integration-api.mjs";

test("loads a fixed memory revision and reauthorizes it during compilation", async () => {
  const phases = [];
  const outcome = await runIntegrationExample({ onPhase: phase => phases.push(phase) });
  assert.equal(outcome.ok, true);
  assert.deepEqual(outcome.result.messages.filter(message => message.itemIds.length).map(message => message.content[0].text), ["Hello at the snapshot"]);
  assert.ok(phases.includes("memory:read"));
  assert.ok(phases.includes("snapshot:access"));
  assert.ok(phases.includes("snapshot:source"));
  assert.ok(phases.includes("compile:access"));
  assert.ok(phases.includes("compile:item"));
  assert.ok(phases.indexOf("snapshot:access") < phases.indexOf("memory:read"));
  assert.ok(phases.indexOf("snapshot:access") < phases.indexOf("snapshot:source"));
  assert.ok(phases.indexOf("compile:access") < phases.indexOf("compile:item"));
});

test("denied item authorization returns no partial result", async () => {
  const phases = [];
  const outcome = await runIntegrationExample({ denyItem: true, onPhase: phase => phases.push(phase) });
  assert.ok(phases.includes("compile:item"));
  assert.equal(outcome.ok, false);
  assert.equal(outcome.error.code, "AuthorizationDenied");
  assert.equal("result" in outcome, false);
});

test("rejects unverified source before compilation", async () => {
  const phases = [];
  await assert.rejects(runIntegrationExample({ denySource: true, onPhase: phase => phases.push(phase) }), { code: "InvalidEventSource" });
  assert.equal(phases.includes("compile:access"), false);
});

test("denied compile access returns no partial result", async () => {
  const outcome = await runIntegrationExample({ denyCompileAccess: true });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.error.code, "AuthorizationDenied");
  assert.equal("result" in outcome, false);
});
