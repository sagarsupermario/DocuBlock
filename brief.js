// ─── Build brief: the pipeline written as a spec to build from ───────────────
// One Markdown file a developer or coding agent can build the product from:
// what each step is told, what it receives and hands on, the code to write,
// the rules DocuBlock's engine applies around every step, the test cases, and
// the questions the design still leaves open. Assembled from the canvas only:
// no model call, so it's free and the same every time.

import { RUNTIME } from "./rules.js";
import { toolDefinitions, serverToolsFor } from "./tools.js";
import { modelLabel } from "./llm.js";
import { fence, projectTitle, download as save } from "./util.js";

const KIND_TEXT = { prompt: "model call", step: "code: write this", text: "text input", url: "URL input", file: "file input" };
const order = (a, b) => a.row - b.row || a.slot - b.slot;

// The pipeline as the brief (and the workspace export) reads it.
export function briefContext() {
  const graph   = window.DocuGraph.snapshot();
  const blocks  = [...graph.blocks].sort(order);
  const byId    = Object.fromEntries(blocks.map(b => [b.id, b]));
  const forward = graph.edges.filter(e => !e.back && byId[e.from] && byId[e.to]);
  const back    = graph.edges.filter(e => e.back && byId[e.from] && byId[e.to]);
  const inputs  = blocks.filter(b => ["text", "url", "file"].includes(b.kind));
  const steps   = blocks.filter(b => b.kind === "prompt" || b.kind === "step");
  const cases   = window.DocuCases?.list() ?? [];
  const checks  = Object.fromEntries(steps.map(b => [b.id, window.DocuCases?.checkLines(b.id) ?? []]));
  return { byId, forward, back, inputs, steps, cases, checks, library: !!graph.library };
}

export function buildBrief() {
  const ctx     = briefContext();
  const project = projectTitle();

  return [
    `# ${project}: build brief`,
    `Exported from DocuBlock on ${new Date().toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" })}. Everything here comes from the pipeline as drawn. Prompts are quoted exactly as the model receives them.`,
    overview(ctx),
    inputsSection(ctx),
    stepsSection(ctx),
    checksSection(ctx),
    casesSection(ctx),
    runtimeSection(ctx),
    toolsSection(ctx),
    questionsSection(ctx),
  ].filter(Boolean).join("\n\n") + "\n";
}

export function download() {
  const safe = projectTitle().replace(/[^a-z0-9_\-\s]/gi, "").trim().replace(/\s+/g, "_") || "untitled_project";
  save(new Blob([buildBrief()], { type: "text/markdown;charset=utf-8" }), `${safe}_build_brief.md`);
}

// ─── Sections ────────────────────────────────────────────────────────────────
function overview({ steps, inputs, forward, back, byId, library }) {
  const models = steps.filter(b => b.kind === "prompt").length;
  const code = steps.length - models;
  if (library) return [
    "## How it fits together",
    `${plural(inputs.length, "input")} and a library of ${plural(steps.length, "skill")}: ${plural(models, "model call")} and ${plural(code, "code step")}. There are no fixed steps. For each request, the agent chooses the skills it needs by their descriptions, in order, and runs them one after another. Designed and tested in DocuBlock with ${modelLabel()}.`,
    "Read the diagram top to bottom. Slanted boxes are inputs, plain boxes are model calls, double-edged boxes are code to write. Dotted lines lead to skills the agent may choose.",
    "```mermaid\nflowchart TD\n" + libraryMermaid(byId) + "\n```",
  ].join("\n\n");
  return [
    "## How it fits together",
    `${plural(inputs.length, "input")}, then ${plural(steps.length, "step")}: ${plural(models, "model call")} and ${plural(code, "code step")}. Designed and tested in DocuBlock with ${modelLabel()}.`,
    "Read the diagram top to bottom. Slanted boxes are inputs, plain boxes are model calls, double-edged boxes are code to write. A thick arrow runs the next step once per item; a dotted arrow is a review loop.",
    "```mermaid\nflowchart TD\n" + mermaid(byId, forward, back) + "\n```",
  ].join("\n\n");
}

function mermaid(byId, forward, back) {
  const ids = Object.keys(byId);
  const node = (id) => `n${ids.indexOf(id)}`;
  const label = (s) => `"${String(s).replace(/"/g, "#quot;").replace(/\s+/g, " ").slice(0, 60)}"`;
  const lines = Object.values(byId).map(b => {
    const n = node(b.id), t = label(b.title);
    return b.kind === "prompt" ? `  ${n}[${t}]` : b.kind === "step" ? `  ${n}[[${t}]]` : `  ${n}[/${t}/]`;
  });
  forward.forEach(e => {
    const route = isRoute(e, byId, forward);
    const text = [e.each && "for each", route && (e.when ? `when: ${e.when}` : "route"), e.shape].filter(Boolean).join(" · ");
    const [a, b] = e.each ? ["==", "==>"] : ["--", "-->"];
    lines.push(text ? `  ${node(e.from)} ${a} ${label(text)} ${b} ${node(e.to)}` : `  ${node(e.from)} ${b} ${node(e.to)}`);
  });
  back.forEach(e => lines.push(`  ${node(e.from)} -. ${label(`review loop · max ${byId[e.from].maxPasses ?? 3} passes`)} .-> ${node(e.to)}`));
  return lines.join("\n");
}

function libraryMermaid(byId) {
  const blocks = Object.values(byId), ids = Object.keys(byId);
  const node = (id) => `n${ids.indexOf(id)}`;
  const label = (s) => `"${String(s).replace(/"/g, "#quot;").replace(/\s+/g, " ").slice(0, 60)}"`;
  const lines = blocks.map(b => b.kind === "prompt" ? `  ${node(b.id)}[${label(b.title)}]` : b.kind === "step" ? `  ${node(b.id)}[[${label(b.title)}]]` : `  ${node(b.id)}[/${label(b.title)}/]`);
  lines.push(`  pick{{"Choose skills"}}`);
  blocks.filter(b => !["prompt", "step"].includes(b.kind)).forEach(b => lines.push(`  ${node(b.id)} --> pick`));
  blocks.filter(b => ["prompt", "step"].includes(b.kind)).forEach(b => lines.push(`  pick -.-> ${node(b.id)}`));
  return lines.join("\n");
}

function inputsSection({ inputs }) {
  if (!inputs.length) return null;
  return ["## Inputs", "What the pipeline starts from. The values are the examples it was tested with.",
    ...inputs.map(b => {
      const head = `### ${b.title} (${KIND_TEXT[b.kind]}${b.reference ? ", reference: the same every run" : ""})`;
      if (b.kind === "url")  return `${head}\n\n${b.url ? `Example: ${b.url}` : "No example URL yet."}`;
      if (b.kind === "file") return `${head}\n\n${b.file ? `Example: ${b.file.name} (${b.file.kind}). Text files are sent as text; images and PDFs as image or document content.` : "No example file yet."}`;
      return `${head}\n\n${b.text ? fence(b.text) : "Empty."}`;
    })].join("\n\n");
}

function stepsSection(ctx) {
  const { steps, library } = ctx;
  if (!steps.length) return null;
  return [library ? "## Skills" : "## Steps",
    library ? "In canvas order. A request uses only the skills it needs, in the order the agent chooses." : "In the order they appear, top to bottom. Steps in the same row don't depend on each other and can run at the same time.",
    ...steps.map((b, i) => b.kind === "prompt" ? promptStep(b, i + 1, ctx) : codeStep(b, i + 1, ctx))].join("\n\n");
}

function promptStep(b, n, ctx) {
  const parts = [`### ${n}. ${b.title} (model call)`, ...descriptionLine(b, ctx), receives(b, ctx), handsOn(b, ctx)];
  const then = thenText(b, ctx);
  if (then) parts.push(then);
  if (b.tools?.length) parts.push(`**Tools:** ${b.tools.map(t => `\`${t}\``).join(", ")}${b.requireTool ? `. It must call at least one before answering, so its system prompt ends with: “${RUNTIME.requireToolNote}”` : ""}. Definitions are under Tools below.`);
  const revisedBy = ctx.back.filter(e => e.to === b.id);
  if (revisedBy.length) parts.push(`**When sent back:** on a revision pass its message also holds its previous output and the feedback from ${names(revisedBy.map(e => e.from), ctx)}, in the tags shown under Runtime rules.`);
  parts.push("**System prompt**", b.system ? fence(b.system) : "_Not written yet._");
  return parts.join("\n\n");
}

function codeStep(b, n, ctx) {
  return [
    `### ${n}. ${b.title} (code: write this)`,
    "No model call. Write this as ordinary code.",
    ...descriptionLine(b, ctx),
    `**What it does**\n\n${b.contract ? quote(b.contract) : "_Not described yet._"}`,
    receives(b, ctx), handsOn(b, ctx),
    b.sample?.trim()
      ? `**Sample result.** DocuBlock's test runs used this in place of the real code. Use it as a test fixture:\n\n${fence(b.sample.trim())}`
      : "**Sample result:** none. DocuBlock's test runs passed this step's input straight on.",
  ].join("\n\n");
}

// A Description isn't part of the step's prompt: whatever picks the skill or
// route reads it. Shown for every step that has one.
function descriptionLine(b, { library }) {
  if (b.description) return [`**Description:** ${b.description}`];
  return library ? ["**Description:** _not written yet: the agent falls back to the first line of its instructions._"] : [];
}

function receives(b, { forward, byId, library }) {
  if (library) {
    const own = forward.filter(e => e.to === b.id).map(e => byId[e.from]).filter(x => x && x.kind !== "prompt" && x.kind !== "step");
    return `**Receives:** the shared inputs${own.length ? `, its own ${own.map(x => `**${x.title}**`).join(", ")}` : ""}, and the results of the skills used before it in this request, in that order.`;
  }
  const ins = forward.filter(e => e.to === b.id);
  if (!ins.length) return `**Receives:** nothing; it starts from its instructions alone (the message is “${RUNTIME.emptyMessage}”).`;
  return "**Receives**\n" + ins.map(e => {
    const src = byId[e.from];
    const what = ["prompt", "step"].includes(src.kind) ? `the output of **${src.title}**` : `**${src.title}** (${KIND_TEXT[src.kind]})`;
    return `- ${what}${e.shape ? `, shaped \`${e.shape}\`` : ""}${e.each ? ". **Runs once for each item in it.**" : ""}`;
  }).join("\n");
}

function handsOn(b, { forward, byId, library }) {
  if (library) return "**Hands on:** its result goes to the skills used after it. The last skill's result is the answer to the request.";
  const outs = forward.filter(e => e.from === b.id);
  if (!outs.length) return "**Hands on:** nothing. Its output is a final result of the pipeline.";
  return "**Hands on**\n" + outs.map(e => `- to **${byId[e.to].title}**${e.shape ? `: \`${e.shape}\`` : ""}`).join("\n");
}

function thenText(b, ctx) {
  const { forward, back, byId } = ctx;
  const outs = forward.filter(e => e.from === b.id && ["prompt", "step"].includes(byId[e.to].kind));
  const parts = [];
  if (b.branch === "choose" && outs.length > 1) {
    parts.push("**Then: chooses one next step.** A separate routing call (see Runtime rules) reads this step's output and picks one route. Only that step runs; the others, and anything only they feed, are skipped.\n\n"
      + "| Route | Taken when (its Description) |\n| --- | --- |\n" + outs.map(e => `| ${cell(byId[e.to].title)} | ${cell(e.when || "_(no Description: the router falls back to the first line of that step's prompt)_")} |`).join("\n"));
  } else if (outs.length > 1) {
    parts.push(`**Then:** its output goes to all ${outs.length} next steps, which can run at the same time.`);
  }
  back.filter(e => e.from === b.id).forEach(e => parts.push(
    `**Then: reviews ${byId[e.to].title}.** After it writes its review, a separate decision call (see Runtime rules) approves the work or sends it back. `
    + `Sent back, **${byId[e.to].title}** and every step after it run again with the feedback. At most ${b.maxPasses} passes in all. `
    + `On the last one its system prompt ends with: “${RUNTIME.finalPassNote}”`));
  return parts.join("\n\n");
}

function checksSection({ steps, checks }) {
  const checked = steps.filter(b => checks[b.id].length);
  if (!checked.length) return null;
  const describe = window.DocuCases?.describeCheck ?? (l => l);
  const line = (l) => {
    const c = window.DocuCases?.parseCheck(l);
    const text = `- [ ] ${describe(l)}`;
    return c?.type === "code" ? `${text}\n\n${fence(c.args[1], "js").replace(/^/gm, "  ")}` : text;
  };
  return ["## Acceptance checks", "What good output looks like, step by step. Each one holds for every test case and gives an exact yes or no in code.",
    ...checked.map(b => `**${b.title}**\n` + checks[b.id].map(line).join("\n"))].join("\n\n");
}

function casesSection({ cases, inputs }) {
  if (!cases.length) return null;
  const titles = Object.fromEntries(inputs.map(b => [b.id, b.title]));
  return ["## Test cases", "Inputs the pipeline was tested on. Each one should pass every acceptance check above.",
    ...cases.map(c => [`### ${c.name}`, ...Object.entries(c.inputs).filter(([id]) => titles[id])
      .map(([id, v]) => `**${titles[id]}**\n\n${v ? fence(window.DocuCases.plainText(v)) : "Empty."}`)].join("\n\n"))].join("\n\n");
}

function runtimeSection({ steps, back, forward, byId, library }) {
  const usesEach = forward.some(e => e.each);
  const usesRoute = forward.some(e => isRoute(e, byId, forward));
  const parts = [
    "## Runtime rules",
    "What DocuBlock's engine does around every step. Reproduce these to get the same behaviour the pipeline was tested with.",
    library
      ? `**1. Order.** First, one call chooses the skills this request needs, in order (Choosing skills, below). Then the chosen skills run one at a time in that order. Skills not chosen don't run.`
      : `**1. Order.** A step runs once every step that feeds it has finished or been skipped, and at least one of them actually sent it work. Steps that don't depend on each other run at the same time.`,
    `**2. A model call is an agent loop.** The system prompt is the step's text. Chips from the phrase library become XML tags named after their category, for example \`<rules>…</rules>\`. The model may call its tools; every call is run and its result sent back, and this repeats until the model answers without calling a tool, for at most ${RUNTIME.maxTurns} turns.`,
    `**3. The message each step receives**, built from ${library ? "the shared inputs, then the inputs linked to that skill, then the results of the skills used before it" : "its incoming arrows in row order"}:\n\n` + fence([
      RUNTIME.input("Source step or input title", "its output or text"),
      RUNTIME.document("File input title", "notes.txt", "the file's text"),
      ...(usesEach ? [RUNTIME.item("Source step title", 2, 5, "one item")] : []),
      ...(back.length ? [RUNTIME.previous("this step's previous output"), RUNTIME.feedback("Reviewer title", "the feedback")] : []),
    ].join("\n\n")) + `\n\nA URL input on Claude becomes \`${RUNTIME.input("URL input title", "Read this web page with web_fetch before you answer: https://…").replace(/\n/g, " ")}\` and the step gets the web_fetch tool. Images and PDFs are sent as image and document content blocks. A step with no incoming arrows gets “${RUNTIME.emptyMessage}”`,
  ];
  if (library) parts.push(
    "**4. Choosing skills.** A separate call with this system prompt:\n\n" + fence(RUNTIME.skillsSystem)
    + "\n\nIts message: the shared inputs, then each skill's description. Inputs linked to one skill are that skill's own files, so the chooser doesn't see them:\n\n"
    + fence(RUNTIME.skillsUser(RUNTIME.input("Request", "the request"), [{ name: "Skill A", description: "its Description" }, { name: "Skill B", description: "its Description" }]))
    + "\n\nIt must call this tool. If it names no valid skill, every skill runs, in canvas order.\n\n"
    + fence(JSON.stringify(RUNTIME.skillsTool(["Skill A", "Skill B"]), null, 2), "json"));
  if (usesRoute) parts.push(
    "**4. Routing.** A separate call with this system prompt:\n\n" + fence(RUNTIME.routerSystem)
    + "\n\nIts message:\n\n" + fence(RUNTIME.routerUser("the step's output", [{ name: "Route A", description: "the next step's Description" }, { name: "Route B", description: "the next step's Description" }]))
    + "\n\nIt must call this tool. If it names no valid route, the first route is used.\n\n" + fence(JSON.stringify(RUNTIME.routeTool(["Route A", "Route B"]), null, 2), "json"));
  if (back.length) parts.push(
    "**5. Review loops.** After the reviewing step writes its review, a separate call with this system prompt decides:\n\n" + fence(RUNTIME.reviewSystem)
    + "\n\nIts message:\n\n" + fence(RUNTIME.reviewUser("Reviewer title", "the review", 1, 3))
    + "\n\nIt must call this tool. On “revise”, the reviewed step gets the feedback and its previous output, and it and every step after it run again. An unclear decision counts as approval. The last allowed pass can't send work back.\n\n" + fence(JSON.stringify(RUNTIME.reviewTool, null, 2), "json"));
  if (usesEach) parts.push(
    `**6. For each.** The arrow's content is split into items: a JSON list, or the first list inside a JSON object; otherwise \`<item>\` tags; otherwise one item per non-empty line, with bullets removed. The step runs once per item, with the item in place of that arrow's content. The results are combined into a JSON list when every result is JSON, and otherwise into numbered \`<result item="n">\` tags. No items means nothing runs, and the step passes on an empty list, \`[]\`. DocuBlock's test runs stop at ${RUNTIME.maxItems} items; the real product decides its own limit.`);
  if (steps.some(b => b.kind === "step")) parts.push(
    "**7. Code steps** are stand-ins in DocuBlock: a test run returns the step's sample result, or passes its input straight on. The real code replaces them.");
  let n = 0;   // number only the rules this pipeline uses
  return parts.map(p => p.replace(/^\*\*\d\. /, () => `**${++n}. `)).join("\n\n");
}

function toolsSection({ steps, inputs }) {
  const ids = [...new Set(steps.flatMap(b => b.tools ?? []))];
  if (!ids.length) return null;
  const files = inputs.filter(b => b.kind === "file" && b.file).map(b => b.file.name);
  const defs = [...toolDefinitions(ids, { files, provider: "claude" }), ...serverToolsFor(ids, "claude")];
  return ["## Tools", "Tool definitions as sent to Claude. `web_fetch` is Anthropic's server tool, so Claude runs it; the others are client tools your code runs and answers with a `tool_result`.",
    fence(JSON.stringify(defs, null, 2), "json")].join("\n\n");
}

// Gaps a builder would otherwise have to ask about.
function questionsSection(ctx) {
  const q = openQuestions(ctx);
  return ["## Open questions", q.length ? "Gaps the design leaves open. Answer these before building, or decide them while building." : "None found.",
    ...(q.length ? [q.map(x => `- ${x}`).join("\n")] : [])].join("\n\n");
}

export function openQuestions({ steps, forward, byId, inputs, cases, checks, library } = briefContext()) {
  const q = [];
  if (library) steps.filter(b => !b.description).forEach(b => q.push(`**${b.title}** has no Description, so the agent can't tell when to choose it.`));
  steps.forEach(b => {
    if (b.kind === "prompt" && !b.system) q.push(`**${b.title}** has no instructions. What should it do?`);
    if (b.kind === "prompt" && window.DocuBlanks?.find(b.system ?? "").length) q.push(`**${b.title}** still has unfilled blanks from the phrase library.`);
    if (b.kind === "step" && !b.contract) q.push(`**${b.title}** is a code step with no description. What does it take in and give back?`);
    else if (b.kind === "step" && !/\b(fail|error|invalid|missing|throw|reject|retry|timeout)/i.test(b.contract)) q.push(`**${b.title}**: when does it fail, and what should happen then?`);
  });
  forward.forEach(e => {
    const from = byId[e.from], to = byId[e.to];
    const runs = (x) => x.kind === "prompt" || x.kind === "step";
    if (!e.shape && runs(from) && (from.kind === "step" || to.kind === "step" || e.each))
      q.push(`The arrow from **${from.title}** to **${to.title}** has no data shape. What exactly does it carry?`);
    if (isRoute(e, byId, forward) && !e.when) q.push(`The route from **${from.title}** to **${to.title}** has nothing to say when it's taken: **${to.title}** has no Description. When should it be taken?`);
    // A route target that another step also feeds runs even when the router picks another route.
    if (isRoute(e, byId, forward)) {
      const others = forward.filter(x => x.to === e.to && x.from !== e.from && runs(byId[x.from]));
      if (others.length) q.push(`**${to.title}** is a route from **${from.title}**, but ${others.map(x => `**${byId[x.from].title}**`).join(" and ")} also ${others.length === 1 ? "feeds" : "feed"} it, so it runs even when the router picks another route. Is that intended?`);
    }
  });
  steps.filter(b => b.kind === "prompt" && !forward.some(e => e.from === b.id) && !forward.some(e => e.to === b.id && e.shape) && !checks[b.id].length && !/matching this shape/.test(b.system ?? ""))
    .forEach(b => q.push(`**${b.title}** produces a final result, but nothing says what shape it takes or what makes it good. Add a JSON output phrase or a check.`));
  inputs.filter(b => (b.kind === "text" && !b.text) || (b.kind === "url" && !b.url)).forEach(b => q.push(`The input **${b.title}** is empty. Add an example value.`));
  const unchecked = steps.filter(b => b.kind === "prompt" && !checks[b.id].length);
  if (unchecked.length) q.push(`No acceptance checks on ${unchecked.map(b => `**${b.title}**`).join(", ")}. How will anyone know ${unchecked.length === 1 ? "its" : "their"} output is right?`);
  if (!cases.length) q.push("There are no test cases. Save at least an easy one, a tricky one, and one with broken input.");
  else if (!cases.some(c => /broken|empty|invalid|bad|edge|missing|error|malformed/i.test(c.name)))
    q.push("No test case covers bad input. What should happen when the input is empty, malformed or off-topic?");
  return q;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────
function isRoute(e, byId, forward) {
  const from = byId[e.from];
  return from?.kind === "prompt" && from.branch === "choose"
    && forward.filter(x => x.from === from.id && ["prompt", "step"].includes(byId[x.to]?.kind)).length > 1;
}

const quote  = (t) => t.split("\n").map(l => `> ${l}`).join("\n");
const cell   = (t) => String(t).replace(/\|/g, "\\|").replace(/\n/g, " ");
const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
const names  = (ids, { byId }) => ids.map(id => `**${byId[id].title}**`).join(" and ");

window.DocuBrief = { build: buildBrief, download };
