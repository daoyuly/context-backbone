import { DemoContext, type Material, type Source } from "./runtime";

// This array is a stand-in for an external memory service, not an SDK store.
const memories = [{ id: "preference", content: "Prefers morning meetings." }];
const memorySource: Source = async () => memories.map(memory => ({ ...memory, kind: "memory" }));

async function main() {
	const context = new DemoContext({ sources: [memorySource] });
	context.add({ id: "question", kind: "message", role: "user", content: "Plan a meeting." });
	const before = await context.build("meeting");
	console.log("Before explicit write:", before.messages);

	// A host explicitly approves and writes a proposal after the build.
	const proposal: Material = { id: "schedule", kind: "memory", content: "Avoid Wednesday afternoons." };
	memories.push({ id: proposal.id, content: proposal.content });
	const after = await context.build("meeting");
	console.log("After explicit host write:", after.messages);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
