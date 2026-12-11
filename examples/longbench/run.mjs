import { createHash, randomUUID } from "node:crypto";
import { appendFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createContext } from "../../src/context/index.js";
import { selectCoverage } from "./coverage.mjs";

const upstream = "2e00731f8d0bff23dc4325161044d0ed8af94c1e";
const dataDir = resolve(process.argv[2] ?? "artifacts/longbench");
const transfer = process.argv[3] === "--transfer";
const outputDir = join(dataDir, "run-" + new Date().toISOString().replace(/[:.]/g, "-"));
const datasets = {
  narrativeqa: [[34000, 42000], [43000, 50000]],
  qasper: [[14000, 20000], [22000, 30000]],
  multifieldqa_en: [[14000, 20000], [22000, 30000]],
};
const arms = transfer ? ["head-tail", "sdk-lexical", "sdk-coverage"] : ["full", "head-tail", "sdk-recent", "sdk-lexical"];
const seed = transfer ? "context-transfer-v1" : "longbench-pilot-v1";
const budget = 10000;
const outputLimit = 4096;
const contextWindow = Number(process.env.GLM_CONTEXT_WINDOW || 32768);
const modelId = process.env.GLM_MODEL;
const apiKey = process.env.GLM_API_KEY;
const endpoint = "https://open.bigmodel.cn/api/paas/v4/chat/completions";
const base = (process.env.GLM_BASE_URL ?? "").replace(/\/+$/, "").replace(/\/chat\/completions$/, "");
if (base + "/chat/completions" !== endpoint || !modelId || !apiKey) {
  throw new Error("Configure the official GLM endpoint, model and key.");
}
const sha = (value) => createHash("sha256").update(value).digest("hex");
const bytes = (value) => Buffer.byteLength(value, "utf8");
const order = (values, key) => [...values].sort((a, b) => sha(seed + key + a).localeCompare(sha(seed + key + b)));
const templates = JSON.parse(await readFile(join(dataDir, "dataset2prompt.json"), "utf8"));
const caseList = [];
const sourceDigests = {};
const excluded = transfer ? new Set(JSON.parse(await readFile(join(dataDir, "run-2026-12-09T02-05-46-705Z", "manifest.json"), "utf8")).cases.map(({ id }) => id)) : new Set();

for (const [dataset, strata] of Object.entries(datasets)) {
  const source = await readFile(join(dataDir, dataset + ".jsonl"));
  sourceDigests[dataset] = sha(source);
  const rows = source.toString("utf8").trimEnd().split("\n").map((line) => JSON.parse(line));
  for (const [low, high] of strata) {
    const candidates = rows.filter((row) => !excluded.has(row._id) && bytes(row.context) >= low && bytes(row.context) <= high);
    const ids = order(candidates.map((row) => row._id), dataset + low).slice(0, transfer ? 2 : 1);
    if (!ids.length) throw new Error("Empty sample stratum for " + dataset);
    for (const id of ids) caseList.push({ dataset, stratum: [low, high], row: candidates.find((row) => row._id === id), arms: order(arms, id) });
  }
}

function segments(text) {
  const result = [];
  let current = "";
  let size = 0;
  for (const part of text.match(/\S+\s*|\s+/gu) ?? []) {
    const length = bytes(part);
    if (current && size + length > 1200) {
      result.push(current);
      current = "";
      size = 0;
    }
    current += part;
    size += length;
  }
  if (current) result.push(current);
  return result;
}

function project(parts, indices) {
  return [...indices].sort((a, b) => a - b).map((index, position, sorted) =>
    (position && index !== sorted[position - 1] + 1 ? "\n\n" : "") + parts[index]).join("");
}

function pick(parts, ranked, limit) {
  const kept = [];
  for (const index of ranked) {
    if (bytes(project(parts, [...kept, index])) <= limit) kept.push(index);
  }
  return kept.sort((a, b) => a - b);
}

function words(value) {
  return value.toLowerCase().match(/\p{L}[\p{L}\p{N}]{2,}/gu) ?? [];
}

function lexicalRanking(question, parts) {
  const terms = new Set(words(question));
  const sets = parts.map((part) => new Set(words(part)));
  const weights = [...terms].map((term) => [term, Math.log((parts.length + 1) / (1 + sets.filter((set) => set.has(term)).length))]);
  return sets.map((set, index) => ({
    index, score: weights.reduce((score, [term, weight]) => score + (set.has(term) ? weight : 0), 0),
  })).sort((a, b) => b.score - a.score || b.index - a.index).map(({ index }) => index);
}

async function buildSdk(parts, indices, id, question, arm, limit) {
  const scope = { tenantId: "longbench", sessionId: id, branchId: "pilot" };
  const snapshot = { eventRevision: "initial", stateRevision: "pilot", policyRevision: "pilot" };
  const model = { provider: "glm", api: "chat-completions", id: modelId, modelRevision: "configured",
    endpointRef: "official-glm", endpointRevision: "v4", capabilityRevision: "text-v1",
    contextWindow, reservedOutputTokens: outputLimit, requestConfiguration: {} };
  const itemIndices = new Map();
  const context = createContext({
    scope, snapshot, model, safetyMarginTokens: 128,
    access: { principalRef: "benchmark", authorizationRevision: "pilot", scope, grantRefs: [] },
    verifyInitialSnapshot: async () => true, verifyAccess: async () => true,
    authorizeWrite: async () => true, verifyModelTarget: async () => true, verifySnapshotBinding: async () => true,
    resolveSnapshotBinding: async ({ scope, snapshot }) => ({ scope, snapshot, consistency: { kind: "nonAtomic", reasonCode: "benchmark" } }),
    authorizeItem: async (item) => ({ allowed: true, sourceVerified: true, permittedAuthority: item.authority, trust: item.trust }),
    verifyCountCapability: async () => true,
    countRequest: async ({ messages }) => {
      const messageTokens = Math.ceil(bytes(messages.map((message) => message.content[0].text).join("\n")) / 4);
      return { tokens: messageTokens, accuracy: "estimated", counterRevision: "pilot-utf8-div4", allocation: "estimated",
        allocationValues: { messageTokens, instructionTokens: 0, toolTokens: 0, overheadTokens: 0 } };
    },
    plannerMode: "required",
    planner: async ({ candidates, goal }) => {
      const selected = new Set(arm === "sdk-coverage"
        ? selectCoverage({ query: goal, parts, fits: (kept) => bytes(project(parts, kept)) <= limit })
        : pick(parts, indices ?? lexicalRanking(goal, parts), limit));
      return { decisions: [{ kind: "select", target: "candidate",
        ids: candidates.filter(({ id }) => selected.has(itemIndices.get(id))).map(({ id }) => id) }] };
    },
  });
  for (const [index, content] of parts.entries()) {
    const { id } = await context.add({ role: "user", content });
    itemIndices.set(id, index);
  }
  const outcome = await context.build({ goal: question });
  if (!outcome.ok) throw new Error(outcome.error.code + "/" + outcome.error.reasonCode);
  return outcome.result.messages.flatMap(({ itemIds }) => itemIds.map((id) => itemIndices.get(id)));
}

if (transfer) {
  const source = await readFile(join(dataDir, "hotpot-transfer.jsonl"));
  sourceDigests.hotpot = sha(source);
  const rows = source.toString("utf8").trimEnd().split("\n").map((line) => JSON.parse(line));
  for (const type of ["bridge", "comparison"]) {
    const candidates = rows.filter((row) => row.type === type && row.context.title.length === row.context.sentences.length);
    for (const id of order(candidates.map((row) => row.id), type).slice(0, 6)) {
      const row = candidates.find((row) => row.id === id);
      const parts = row.context.title.map((title, index) => title + "\n" + row.context.sentences[index].join("") + "\n\n");
      caseList.push({ dataset: "hotpot", stratum: type, parts, supportTitles: [...new Set(row.supporting_facts.title)],
        row: { _id: id, input: row.question, answers: [row.answer], context: parts.join(""), all_classes: null }, arms: order(arms, id) });
    }
  }
}

await mkdir(outputDir, { recursive: true });
await mkdir(join(outputDir, "pred"), { recursive: true });
for (const arm of arms) await mkdir(join(outputDir, "pred", arm));
await writeFile(join(outputDir, "manifest.json"), JSON.stringify({
  upstream, datasetArchiveSha256: sha(await readFile(join(dataDir, "mirror.zip"))), sourceDigests, templatesSha256: sha(await readFile(join(dataDir, "dataset2prompt.json"))),
  modelId, seed, budgetUtf8: budget, hotpotBudgetUtf8: transfer ? 2400 : undefined, contextWindow, outputLimit, temperature: 0.1, thinking: "provider-default",
  cases: caseList.map(({ dataset, stratum, row, arms }) => ({ dataset, stratum, id: row._id, benchmarkLength: row.length, utf8: bytes(row.context), arms })),
}, null, 2));
console.log(outputDir);

async function runCase({ dataset, row, arms: armOrder, parts = segments(row.context), supportTitles }) {
  const limit = dataset === "hotpot" ? 2400 : budget;
  if (parts.join("") !== row.context) throw new Error("Segmentation changed the original text");
  const ascending = parts.map((_, index) => index);
  const headTail = ascending.map((index) => index % 2 === 0 ? index / 2 : parts.length - 1 - Math.floor(index / 2));
  for (const arm of armOrder) {
    const started = performance.now();
    const result = { dataset, id: row._id, arm, attemptId: randomUUID(), status: "failed", usage: null };
    if (supportTitles) result.supportDocs = supportTitles.length;
    let prediction = "";
    try {
      let kept = ascending;
      if (arm === "head-tail") kept = pick(parts, headTail, limit);
      if (arm.startsWith("sdk-")) kept = await buildSdk(parts, arm === "sdk-recent" ? [...ascending].reverse() : null, row._id, row.input, arm, limit);
      const passage = project(parts, kept);
      if (arm !== "full" && bytes(passage) > limit) throw new Error("Passage budget exceeded");
      const template = dataset === "hotpot" ? "Answer the question based on the following documents. Give only the short answer.\n\n{context}\n\nQuestion: {input}\nAnswer:" : templates[dataset];
      const prompt = template.replace(/\{(context|input)\}/g, (_, key) => key === "context" ? passage : row.input);
      if (supportTitles) {
        const titles = new Set(kept.map((index) => parts[index].split("\n", 1)[0]));
        result.supportDocsIncluded = supportTitles.filter((title) => titles.has(title)).length;
      }
      Object.assign(result, { segments: kept, passageBytes: bytes(passage), promptBytes: bytes(prompt), prepareMs: performance.now() - started });
      result.requestAttempted = true;
      const response = await fetch(endpoint, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(90000),
        headers: { authorization: "Bearer " + apiKey, "content-type": "application/json" },
        body: JSON.stringify({ model: modelId, messages: [{ role: "user", content: prompt }],
          temperature: 0.1, max_tokens: outputLimit }),
      });
      result.httpStatus = response.status;
      if (!response.ok) throw new Error("GLM HTTP " + response.status);
      const data = await response.json();
      result.usage = data.usage ?? null;
      result.responseModel = data.model ?? null;
      result.finishReason = data.choices?.[0]?.finish_reason ?? null;
      const content = data.choices?.[0]?.message?.content;
      if (result.finishReason !== "stop" || typeof content !== "string" || !content.trim()) throw new Error("Incomplete GLM response");
      prediction = content;
      result.status = "completed";
    } catch (error) {
      result.error = error.message;
    }
    result.durationMs = performance.now() - started;
    await appendFile(join(outputDir, "runs.jsonl"), JSON.stringify(result) + "\n");
    await appendFile(join(outputDir, "pred", arm, dataset + ".jsonl"), JSON.stringify({
      id: row._id, pred: prediction, answers: row.answers, all_classes: row.all_classes, length: row.length,
    }) + "\n");
    console.log(dataset, row._id, arm, result.status, result.error ?? "");
  }
}

for (let index = 0; index < caseList.length; index += transfer ? 3 : 1) {
  await Promise.all(caseList.slice(index, index + (transfer ? 3 : 1)).map(runCase));
}
