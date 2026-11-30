import { DemoContext, type Source } from "./runtime";

// Separate fixtures show scope binding in application code, not authorization or isolation.
const fixtures: Record<string, string[]> = {
	teamA: ["Team A deploys on Tuesday."],
	teamB: ["Team B deploys on Thursday."],
};
function sourceFor(scope: string): Source {
	return async () => (fixtures[scope] ?? []).map((content, index) => ({
		id: `${scope}/doc-${index}`, kind: "knowledge", content,
	}));
}

async function main() {
	for (const scope of ["teamA", "teamB"]) {
		const context = new DemoContext({ scope, sources: [sourceFor(scope)] });
		context.add({ id: "question", kind: "message", role: "user", content: "When is deployment?" });
		console.log(scope, (await context.build("deployment")).messages);
	}
}
main().catch(error => { console.error(error); process.exitCode = 1; });
