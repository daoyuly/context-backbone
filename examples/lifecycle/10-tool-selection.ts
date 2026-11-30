import { DemoContext } from "./runtime";

async function main() {
  const context = new DemoContext({ system: "Use only tools made available for the current step." });
  context.add({ id: "search", kind: "tool", content: "search_code", enabled: true });
  context.add({ id: "write", kind: "tool", content: "write_file", enabled: false });
  context.add({ id: "request", kind: "message", role: "user", content: "Find and fix the configuration." });
  const inspect = await context.build("Find the configuration");
  context.update("search", { enabled: false });
  context.update("write", { enabled: true });
  context.add({ id: "finding", kind: "knowledge", content: "The configuration is in app.json." });
  const edit = await context.build("Update the configuration");
  console.log({ inspectTools: inspect.tools, editTools: edit.tools, edit });
}
main().catch(error => { console.error(error); process.exitCode = 1; });
