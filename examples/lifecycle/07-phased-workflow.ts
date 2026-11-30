import { DemoContext } from "./runtime";

async function main() {
  const context = new DemoContext({ system: "Follow the active workflow phase." });
  context.add({ id: "task", kind: "message", role: "user", content: "Implement a login endpoint." });
  context.add({ id: "design-rule", kind: "instruction", content: "Describe API contracts first.", phase: "design" });
  context.add({ id: "implementation-rule", kind: "instruction", content: "Implement the approved contract.", phase: "implementation" });
  const design = await context.build("Design login", "design");
  context.add({ id: "contract", kind: "state", content: "POST /login accepts credentials." });
  const implementation = await context.build("Implement login", "implementation");
  console.log({ design, implementation });
}
main().catch(error => { console.error(error); process.exitCode = 1; });
