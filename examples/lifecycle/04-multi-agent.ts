import { DemoContext } from "./runtime";

async function main() {
  const researcher = new DemoContext({ system: "Research the requested topic." });
  researcher.add({ id: "task", kind: "message", role: "user", content: "Explain context windows." });
  const researchView = await researcher.build("Research context windows");
  const notes = "A context window limits the tokens in one model request.";
  const writer = new DemoContext({ system: "Write a short answer using the provided notes." });
  writer.add({ id: "notes", kind: "knowledge", content: notes });
  writer.add({ id: "task", kind: "message", role: "user", content: "Explain context windows." });
  const writingView = await writer.build("Write an explanation");
  const reply = writingView.messages.some(message => message.content.includes("limits the tokens")) ? notes : "No research available.";
  console.log({ researchView, writingView, reply });
}
main().catch(error => { console.error(error); process.exitCode = 1; });
