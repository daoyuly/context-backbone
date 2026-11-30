import { DemoContext } from "./runtime";

async function main() {
  const context = new DemoContext({ system: "Remember the user's stated preference." });
  context.add({ id: "u1", kind: "message", role: "user", content: "I prefer TypeScript." });
  const first = await context.build("Acknowledge preference");
  context.add({ id: "a1", kind: "message", role: "assistant", content: "I will use TypeScript." });
  context.add({ id: "u2", kind: "message", role: "user", content: "Which language should the example use?" });
  const second = await context.build("Answer using conversation history");
  const reply = second.messages.some(message => message.content.includes("prefer TypeScript")) ? "TypeScript." : "Unknown.";
  console.log({ first, second, reply });
}
main().catch(error => { console.error(error); process.exitCode = 1; });
