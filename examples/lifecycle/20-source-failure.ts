import { DemoContext, type Source } from "./runtime";

const unavailable: Source = async () => { throw new Error("Memory service unavailable"); };

async function main() {
	const context = new DemoContext({ sources: [unavailable] });
	context.add({ id: "question", kind: "message", role: "user", content: "Summarize my preferences." });
	try {
		await context.build("preferences");
	} catch (error) {
		console.log("Build failed; no view was sent:", (error as Error).message);
	}

	// Host explicitly chooses an alternative context after deciding the source is optional.
	const fallback = new DemoContext({ system: "Answer without stored preferences." });
	fallback.add({ id: "question", kind: "message", role: "user", content: "Summarize my preferences." });
	console.log("Explicit fallback view:", (await fallback.build("preferences")).messages);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
