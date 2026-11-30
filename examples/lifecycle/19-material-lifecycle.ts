import { DemoContext } from "./runtime";

async function main() {
	const context = new DemoContext();
	context.add({ id: "rule", kind: "instruction", content: "Use a concise answer." });
	context.add({ id: "note", kind: "memory", content: "The release is planned for Monday." });
	console.log("Initial:", (await context.build("release")).messages);

	context.update("note", { content: "The release is planned for Tuesday." });
	context.update("rule", { enabled: false });
	console.log("Updated and disabled:", await context.build("release"));

	context.remove("note");
	console.log("After removal:", await context.build("release"));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
