import { DemoContext } from "./runtime";

async function main() {
	// The example runtime counts characters, not model tokens.
	const context = new DemoContext({ budget: 100 });
	context.add({ id: "constraint", kind: "instruction", content: "Answer accurately.", required: true });
	context.add({ id: "question", kind: "message", role: "user", content: "What is the status?" });
	context.add({ id: "recent", kind: "knowledge", content: "Current status: ready." });
	context.add({ id: "archive", kind: "knowledge", content: "Older history: ".repeat(10) });
	const view = await context.build("status");
	console.log("Included:", view.included);
	console.log("Excluded by the demo budget:", view.excluded);
	console.log("View:", view.messages);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
