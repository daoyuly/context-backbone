// Exploratory single-process slice. It is not the ContextBackbone SDK or a security boundary.
const apiKey = process.env.GLM_API_KEY;
const model = process.env.GLM_MODEL;
const baseUrl = process.env.GLM_BASE_URL;
const mode = process.argv[2] || "context";
const maxChars = Number(process.env.CONTEXT_MAX_CHARS || 6000);
const maxCalls = 8;

if (!apiKey || !baseUrl || !model) throw new Error("Set GLM_API_KEY, GLM_BASE_URL, and GLM_MODEL before running this example.");
if (!["baseline", "context"].includes(mode)) throw new Error("Usage: node agent.mjs baseline|context");
if (!Number.isSafeInteger(maxChars) || maxChars < 1) throw new Error("CONTEXT_MAX_CHARS must be a positive integer.");

const instructions = "You are a project assistant. Use the available tool to check project facts before answering. Distinguish facts from assumptions and be concise.";
const files = Object.freeze({
  "auth.md": "Authentication uses short-lived access tokens. The API validates tokens on every request. Refresh tokens are rotated after use.",
  "deploy.md": "Production deploys run after tests pass. A deployment is rolled back when the health check fails for five minutes.",
  "owners.md": "The platform team owns authentication. The infrastructure team owns production deployments.",
});
const tools = [{
  type: "function",
  function: {
    name: "read_project_file",
    description: "Read a project reference file. Available names: auth.md, deploy.md, owners.md.",
    parameters: { type: "object", properties: { name: { type: "string", enum: Object.keys(files) } }, required: ["name"], additionalProperties: false },
  },
}];

// Each group is an entire user turn, including all associated function calls and outputs.
// This preserves the tool-call protocol when earlier turns are removed.
function buildView(groups) {
  const sizes = groups.map(group => JSON.stringify(group).length);
  const fixedChars = instructions.length + JSON.stringify(tools).length;
  const chosen = [];
  let used = fixedChars;
  for (let i = groups.length - 1; i >= 0; i--) {
    if (mode === "baseline" || used + sizes[i] <= maxChars || i === groups.length - 1) {
      chosen.push(i);
      used += sizes[i];
    } else break;
  }
  if (mode === "context" && used > maxChars) throw new Error("The current turn and fixed instructions exceed CONTEXT_MAX_CHARS; increase the limit.");
  chosen.reverse();
  return {
    input: chosen.flatMap(i => groups[i]),
    report: { mode, includedTurns: chosen.map(i => i + 1), excludedTurns: groups.map((_, i) => i).filter(i => !chosen.includes(i)).map(i => i + 1), estimatedCharacters: used, characterLimit: mode === "context" ? maxChars : null },
  };
}

function executeTool(call) {
  if (call.function?.name !== "read_project_file") return JSON.stringify({ error: "Unknown tool" });
  try {
    const args = JSON.parse(call.function.arguments);
    if (typeof args.name !== "string" || !Object.hasOwn(files, args.name)) return JSON.stringify({ error: "Unknown file" });
    return JSON.stringify({ name: args.name, content: files[args.name] });
  } catch {
    return JSON.stringify({ error: "Invalid tool arguments" });
  }
}

async function respond(input) {
  let response;
  try {
    const base = baseUrl.replace(/\/+$/, "");
    const endpoint = base.endsWith("/chat/completions") ? base : `${base}/chat/completions`;
    response = await fetch(endpoint, {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({ model, messages: [{ role: "system", content: instructions }, ...input], tools }),
      signal: AbortSignal.timeout(60000),
    });
  } catch (error) {
    const code = error.cause?.code;
    throw new Error(`GLM request failed: ${error.message}${code ? ` (${code})` : ""}`, { cause: error });
  }
  if (!response.ok) {
    // Do not print raw response bodies: providers may include sensitive request data.
    throw new Error(`GLM request failed with HTTP ${response.status}; check model access and credentials.`);
  }
  const data = await response.json();
  if (!data.choices?.[0]?.message || !["stop", "tool_calls"].includes(data.choices[0].finish_reason)) {
    throw new Error(`Incomplete model response: ${data.choices?.[0]?.finish_reason || "unknown"}`);
  }
  return data;
}

async function main() {
  const turns = [
    "For this conversation, the release codename is CEDAR-42. How are API access tokens validated? Check the project reference.",
    "Who owns authentication? Check the project reference.",
    "How does the production deployment rollback work? Check the project reference.",
    "Summarize who owns authentication, the token validation rule, and the release codename I gave you. Do not guess missing information; check project references when useful.",
  ];
  const groups = [];
  const calls = [];
  const started = performance.now();
  let status = "completed";
  let failure;
  try {
  for (const [turnIndex, prompt] of turns.entries()) {
    const group = [{ role: "user", content: prompt }];
    groups.push(group);
    let finished = false;
    for (let attempt = 0; attempt < maxCalls; attempt++) {
      const view = buildView(groups);
      const callStart = performance.now();
      const result = await respond(view.input);
      calls.push({ turn: turnIndex + 1, call: attempt + 1, ...view.report, durationMs: Math.round(performance.now() - callStart), usage: result.usage ?? null });
      const message = result.choices[0].message;
      group.push(message);
      const functionCalls = message.tool_calls ?? [];
      if (functionCalls.length === 0) {
        const text = message.content;
        if (!text) throw new Error("Model returned no final text or tool calls.");
        console.log(JSON.stringify({ turn: turnIndex + 1, answer: text }));
        finished = true;
        break;
      }
      for (const call of functionCalls) group.push({ role: "tool", tool_call_id: call.id, content: executeTool(call) });
    }
    if (!finished) throw new Error(`Turn ${turnIndex + 1} exceeded ${maxCalls} model calls.`);
  }
  } catch (error) {
    status = "failed";
    failure = error;
  } finally {
    const totalUsage = calls.reduce((sum, call) => ({ input_tokens: sum.input_tokens + (call.usage?.prompt_tokens ?? 0), output_tokens: sum.output_tokens + (call.usage?.completion_tokens ?? 0) }), { input_tokens: 0, output_tokens: 0 });
    console.log(JSON.stringify({ report: { status, error: failure?.message, mode, model, calls, totalUsage, totalDurationMs: Math.round(performance.now() - started), note: "Usage covers completed responses only; failed requests may also incur costs. Character budget is a local heuristic, not a token count or a production security boundary." } }, null, 2));
  }
  if (failure) throw failure;
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
