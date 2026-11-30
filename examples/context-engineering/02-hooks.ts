import { ContextEngine } from "./prototype.js";

const engine = new ContextEngine({
	async search({ query, limit }) {
		const documents = [
			{ id: "auth", text: "Authentication uses signed sessions.", source: "docs:auth" },
			{ id: "billing", text: "Billing is handled separately.", source: "docs:billing" },
		];
		return documents.filter((item) => item.text.toLowerCase().includes(query.toLowerCase())).slice(0, limit);
	},
});

engine.onRetrieveBefore(() => ({ query: "authentication", limit: 1 }));
engine.onCollectAfter(() => ({ add: [{ id: "policy", text: "Keep existing sessions valid.", source: "policy:auth" }] }));

const result = await engine.compile({
	state: { goal: "Add login", phase: "implementation", step: "Review authentication" },
	query: "login",
	limit: 5,
	items: [],
});

console.log(JSON.stringify(result, null, 2));
