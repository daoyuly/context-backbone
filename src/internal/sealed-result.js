const sealedCompileResults = new WeakSet();

function freeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) freeze(child);
    Object.freeze(value);
  }
  return value;
}

export function markSealedCompileResult(value) {
  sealedCompileResults.add(value);
  return value;
}

export function isSealedCompileResult(value) {
  return value !== null && typeof value === "object" && sealedCompileResults.has(value);
}

export function withSealedCompileMetadata(result, metadata) {
  if (!isSealedCompileResult(result)) throw new TypeError("a sealed compile result is required");
  if (metadata === null || typeof metadata !== "object" || Array.isArray(metadata) || Reflect.ownKeys(metadata).length !== 1 || !Object.hasOwn(metadata, "planner") || Object.hasOwn(result, "planner")) {
    throw new TypeError("only runtime planner metadata may be attached");
  }
  const enriched = freeze({ ...structuredClone(result), ...structuredClone(metadata) });
  return markSealedCompileResult(enriched);
}
