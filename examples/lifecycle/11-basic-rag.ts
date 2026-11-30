import { DemoContext, type Source } from "./runtime";

// A tiny deterministic keyword retriever stands in for a document index.
const docs = [
	{ id: "auth", text: "Authentication checks identity before granting access." },
	{ id: "cache", text: "The cache stores responses for five minutes." },
];
const retrieve: Source = async query => docs
	.filter(doc => doc.text.toLowerCase().includes(query.toLowerCase()))
	.map(doc => ({ id: doc.id, kind: "knowledge", content: doc.text }));

async function main() {
	const context = new DemoContext({ system: "Answer using the retrieved documents.", sources: [retrieve] });
	context.add({ id: "question", kind: "message", role: "user", content: "How is identity checked?" });
	const view = await context.build("authentication");
	console.log("RAG model input:", view.messages);
	console.log("Included sources:", view.included);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
