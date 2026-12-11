import { selectCoverage } from "./coverage.mjs";

export const strategies = [
  "head-tail", "lexical", "coverage", "hybrid", "decompose", "two-hop",
  "group", "backtrace", "temporal", "contrasts", "extract", "outline",
  "portfolio", "adaptive", "bridge-pack",
];

const stop = new Set("what which when where does that were with from this than their have after before both name known about there would first most used years".split(" "));
const words = (text) => (text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter((word) => !stop.has(word));
const terms = (text) => new Set(words(text));
const bytes = (text) => Buffer.byteLength(text, "utf8");

export function selectEvidence(question, units, budget, strategy) {
  if (!units.length) return [];
  const parts = units.map(({ text }) => text);
  const ids = parts.map((_, index) => index);
  const edgeOrder = ids.map((index) => index % 2 === 0 ? index / 2 : ids.length - 1 - Math.floor(index / 2));
  const query = terms(question);
  const sets = units.map(({ text, title }) => terms((title ?? "") + " " + text));
  const weights = new Map([...query].map((term) => [term, Math.log((units.length + 1) / (1 + sets.filter((set) => set.has(term)).length))]));
  const relevance = sets.map((set) => [...query].reduce((sum, term) => sum + (set.has(term) ? weights.get(term) : 0), 0));
  const lexical = [...ids].sort((a, b) => relevance[b] - relevance[a] || b - a);
  const chars = (word) => new Set(word.length < 4 ? [word] : Array.from({ length: word.length - 2 }, (_, i) => word.slice(i, i + 3)));
  const approximate = (left, right) => {
    if (left === right) return 1;
    if (left.length < 5 || right.length < 5 || left[0] !== right[0]) return 0;
    const a = chars(left), b = chars(right);
    return 2 * [...a].filter((gram) => b.has(gram)).length / (a.size + b.size);
  };
  const rank = (scores) => [...ids].sort((a, b) => scores[b] - scores[a] || relevance[b] - relevance[a] || a - b);
  const link = (from, to) => {
    const title = units[to].title;
    if (title && title.length >= 5) {
      return parts[from].toLowerCase().includes(title.toLowerCase()) ? 1 : 0;
    }
    return 0;
  };
  const first = lexical[0];
  const second = lexical[1];
  const bridge = rank(ids.map((id) => relevance[id] + (id !== first ? 2 * link(first, id) : 0)));
  const graph = new Set();
  for (const id of lexical.slice(0, 2)) {
    for (const candidate of ids) if (candidate !== id && link(candidate, id)) graph.add(candidate);
  }
  // Document titles are source metadata. The question and visible text are the only retrieval inputs.
  const entityPhrases = question.match(/\b[A-Z][\p{L}\p{N}]+(?:\s+[A-Z][\p{L}\p{N}]+)+/gu) ?? [];
  const perEntity = entityPhrases.map((entity) => {
    const requested = terms(entity);
    return rank(sets.map((set) => [...requested].filter((word) => set.has(word)).length));
  });
  const decompose = lexical.slice();
  for (const ranking of perEntity.reverse()) decompose.unshift(ranking[0]);
  const ranges = selected => [...selected].sort((a,b) => a-b);
  const render = (id, content) => units[id].title ? units[id].title + "\n" + content : content;
  const original = parts.map((part, id) => render(id, part));
  let projections = original;
  let ranked = lexical;
  let limit = budget;
  switch (strategy) {
    case "head-tail": ranked = edgeOrder; break;
    case "hybrid": {
      const expanded = ids.map((id) => relevance[id] + [...query].reduce((sum, word) => {
        if (sets[id].has(word) || word.length < 5) return sum;
        return sum + Math.max(0, ...[...sets[id]].filter((other) => other[0] === word[0]).map((other) => {
          const affinity = approximate(word, other);
          return affinity >= 0.7 ? affinity * 0.5 * weights.get(word) : 0;
        }));
      }, 0));
      ranked = rank(expanded);
      break;
    }
    case "decompose": ranked = decompose; break;
    case "two-hop": ranked = [first, ...bridge]; break;
    case "group": {
      const related = units[first].title ? bridge.filter((id) => link(first, id)).slice(0, 1) : [first - 1, first + 1];
      const group = [...new Set([first, ...related])].filter((id) => id >= 0 && id < units.length);
      ranked = [first, ...lexical];
      if (group.reduce((sum, id) => sum + bytes(original[id]) + 2, 0) <= budget) ranked = [...group, ...ranked];
      break;
    }
    case "backtrace": ranked = [first, ...graph, ...lexical]; break;
    case "temporal": {
      const year = /\b(?:18|19|20)\d\d\b/g;
      const requested = question.match(year) ?? [];
      const latest = /\b(current|latest|now|updated|recent)\b/i.test(question);
      const earliest = /\b(first|earliest|originally)\b/i.test(question);
      ranked = rank(ids.map((id) => {
        const years = parts[id].match(year) ?? [];
        const exact = requested.some((date) => years.includes(date));
        return relevance[id] + (exact ? 2 : 0)
          + (relevance[id] > 0 && years.length && (latest || earliest)
            ? (latest ? (Math.max(...years) - 1800) : (2100 - Math.min(...years))) / 500 : 0);
      }));
      break;
    }
    case "contrasts": {
      const sign = /\b(no|not|never|except|instead|unlike|however|whereas)\b/i;
      const alternate = lexical.find((id) => id !== first && relevance[id] > 0 && sign.test(parts[id]) !== sign.test(parts[first]));
      ranked = [first, alternate, ...lexical];
      break;
    }
    case "extract":
    case "bridge-pack": {
      ranked = strategy === "bridge-pack" ? [first, ...bridge] : lexical;
      projections = parts.map((part, id) => {
        const sentences = units[id].sentences ?? part.match(/[^.!?\n]+[.!?\n]*|[.!?\n]+/gu) ?? [part];
        if (sentences.length < 4) return original[id];
        const targets = new Set(query);
        if (strategy === "bridge-pack" && units[first].title) {
          for (const word of words(units[first].title)) targets.add(word);
        }
        const scored = sentences.map((sentence, index) => ({ index, score:
          [...terms(sentence)].filter((word) => targets.has(word)).length }));
        const best = scored.sort((a, b) => b.score - a.score || a.index - b.index)[0].index;
        const keep = new Set([0, best - 1, best, best + 1]);
        return render(id, sentences.filter((_, index) => keep.has(index)).join(" "));
      });
      if (strategy === "bridge-pack" && units[first].title) {
        // Reserve the two strongest related documents intact before filling with extracts.
        for (const id of [...new Set(ranked)].slice(0, 2)) projections[id] = original[id];
      }
      break;
    }
    case "outline": {
      const hydrated = new Set(lexical.slice(0, 2));
      projections = parts.map((part, id) => hydrated.has(id) ? original[id]
        : render(id, (units[id].sentences?.[0] ?? part.match(/^.*?[.!?](?:\s|$)/u)?.[0] ?? part).slice(0, 180)));
      break;
    }
    case "portfolio": ranked = units[first].title ? [first, ...bridge] : edgeOrder; break;
    case "adaptive": limit = (second === undefined || relevance[first] > 3 * relevance[second]) && relevance[first] > 0
      ? Math.floor(budget * 0.7) : budget; break;
  }
  const fits = (selection) => selection.reduce((sum, id) => sum + bytes(projections[id]) + 2, 0) <= limit;
  const selected = strategy === "coverage"
    ? selectCoverage({ query: question, parts: original, fits })
    : [];
  if (strategy !== "coverage") {
    for (const id of new Set(ranked)) {
      if (id >= 0 && id < units.length && fits([...selected, id])) selected.push(id);
    }
  }
  return ranges(selected).map((id) => ({ id, text: projections[id] }));
}
