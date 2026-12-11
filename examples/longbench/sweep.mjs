import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { selectEvidence, strategies } from "./strategies.mjs";

const dir = resolve(process.argv[2] ?? "artifacts/longbench");
const stage = process.argv[3] ?? "screen";
const arms = stage === "confirm" ? process.argv.slice(4) : strategies;
if (!["screen", "confirm"].includes(stage) || !arms.length || arms.some((arm) => !strategies.includes(arm))) {
  throw new Error("Use screen or confirm followed by strategy names");
}
const hash = (text) => createHash("sha256").update(text).digest("hex");
const read = (path) => readFile(join(dir, path), "utf8");
const load = async (path) => (await read(path)).trimEnd().split("\n").map(JSON.parse);
const order = (rows, key) => rows.map((row) => [hash("sweep-v1:" + key + ":" + row.id), row])
  .sort(([a], [b]) => a.localeCompare(b)).map(([, row]) => row);
const blocked = new Set();
for (const folder of ["run-2026-12-09T02-05-46-705Z", "run-2026-12-09T11-15-14-899Z"]) {
  JSON.parse(await read(folder + "/manifest.json")).cases.forEach(({ id }) => blocked.add(id));
}
const templates = JSON.parse(await read("dataset2prompt.json"));
const cases = [];
const trial = stage === "confirm" ? 1 : 0;
for (const dataset of ["narrativeqa", "qasper", "multifieldqa_en"]) {
  const rows = (await load(dataset + ".jsonl")).map((row) => ({ ...row, id: row._id }));
  const cap = dataset === "narrativeqa" ? 60000 : 32000;
  const count = dataset === "narrativeqa" ? 2 : 1;
  const pool = order(rows.filter((row) => !blocked.has(row.id) && row.context.length >= 13000 && row.context.length <= cap), dataset);
  for (const row of pool.slice(trial * count, (trial + 1) * count)) {
    const units = [];
    let text = "";
    for (const term of row.context.match(/\S+\s*|\s+/gu) ?? []) {
      if (text && text.length + term.length > 1200) { units.push({ text }); text = ""; }
      text += term;
    }
    if (text) units.push({ text });
    cases.push({ dataset, id: row.id, question: row.input, answers: row.answers, units, budget: 10000, template: templates[dataset] });
  }
}
const hotpot = (await load("hotpot-transfer.jsonl")).filter((row) => !blocked.has(row.id));
const adapt = (row) => ({ dataset: "hotpot", stratum: row.type, id: row.id, question: row.question,
  answers: [row.answer], budget: 2400,
  units: row.context.title.map((title, i) => ({ title, text: row.context.sentences[i].join(""), sentences: row.context.sentences[i] })),
  support: row.supporting_facts.title.map((title, i) => [title, row.supporting_facts.sent_id[i]]),
  template: "Answer based on the documents. Give only the short answer.\n\n{context}\n\nQuestion: {input}\nAnswer:" });
const offline = [];
for (const type of ["bridge", "comparison"]) {
  const pool = order(hotpot.filter((row) => row.type === type), type);
  cases.push(...pool.slice(trial * 2, (trial + 1) * 2).map(adapt));
  if (!trial) offline.push(...pool.slice(4, 154).map(adapt));
}
const model = process.env.GLM_MODEL;
const apiKey = process.env.GLM_API_KEY;
if (!model || !apiKey) throw new Error("Set GLM_MODEL and GLM_API_KEY");
const repeats = trial ? 2 : 1;
const out = join(dir, "sweep-" + stage + "-" + new Date().toISOString().replace(/[:.]/g, "-"));
await mkdir(out, { recursive: true });
const describe = ({ dataset, stratum, id, answers, budget }) => ({ dataset, stratum, id, answers, budget });
await writeFile(join(out, "manifest.json"), JSON.stringify({ stage, model, repeats, arms, cases: cases.map(describe),
  offlineIds: offline.map(({ id }) => id), temperature: 0.1, outputLimit: 4096 }, null, 2));
console.log(out);
function prepare(task, arm) {
  const started = performance.now();
  const selected = selectEvidence(task.question, task.units, task.budget, arm);
  const passage = selected.map(({ text }) => text).join("\n\n");
  const passageBytes = Buffer.byteLength(passage);
  if (passageBytes > task.budget) throw new Error("Evidence budget exceeded");
  const prompt = task.template.replace(/\{(context|input)\}/g, (_, field) => field === "context" ? passage : task.question);
  const support = task.support?.map(([title, index]) => selected.some(({ id, text }) =>
    task.units[id].title === title && text.includes(task.units[id].sentences[index].trim())));
  return { arm, prompt, promptHash: hash(prompt), passageBytes, indices: selected.map(({ id }) => id),
    supportFound: support?.filter(Boolean).length, supportTotal: support?.length, prepareMs: performance.now() - started };
}
const offlineRows = offline.flatMap((task) => arms.map((arm) => {
  const { prompt, ...record } = prepare(task, arm);
  return { id: task.id, stratum: task.stratum, ...record };
}));
if (offlineRows.length) await writeFile(join(out, "offline.jsonl"), offlineRows.map((row) => JSON.stringify(row)).join("\n") + "\n");
const requests = new Map();
for (const task of cases) {
  for (const arm of arms) {
    const { prompt, ...record } = prepare(task, arm);
    for (let repeat = 0; repeat < repeats; repeat++) {
      const id = [task.id, record.promptHash, repeat].join(":");
      const request = requests.get(id) ?? { id, prompt, rows: [] };
      request.rows.push({ ...describe(task), repeat, ...record });
      requests.set(id, request);
    }
  }
}
const queue = order([...requests.values()], stage);
console.log(queue.length + " distinct model requests");
async function execute(request) {
  const started = performance.now();
  const result = { requestId: request.id, status: "failed", prediction: "", usage: null };
  try {
    const response = await fetch("https://open.bigmodel.cn/api/paas/v4/chat/completions", {
      method: "POST", redirect: "error", signal: AbortSignal.timeout(60000),
      headers: { authorization: "Bearer " + apiKey, "content-type": "application/json" },
      body: JSON.stringify({ model, messages: [{ role: "user", content: request.prompt }], temperature: 0.1, max_tokens: 4096 }),
    });
    result.httpStatus = response.status;
    if (response.ok) {
      const body = await response.json();
      const choice = body.choices?.[0];
      result.usage = body.usage ?? null;
      result.finishReason = choice?.finish_reason;
      if (choice?.finish_reason === "stop" && choice.message?.content?.trim()) {
        result.prediction = choice.message.content;
        result.status = "completed";
      }
    }
  } catch (error) { result.error = error.name; }
  result.modelMs = performance.now() - started;
  await writeFile(join(out, hash(request.id) + ".json"), JSON.stringify({ ...result, rows: request.rows }));
}
const lanes = Math.min(6, queue.length);
await Promise.all(Array.from({ length: lanes }, async (_, lane) => {
  for (let index = lane; index < queue.length; index += lanes) await execute(queue[index]);
}));
