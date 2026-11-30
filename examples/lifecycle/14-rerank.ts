import { DemoContext, type Processor, type Source } from "./runtime";

const retrieve: Source = async () => [
	{ id: "doc-secondary", kind: "knowledge", content: "Secondary: reset a password." },
	{ id: "doc-primary", kind: "knowledge", content: "Primary: verify credentials before creating a session." },
];
// This deterministic example places primary evidence first; it is not a learned ranker.
const rerank: Processor = items => [...items].sort((a, b) => {
	const rank = (id: string) => id === "question" ? 0 : id === "doc-primary" ? 1 : 2;
	return rank(a.id) - rank(b.id);
});

async function main() {
	const context = new DemoContext({ sources: [retrieve], processors: [rerank] });
	context.add({ id: "question", kind: "message", role: "user", content: "How does login work?" });
	const view = await context.build("login");
	console.log("Evidence order:", view.included);
	console.log("View:", view.messages);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
