import { readFile } from "node:fs/promises";
import { selectEvidence, strategies } from "./strategies.mjs";

const source = JSON.parse(await readFile(process.argv[2], "utf8"));
const budget = 4000;
const types = new Set(["temporal-reasoning", "knowledge-update", "multi-session"]);
const results = {};
for (const item of source) {
  if (!types.has(item.question_type) || item.question_id.endsWith("_abs")) continue;
  const units = item.haystack_sessions.flatMap((session, index) => session.map((turn) => ({
    text: item.haystack_dates[index] + " " + turn.role + ": " + turn.content,
    isSupport: turn.has_answer === true,
  })));
  const support = units.filter(({ isSupport }) => isSupport).length;
  if (!support) continue;
  for (const arm of strategies) {
    const selected = selectEvidence(item.question + " [as of " + item.question_date + "]", units, budget, arm);
    const found = selected.filter(({ id, text }) => units[id].isSupport && units[id].text === text).length;
    const summary = (results[item.question_type] ??= {})[arm] ??= { n: 0, all: 0, found: 0, support: 0, bytes: 0 };
    summary.n++;
    summary.all += Number(found === support);
    summary.found += found;
    summary.support += support;
    summary.bytes += Buffer.byteLength(selected.map(({ text }) => text).join("\n\n"));
  }
}

console.log(JSON.stringify(results, null, 2));
