/** Small in-memory prototype for the examples, not a production SDK. */
export interface Item {
	id: string;
	text: string;
	source: string;
	phase?: string;
	required?: boolean;
}

export interface TaskState {
	goal: string;
	phase: string;
	step: string;
}

export interface TaskEvent {
	type: "goal" | "phase" | "step";
	value: string;
}

export interface StateSnapshot {
	state: TaskState;
	cursor: number;
}

export class MemoryEventStore {
	private branches = new Map<string, TaskEvent[]>();

	append(branch: string, event: TaskEvent): void {
		const events = this.branches.get(branch) ?? [];
		this.branches.set(branch, [...events, event]);
	}

	fork(source: string, target: string, cursor: number): void {
		const events = this.branches.get(source);
		if (!events || this.branches.has(target) || cursor < 0 || cursor > events.length) {
			throw new Error("Invalid fork");
		}
		this.branches.set(target, events.slice(0, cursor));
	}

	read(branch: string, after = 0): TaskEvent[] {
		const events = this.branches.get(branch);
		if (!events || after < 0 || after > events.length) throw new Error("Invalid branch or cursor");
		return events.slice(after);
	}
}

export function restore(store: MemoryEventStore, branch: string, snapshot: StateSnapshot): StateSnapshot {
	const events = store.read(branch, snapshot.cursor);
	const state = { ...snapshot.state };
	for (const event of events) state[event.type] = event.value;
	return { state, cursor: snapshot.cursor + events.length };
}

export interface RetrievalRequest {
	query: string;
	limit: number;
}

export interface Retriever {
	search(request: RetrievalRequest): Promise<Item[]>;
}

export interface CompileRequest {
	state: TaskState;
	items: Item[];
	query: string;
	limit: number;
}

export interface CompileResult {
	messages: Array<{ role: "user"; content: string }>;
	decisions: Array<{ id: string; source: string; decision: string }>;
}

type RetrieveHook = (request: Readonly<RetrievalRequest>) => Partial<RetrievalRequest> | void;
type CollectHook = (items: readonly Item[]) => { add?: Item[]; remove?: string[] } | void;

function ensureUniqueItems(items: readonly Item[]): void {
	const ids = new Set<string>();
	for (const item of items) {
		if (ids.has(item.id)) throw new Error(`Duplicate item: ${item.id}`);
		ids.add(item.id);
	}
}

export class ContextEngine {
	private retrieveHooks: RetrieveHook[] = [];
	private collectHooks: CollectHook[] = [];

	constructor(private retriever: Retriever) {}

	onRetrieveBefore(hook: RetrieveHook): void {
		this.retrieveHooks.push(hook);
	}

	onCollectAfter(hook: CollectHook): void {
		this.collectHooks.push(hook);
	}

	async compile(request: CompileRequest): Promise<CompileResult> {
		let query = { query: request.query, limit: request.limit };
		for (const hook of this.retrieveHooks) query = { ...query, ...hook(Object.freeze({ ...query })) };
		let items = [...request.items, ...(await this.retriever.search(query))].map((item) => ({ ...item }));
		ensureUniqueItems(items);
		const decisions: CompileResult["decisions"] = [];
		for (const hook of this.collectHooks) {
			const changes = hook(Object.freeze(items.map((item) => Object.freeze({ ...item }))));
			for (const id of changes?.remove ?? []) {
				const item = items.find((candidate) => candidate.id === id);
				if (!item) throw new Error(`Unknown item: ${id}`);
				if (item.required) throw new Error(`Cannot remove required item: ${id}`);
				decisions.push({ id, source: item.source, decision: "removed by hook" });
				items = items.filter((candidate) => candidate.id !== id);
			}
			items.push(...(changes?.add ?? []).map((item) => ({ ...item })));
			ensureUniqueItems(items);
		}
		const selected = items.filter((item) => {
			const keep = !item.phase || item.phase === request.state.phase;
			decisions.push({ id: item.id, source: item.source, decision: keep ? "included" : "expired phase" });
			return keep;
		});
		return {
			messages: [
				{ role: "user", content: `Goal: ${request.state.goal}\nPhase: ${request.state.phase}\nStep: ${request.state.step}` },
				...selected.map((item) => ({ role: "user" as const, content: item.text })),
			],
			decisions,
		};
	}
}
