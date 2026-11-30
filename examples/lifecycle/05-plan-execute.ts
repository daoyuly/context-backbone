import { DemoContext } from "./runtime";

async function main() {
  const context = new DemoContext({ system: "Follow the current plan." });
  context.add({ id: "goal", kind: "message", role: "user", content: "Prepare a release checklist." });
  const planningView = await context.build("Plan the release");
  const plan = ["Review changes", "Prepare release notes", "Request approval"];
  context.add({ id: "plan", kind: "state", content: plan.join("; ") });
  for (const [index, step] of plan.entries()) {
    const view = await context.build(`Execute: ${step}`);
    console.log({ step, view });
    context.add({ id: `result-${index}`, kind: "message", role: "assistant", content: `Simulated completion: ${step}` });
  }
  console.log({ planningView, finalView: await context.build("Summarize the completed plan") });
}
main().catch(error => { console.error(error); process.exitCode = 1; });
