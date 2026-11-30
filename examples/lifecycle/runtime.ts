/**
 * In-memory illustration of the proposed API, not the ContextBackbone SDK.
 * It has no persistence, real authorization, provider adapter or token counter.
 */
export type MaterialKind = "message" | "instruction" | "skill" | "tool" | "knowledge" | "memory" | "state";

export interface Material {
	id: string;
	kind: MaterialKind;
	content: string;
	role?: string;
	required?: boolean;
	enabled?: boolean;
	phase?: string;
}

export type Source = (goal: string) => Promise<Material[]>;
export type Processor = (items: Material[]) => Material[];
export interface Hooks {
	beforeResolve?: (goal: string) => string;
}
export interface View {
	messages: { role: string; content: string }[];
	tools: string[];
	included: string[];
	excluded: string[];
}
export interface BuildEvent {
	type: "build.started" | "build.completed" | "build.failed";
	scope: string;
	goal: string;
}
export interface ContextOptions {
	system?: string;
	/** Maximum characters in the rendered demo view, not model tokens. */
	budget?: number;
	sources?: Source[];
	processors?: Processor[];
	hooks?: Hooks;
	scope?: string;
	onEvent?: (event: BuildEvent) => void;
}

function validate(items: readonly Material[]): void {
	const ids = new Set<string>();
	for (const item of items) {
		if (!item.id || ids.has(item.id)) throw new Error(`Invalid or duplicate material id: ${item.id}`);
		ids.add(item.id);
	}
}

function copy(items: readonly Material[]): Material[] {
	return items.map(item => ({ ...item }));
}

export class DemoContext {
	private items: Material[] = [];
	private readonly options: ContextOptions;

	constructor(options: ContextOptions = {}) {
		if (options.budget !== undefined && (!Number.isFinite(options.budget) || options.budget < 0)) {
			throw new Error("Budget must be a non-negative number of characters");
		}
		this.options = { ...options, sources: [...(options.sources ?? [])], processors: [...(options.processors ?? [])], hooks: { ...options.hooks } };
	}

	add(item: Material): void {
		const next = [...this.items, { ...item }];
		validate(next);
		this.items = next;
	}

	update(id: string, patch: Partial<Material>): void {
		const index = this.items.findIndex(item => item.id === id);
		if (index < 0) throw new Error(`Unknown material: ${id}`);
		if (patch.id !== undefined && patch.id !== id) throw new Error("Material ids cannot be changed");
		this.items[index] = { ...this.items[index], ...patch, id };
	}

	remove(id: string): void {
		const item = this.items.find(candidate => candidate.id === id);
		if (!item) throw new Error(`Unknown material: ${id}`);
		if (item.required) throw new Error(`Cannot remove required material: ${id}`);
		this.items = this.items.filter(candidate => candidate.id !== id);
	}

	fork(): DemoContext {
		const branch = new DemoContext(this.options);
		branch.items = copy(this.items);
		return branch;
	}

	async build(goal = "", phase?: string): Promise<View> {
		const scope = this.options.scope ?? "local";
		const notify = (type: BuildEvent["type"]) => {
			try { this.options.onEvent?.({ type, scope, goal }); } catch { /* Observers do not control a build. */ }
		};
		notify("build.started");
		try {
			// Snapshot local materials before any asynchronous source runs.
			const local = copy(this.items);
			const query = this.options.hooks?.beforeResolve?.(goal) ?? goal;
			const fromSources = await Promise.all((this.options.sources ?? []).map(source => source(query)));
			let candidates = [...local, ...fromSources.flatMap(copy)];
			validate(candidates);
			const required = candidates.filter(item => item.required);
			for (const processor of this.options.processors ?? []) {
				candidates = copy(processor(copy(candidates)));
				validate(candidates);
				for (const item of required) {
					const result = candidates.find(candidate => candidate.id === item.id);
					if (!result || !result.required || result.content !== item.content || result.kind !== item.kind) {
						throw new Error(`Processor changed required material: ${item.id}`);
					}
				}
			}
			const applicable = candidates.filter(item => item.enabled !== false && (!item.phase || item.phase === phase));
			const excluded = candidates.filter(item => !applicable.includes(item)).map(item => item.id);
			if (candidates.some(item => item.required && !applicable.includes(item))) throw new Error("Required material is not applicable");
			const base = this.options.system ? [{ role: "system", content: this.options.system }] : [];
			const baseSize = base.reduce((sum, message) => sum + message.content.length, 0);
			const limit = this.options.budget ?? Number.POSITIVE_INFINITY;
			let size = baseSize + applicable.filter(item => item.required).reduce((sum, item) => sum + item.content.length, 0);
			if (size > limit) throw new Error("Required material exceeds demo character budget");
			const selected = new Set(applicable.filter(item => item.required).map(item => item.id));
			for (const item of applicable) {
				if (item.required) continue;
				if (size + item.content.length <= limit) { selected.add(item.id); size += item.content.length; }
				else excluded.push(item.id);
			}
			const included = applicable.filter(item => selected.has(item.id));
			const view: View = {
				messages: [...base, ...included.filter(item => item.kind !== "tool").map(item => ({
					role: item.kind === "instruction" ? "system" : item.role ?? "user",
					content: item.content,
				}))],
				tools: included.filter(item => item.kind === "tool").map(item => item.content),
				included: included.map(item => item.id),
				excluded,
			};
			notify("build.completed");
			return view;
		} catch (error) {
			notify("build.failed");
			throw error;
		}
	}
}
