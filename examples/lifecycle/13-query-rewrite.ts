import { DemoContext, type Source } from "./runtime";

const glossary: Source = async query => {
	console.log("Retriever query:", query);
	return query.includes("authentication")
		? [{ id: "auth-guide", kind: "knowledge", content: "Authentication verifies a user's identity." }] : [];
};

async function main() {
	const context = new DemoContext({
		sources: [glossary],
		hooks: { beforeResolve: goal => goal.replace(/login/gi, "authentication") },
	});
	context.add({ id: "question", kind: "message", role: "user", content: "Explain login." });
	console.log("View:", (await context.build("login")).messages);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
