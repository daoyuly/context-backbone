import { ContextEngine, MemoryEventStore, restore } from "./prototype.js";

const store = new MemoryEventStore();
store.append("main", { type: "goal", value: "Add login" });
store.append("main", { type: "phase", value: "planning" });
const snapshot = restore(store, "main", { state: { goal: "", phase: "", step: "" }, cursor: 0 });

store.fork("main", "experiment", snapshot.cursor);
store.append("main", { type: "step", value: "Review design" });
store.append("experiment", { type: "phase", value: "implementation" });
store.append("experiment", { type: "step", value: "Implement endpoint" });

const engine = new ContextEngine({ search: async () => [] });
for (const branch of ["main", "experiment"]) {
	const restored = restore(store, branch, snapshot);
	const result = await engine.compile({ state: restored.state, items: [], query: "", limit: 0 });
	console.log(JSON.stringify({ branch, cursor: restored.cursor, messages: result.messages }, null, 2));
}
