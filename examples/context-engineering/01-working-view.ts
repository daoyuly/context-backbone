import { ContextEngine } from "./prototype.js";

const engine = new ContextEngine({ search: async () => [] });
const result = await engine.compile({
	state: { goal: "Add login", phase: "implementation", step: "Implement login endpoint" },
	query: "",
	limit: 0,
	items: [
		{ id: "constraint", text: "Do not change the public API.", source: "user:1", required: true },
		{ id: "plan-rule", text: "Do not edit files while planning.", source: "policy:planning", phase: "planning" },
		{ id: "code", text: "Existing user model: src/user.ts", source: "file:src/user.ts" },
	],
});

console.log(JSON.stringify(result, null, 2));
