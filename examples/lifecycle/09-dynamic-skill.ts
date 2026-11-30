import { DemoContext } from "./runtime";

async function main() {
  const context = new DemoContext({ system: "Apply the active task guidance." });
  context.add({ id: "question", kind: "message", role: "user", content: "Review the change, then prepare deployment." });
  context.add({ id: "review-skill", kind: "skill", content: "Review for correctness and missing checks.", enabled: true });
  context.add({ id: "deploy-skill", kind: "skill", content: "Prepare rollback and release steps.", enabled: false });
  const review = await context.build("Review the change");
  context.update("review-skill", { enabled: false });
  context.update("deploy-skill", { enabled: true });
  const deploy = await context.build("Prepare deployment");
  console.log({ review, deploy });
}
main().catch(error => { console.error(error); process.exitCode = 1; });
