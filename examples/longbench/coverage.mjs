// Select independently useful evidence spans within a shared budget.
// The caller defines indivisible spans and measures the final projection.
export function selectCoverage({ query, parts, fits }) {
  const words = (text) => text.toLowerCase().match(/\p{L}[\p{L}\p{N}]{2,}/gu) ?? [];
  const terms = [...new Set(words(query))];
  const sets = parts.map((part) => new Set(words(part)));
  const weights = terms.map((term) =>
    Math.log((parts.length + 1) / (1 + sets.filter((set) => set.has(term)).length)));
  const matches = sets.map((set) => terms.flatMap((term, index) => set.has(term) ? [index] : []));
  const occurrences = Array(terms.length).fill(0);
  const selected = new Set();
  const ranked = new Set(parts.keys());
  while (ranked.size) {
    let best;
    let bestGain = -1;
    for (const index of ranked) {
      const gain = matches[index].reduce((sum, term) => sum + weights[term] / (1 + occurrences[term]), 0);
      // With no distinguishing score, give both ends of the source a chance.
      const position = Math.min(index, parts.length - 1 - index);
      const bestPosition = Math.min(best, parts.length - 1 - best);
      if (gain > bestGain || (gain === bestGain && position < bestPosition)) {
        best = index;
        bestGain = gain;
      }
    }
    ranked.delete(best);
    if (!fits([...selected, best])) continue;
    selected.add(best);
    for (const term of matches[best]) occurrences[term] += 1;
  }
  return [...selected].sort((a, b) => a - b);
}
