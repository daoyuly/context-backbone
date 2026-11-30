import type { ContextItem } from "../src/core/index.js";
import type { SnapshotLoadOptions } from "../src/snapshot/index.js";

declare const base: SnapshotLoadOptions;
const synchronous: SnapshotLoadOptions = {
  ...base,
  mapEvent: event => ({ id: event.id, kind: "message", content: "text", authority: "user", trust: "untrusted", lifecycle: { scope: "session" } }),
};
const asynchronous: SnapshotLoadOptions = {
  ...synchronous,
  reader: { read: async (input, options) => synchronous.reader.read(input, options) },
  mapEvent: async event => ({ id: event.id, kind: "message", content: "async text", authority: "user", trust: "untrusted", lifecycle: { scope: "session" } }),
};
// @ts-expect-error The mapper must supply the required item fields.
const incomplete: SnapshotLoadOptions["mapEvent"] = () => ({ id: "missing" });
declare const item: ContextItem;
const withExistingSource: SnapshotLoadOptions["mapEvent"] = () => item;
void [asynchronous, incomplete, withExistingSource];
