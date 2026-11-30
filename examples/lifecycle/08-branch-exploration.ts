import { DemoContext } from "./runtime";

async function main() {
  const mainContext = new DemoContext({ system: "Compare implementation options." });
  mainContext.add({ id: "question", kind: "message", role: "user", content: "How should we cache results?" });
  const alternative = mainContext.fork();
  mainContext.add({ id: "choice", kind: "knowledge", content: "Option A: process-local cache." });
  alternative.add({ id: "choice", kind: "knowledge", content: "Option B: shared Redis cache." });
  console.log({
    local: await mainContext.build("Evaluate local caching"),
    shared: await alternative.build("Evaluate shared caching"),
  });
}
main().catch(error => { console.error(error); process.exitCode = 1; });
