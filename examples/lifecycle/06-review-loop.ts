import { DemoContext } from "./runtime";

async function main() {
  const context = new DemoContext({ system: "Revise the draft using review feedback." });
  context.add({ id: "request", kind: "message", role: "user", content: "Draft a release announcement." });
  const draftView = await context.build("Draft the announcement");
  context.add({ id: "draft", kind: "message", role: "assistant", content: "The release is available." });
  // A deterministic reviewer supplies feedback; no model is called.
  context.add({ id: "review", kind: "knowledge", content: "Add the version number: 1.0." });
  const revisionView = await context.build("Revise after review");
  const revised = revisionView.messages.some(message => message.content.includes("1.0"))
    ? "Version 1.0 is available." : "The release is available.";
  console.log({ draftView, revisionView, revised });
}
main().catch(error => { console.error(error); process.exitCode = 1; });
