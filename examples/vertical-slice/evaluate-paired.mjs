// Repeated paired evaluation for the GLM vertical slice.
// This runner starts isolated agent processes and never serializes environment secrets.
import { mkdir, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";

const root = fileURLToPath(new URL("../..", import.meta.url));
const agent = resolve(root, "examples/vertical-slice/agent.mjs");
const repeat = readPositiveInt(process.env.CONTEXT_EVAL_REPEATS ?? process.argv[2] ?? "2", "repeats");
const budget = readPositiveInt(process.env.CONTEXT_EVAL_MAX_CHARS ?? process.argv[3] ?? "3000", "max chars");
const seed = Number.parseInt(process.env.CONTEXT_EVAL_SEED ?? "20261208", 10);
const timeoutMs = readPositiveInt(process.env.CONTEXT_EVAL_TIMEOUT_MS ?? "180000", "timeout");
const evaluationId = `eval-${new Date().toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}`;
const outputDir = resolve(process.env.CONTEXT_EVAL_OUTPUT_DIR ?? "artifacts/vertical-slice-eval", evaluationId);
const availableVariants = ["cedar-auth", "maple-owners", "birch-deploy", "pine-mixed"];
const variants = (process.env.CONTEXT_EVAL_VARIANTS ?? availableVariants.join(",")).split(",").map((value) => value.trim()).filter(Boolean);

if (!Number.isSafeInteger(seed)) throw new Error("seed must be an integer");
if (!variants.length || new Set(variants).size !== variants.length || variants.some((variant) => !availableVariants.includes(variant))) throw new Error(`variants must be a non-empty unique list from: ${availableVariants.join(", ")}`);
if (!process.env.GLM_API_KEY || !process.env.GLM_BASE_URL || !process.env.GLM_MODEL) {
  throw new Error("Set GLM_API_KEY, GLM_BASE_URL, and GLM_MODEL (for example with node --env-file=.env).");
}

function readPositiveInt(value, label) {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) throw new Error(`${label} must be a positive integer`);
  return parsed;
}

function rng(initial) {
  let state = initial >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function parseOutput(stdout) {
  const text = stdout.trim();
  if (!text) return null;
  try { return JSON.parse(text); } catch { return null; }
}

function runMode(mode, pairId, variant) {
  return new Promise((resolveResult) => {
    const child = spawn(process.execPath, [agent, mode], {
      cwd: root,
      env: { ...process.env, CONTEXT_MAX_CHARS: String(budget), CONTEXT_EVAL_PAIR_ID: pairId, CONTEXT_EVAL_VARIANT: variant },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
    }, timeoutMs);
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      const report = parseOutput(stdout);
      resolveResult({ mode, pairId, exitCode: code, signal, timedOut, report, stderr: stderr.trim() || undefined });
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      resolveResult({ mode, pairId, exitCode: null, signal: null, timedOut, report: null, stderr: error.message });
    });
  });
}

function summarize(result, variant) {
  const report = result.report?.report;
  const answers = result.report?.answers ?? [];
  const expectations = {
    "cedar-auth": { codename: "CEDAR-42", files: ["auth.md", "owners.md", "deploy.md"] },
    "maple-owners": { codename: "MAPLE-17", files: ["owners.md", "deploy.md", "auth.md"] },
    "birch-deploy": { codename: "BIRCH-9", files: ["deploy.md", "auth.md", "owners.md"] },
    "pine-mixed": { codename: "PINE-88", files: ["auth.md", "deploy.md", "owners.md"] },
  }[variant];
  const finalAnswer = answers.at(-1)?.answer ?? "";
  const toolEvents = result.report?.toolEvents ?? [];
  const validTools = toolEvents.filter((event) => event.name === "read_project_file" && event.ok === true && ["auth.md", "owners.md", "deploy.md"].includes(event.file));
  const calls = report?.calls ?? [];
  const providerFailures = calls.filter((call) => call.status === "failed" && call.stage !== "context-build");
  const unknownUsageCalls = providerFailures.filter((call) => call.usage == null).length;
  const processMayHaveProviderRequest = result.report == null && (result.timedOut || result.exitCode !== 0);
  const toolTurnResults = expectations.files.map((file, index) => ({ turn: index + 1, expectedFile: file, calledCorrectly: validTools.some((event) => event.turn === index + 1 && event.file === file) }));
  const toolsExact = toolEvents.length === expectations.files.length && validTools.length === expectations.files.length
    && toolTurnResults.every(({ calledCorrectly }) => calledCorrectly);
  return {
    status: report?.status ?? "process-failed",
    exitCode: result.exitCode,
    timedOut: result.timedOut,
    failure: report?.error ?? result.stderr ?? null,
    finalAnswer: finalAnswer || null,
    answerRubric: {
      authenticationOwner: /platform team/i.test(finalAnswer),
      tokenValidation: /every request/i.test(finalAnswer),
      releaseCodename: finalAnswer.toUpperCase().includes(expectations.codename),
    },
    toolCalls: { total: toolEvents.length, valid: validTools.length, accuracy: toolEvents.length ? validTools.length / toolEvents.length : null, exact: toolsExact, expectedTurns: toolTurnResults, events: toolEvents },
    providerUsage: report?.totalUsage ?? { input_tokens: 0, output_tokens: 0 },
    providerFailures: { requests: providerFailures.length, usageUnavailable: unknownUsageCalls, processMayHaveProviderRequest, possibleUnknownCost: unknownUsageCalls > 0 || processMayHaveProviderRequest },
    totalDurationMs: report?.totalDurationMs ?? null,
    context: {
      calls: calls.length,
      plannedCalls: calls.filter((call) => call.planStatus === "planned").length,
      includedTurns: [...new Set(calls.flatMap((call) => call.includedTurns ?? []))].sort((a, b) => a - b),
      excludedTurns: [...new Set(calls.flatMap((call) => call.excludedTurns ?? []))].sort((a, b) => a - b),
      callRetention: calls.filter((call) => Array.isArray(call.includedTurns) && call.turn > 0).map((call) => call.includedTurns.length / call.turn),
    },
  };
}

function median(values) {
  const usable = values.filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (!usable.length) return null;
  const middle = Math.floor(usable.length / 2);
  return usable.length % 2 ? usable[middle] : (usable[middle - 1] + usable[middle]) / 2;
}

function pairComparison(pair) {
  const baseline = pair.summary.baseline;
  const context = pair.summary.context;
  const critical = ["authenticationOwner", "tokenValidation", "releaseCodename"];
  const baselineFacts = critical.every((key) => baseline.answerRubric[key] === true);
  const contextFacts = critical.every((key) => context.answerRubric[key] === true);
  const exactTools = (summary) => summary.toolCalls.exact === true;
  const baseInput = baseline.providerUsage.input_tokens;
  const contextInput = context.providerUsage.input_tokens;
  const baseOutput = baseline.providerUsage.output_tokens;
  const contextOutput = context.providerUsage.output_tokens;
  return {
    pairId: pair.pairId,
    variant: pair.variant,
    baseline: { criticalFacts: baselineFacts, toolsExact: exactTools(baseline), failed: baseline.status !== "completed" },
    context: { criticalFacts: contextFacts, toolsExact: exactTools(context), failed: context.status !== "completed" },
    deltas: {
      inputTokens: contextInput - baseInput,
      outputTokens: contextOutput - baseOutput,
      durationMs: (context.totalDurationMs ?? NaN) - (baseline.totalDurationMs ?? NaN),
      historyRetention: baseline.context.callRetention.length && context.context.callRetention.length
        ? context.context.callRetention.reduce((sum, value) => sum + value, 0) / context.context.callRetention.length
        - baseline.context.callRetention.reduce((sum, value) => sum + value, 0) / baseline.context.callRetention.length
        : null,
    },
  };
}

const nextRandom = rng(seed);
const pairs = [];
await mkdir(outputDir, { recursive: true });
for (const variant of variants) {
  for (let index = 1; index <= repeat; index += 1) {
    const pairId = `${variant}-pair-${String(index).padStart(3, "0")}`;
    const order = nextRandom() < 0.5 ? ["baseline", "context"] : ["context", "baseline"];
    const results = {};
    for (const mode of order) results[mode] = await runMode(mode, pairId, variant);
    const pair = {
      pairId,
      evaluationId,
      variant,
      seed,
      maxChars: budget,
      order,
      generatedAt: new Date().toISOString(),
      results,
      summary: { baseline: summarize(results.baseline, variant), context: summarize(results.context, variant) },
    };
    pairs.push(pair);
    await writeFile(resolve(outputDir, `${pairId}.json`), `${JSON.stringify(pair, null, 2)}\n`, "utf8");
    console.error(`completed ${pairId}: ${order.join(" -> ")}`);
  }
}

const aggregate = {
  schema: "context-backbone/paired-evaluation/v1",
  evaluationId,
  generatedAt: new Date().toISOString(),
  configuration: { repeatsPerVariant: repeat, variants, pairCount: pairs.length, maxChars: budget, seed, timeoutMs, task: "four-turn project-facts agent" },
  pairs: pairs.map(({ pairId, variant, order, summary }) => ({ pairId, variant, order, summary })),
  pairComparisons: pairs.map(pairComparison),
  directionSummary: (() => {
    const comparisons = pairs.map(pairComparison);
    const rate = (predicate) => comparisons.length ? comparisons.filter(predicate).length / comparisons.length : null;
    return {
      pairCount: comparisons.length,
      baselineCriticalFactRate: rate(({ baseline }) => baseline.criticalFacts),
      contextCriticalFactRate: rate(({ context }) => context.criticalFacts),
      baselineExactToolRate: rate(({ baseline }) => baseline.toolsExact),
      contextExactToolRate: rate(({ context }) => context.toolsExact),
      baselineFailureRate: rate(({ baseline }) => baseline.failed),
      contextFailureRate: rate(({ context }) => context.failed),
      medianContextMinusBaseline: {
        inputTokens: median(comparisons.map(({ deltas }) => deltas.inputTokens)),
        outputTokens: median(comparisons.map(({ deltas }) => deltas.outputTokens)),
        durationMs: median(comparisons.map(({ deltas }) => deltas.durationMs)),
        historyRetention: median(comparisons.map(({ deltas }) => deltas.historyRetention)),
      },
    };
  })(),
  limitations: [
    "A small paired sample does not establish statistical quality or cost improvement.",
    "Variants change release codename and the order of the same three fact topics; they do not compare investments in memory, Skill, RAG, or plugins.",
    "Provider usage is reported by GLM; SDK counters are synthetic estimates and are not substituted for provider usage.",
    "Tool accuracy is schema/fixture correctness, not a semantic judgment of the answer.",
    "The agent uses an in-memory verifier and fixture files; results do not prove production authorization, tenant isolation, or dispatch safety.",
  ],
};
await writeFile(resolve(outputDir, "aggregate.json"), `${JSON.stringify(aggregate, null, 2)}\n`, "utf8");
console.log(JSON.stringify({ outputDir, pairs: pairs.length, aggregate: resolve(outputDir, "aggregate.json") }, null, 2));
