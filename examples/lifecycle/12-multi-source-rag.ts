import { DemoContext, type Source } from "./runtime";

const handbook: Source = async query => query.includes("deploy")
	? [{ id: "handbook/deploy", kind: "knowledge", content: "Handbook: deployments require review." }] : [];
const incidents: Source = async query => query.includes("deploy")
	? [{ id: "incidents/42", kind: "knowledge", content: "Incident 42: verify database migrations before deployment." }] : [];

async function main() {
	const context = new DemoContext({ sources: [handbook, incidents] });
	context.add({ id: "question", kind: "message", role: "user", content: "What should I check before deployment?" });
	const view = await context.build("deploy");
	console.log("Combined evidence:", view.messages);
	console.log("Source IDs:", view.included.filter(id => id !== "question"));
}
main().catch(error => { console.error(error); process.exitCode = 1; });
