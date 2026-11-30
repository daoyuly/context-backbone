import { DemoContext } from "./runtime";

async function main() {
  const context = new DemoContext({ system: "Use the calculator when needed." });
  context.add({ id: "calculator", kind: "tool", content: "calculator" });
  context.add({ id: "question", kind: "message", role: "user", content: "What is 6 times 7?" });
  const beforeTool = await context.build("Calculate 6 times 7");
  if (!beforeTool.tools.includes("calculator")) throw new Error("Calculator unavailable");
  // The host owns tool execution; this deterministic calculator stands in for it.
  context.add({ id: "call", kind: "message", role: "assistant", content: "Call calculator: 6 * 7" });
  const toolResult = 6 * 7;
  context.add({ id: "result", kind: "message", role: "tool", content: String(toolResult) });
  const afterTool = await context.build("Answer using the tool result");
  const observedResult = afterTool.messages.find(message => message.role === "tool");
  if (!observedResult) throw new Error("Tool result missing from context");
  const reply = `The result is ${observedResult.content}.`;
  context.add({ id: "reply", kind: "message", role: "assistant", content: reply });
  console.log({ beforeTool, afterTool, reply });
}
main().catch(error => { console.error(error); process.exitCode = 1; });
