import { DemoContext } from "./runtime";

async function main() {
  const context = new DemoContext({ system: "Answer concisely." });
  context.add({ id: "question", kind: "message", role: "user", content: "What is RAG?" });
  const view = await context.build("Explain RAG");
  // The host model is simulated; its input is the built view.
  const reply = view.messages.some(message => message.content.includes("RAG"))
    ? "RAG combines retrieval with generation." : "No question found.";
  context.add({ id: "reply", kind: "message", role: "assistant", content: reply });
  console.log({ view, reply });
}
main().catch(error => { console.error(error); process.exitCode = 1; });
