import { DemoContext } from "./runtime";

async function main() {
	const context = new DemoContext();
	context.add({ id: "goal", kind: "message", role: "user", content: "Research a database migration." });
	context.add({ id: "research-rule", kind: "instruction", phase: "research", content: "Collect evidence and risks." });
	context.add({ id: "implementation-rule", kind: "instruction", phase: "implementation", content: "Produce a migration checklist." });
	const research = await context.build("migration", "research");
	console.log("Research view:", research.messages);

	// The host decides the phase transition and records its result explicitly.
	context.add({ id: "finding", kind: "knowledge", content: "The schema has a backwards-compatible migration path." });
	const implementation = await context.build("migration", "implementation");
	console.log("Implementation view:", implementation.messages);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
