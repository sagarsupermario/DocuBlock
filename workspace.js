// ─── Workspace: the pipeline as an ICM folder ────────────────────────────────
// Export → Workspace (.zip). Interpretable Context Methodology: the folder
// structure does the orchestration. Numbered stage folders set the order;
// each has a CONTEXT.md contract (inputs, process, output, check, next); status
// lives on disk in check.md. One agent works the stages with only the files.
// https://github.com/RinDig/icm-architect
//
// Built from the same reading of the canvas as the Build brief, so the two
// never disagree.

import { briefContext, openQuestions } from "./brief.js";
import { zip } from "./zip.js";
import { slug, fence, projectTitle, download as save } from "./util.js";

const BUDGET = 8000;   // tokens a stage should load: its contract plus what it reads

export function buildWorkspace() {
  const ctx = briefContext();
  const project = projectTitle();
  const inDir = "00_inputs";
  const stages = stageFolders(ctx);
  const paths = filePaths(ctx, stages, inDir);
  const w = { ...ctx, project, stages, paths, inDir };

  const files = [
    { path: "AGENTS.md", text: agentsMd(w) },
    { path: "CLAUDE.md", text: "Read AGENTS.md: it routes everything in this workspace.\n" },
    { path: `${inDir}/CONTEXT.md`, text: inputsContext(w) },
    ...perRunInputs(w).map(b => ({ path: paths.input[b.id], text: inputValue(b) })),
    ...exampleFiles(w),
    ...ctx.inputs.filter(b => b.reference).map(b => ({ path: paths.input[b.id], text: inputValue(b) })),
  ];
  for (const b of ctx.steps) {
    const dir = stages[b.id];
    files.push({ path: `${dir}/CONTEXT.md`, text: stageContext(b, w) });
    files.push({ path: `${dir}/output/.gitkeep`, text: "" });
    if (b.kind === "step") files.push({ path: `_tools/${toolName(b, w)}`, text: toolScript(b, w) });
  }
  files.push({ path: "_shared/open-questions.md", text: questionsMd(w, files) });
  return files;
}

export function download() {
  const folder = slug(projectTitle()) || "workspace";
  save(zip(buildWorkspace().map(f => ({ path: `${folder}/${f.path}`, text: f.text }))), `${folder}-workspace.zip`);
}

// ─── Layout ──────────────────────────────────────────────────────────────────

// One numbered folder per row of steps; blocks sharing a row get a, b, c.
function stageFolders({ steps }) {
  const rows = [...new Set(steps.map(b => b.row))].sort((a, b) => a - b);
  const out = {};
  rows.forEach((row, i) => {
    const inRow = steps.filter(b => b.row === row).sort((a, b) => a.slot - b.slot);
    inRow.forEach((b, j) => {
      const n = String(i + 1).padStart(2, "0") + (inRow.length > 1 ? "abcdefghij"[j] ?? `-${j + 1}` : "");
      out[b.id] = `${n}_${slug(b.title) || "step"}`;
    });
  });
  return out;
}

function filePaths({ inputs, steps }, stages, inDir) {
  const input = {}, used = new Set();
  for (const b of inputs) {
    const dir = b.reference ? "_shared" : inDir;
    const base = b.kind === "file" && b.file?.name ? slug(b.file.name.replace(/\.[^.]+$/, "")) : slug(b.title) || b.kind;
    let name = `${dir}/${base}.md`, n = 2;
    while (used.has(name)) name = `${dir}/${base}-${n++}.md`;
    used.add(name);
    input[b.id] = name;
  }
  const output = Object.fromEntries(steps.map(b => [b.id, `${stages[b.id]}/output/result.md`]));
  return { input, output };
}

const perRunInputs = ({ inputs }) => inputs.filter(b => !b.reference);

function inputValue(b) {
  if (b.kind === "url")  return b.url ? `${b.url}\n` : "TODO: the URL to read.\n";
  if (b.kind === "file") return b.file?.text ? b.file.text : `TODO: the text of ${b.file?.name ?? "the file"}.\n`;
  return b.text ? `${b.text}\n` : "TODO: this input is empty.\n";
}

const source = (id, { byId, paths }) => byId[id].kind === "prompt" || byId[id].kind === "step" ? paths.output[id] : paths.input[id];
const toolName = (b, w) => `${w.stages[b.id].replace(/^\d+[a-z]?_/, "")}.mjs`;
const isRouter = (b, { forward, byId }) => b.branch === "choose" && forward.filter(e => e.from === b.id && runsBlock(byId[e.to])).length > 1;
const runsBlock = (b) => b?.kind === "prompt" || b?.kind === "step";
const tokens = (text) => Math.ceil(String(text).length / 4);

// ─── AGENTS.md: routes, holds no content ─────────────────────────────────────
function agentsMd({ project, steps, stages, inputs, cases }) {
  const lines = [
    `# ${project}`,
    "",
    `An ICM workspace exported from DocuBlock. The folders are the pipeline: ${steps.length} stage${steps.length === 1 ? "" : "s"}, worked in number order.`,
    "",
    "## Do a run",
    `1. Put this run's inputs in \`00_inputs/\`. Its \`CONTEXT.md\` says what each file holds${cases.length ? "; `00_inputs/examples/` has test cases to copy" : ""}.`,
    "2. Work the stages in number order. In each stage, read only its `CONTEXT.md` and the files it names.",
    "3. A stage is done when its `check.md` starts with `pass`. On `fail`, do what that stage's contract says, or stop and report.",
    "4. Stages with the same number and a letter (`03a_`, `03b_`) don't depend on each other.",
    "",
    "## Stages",
    "- `00_inputs/`: this run's inputs",
    ...steps.map(b => `- \`${stages[b.id]}/\`: ${b.title}${b.kind === "step" ? " (runs a script)" : ""}`),
    "",
    "## Elsewhere",
  ];
  if (inputs.some(b => b.reference)) lines.push("- `_shared/`: reference that stays the same every run");
  if (steps.some(b => b.kind === "step")) lines.push("- `_tools/`: scripts that code stages run, from the workspace root");
  lines.push("- `_shared/open-questions.md`: gaps in the design to settle", "",
    "## Status", "Status lives on disk: each stage's `check.md`. Nothing else records progress.", "");
  return lines.join("\n");
}

// ─── 00_inputs ───────────────────────────────────────────────────────────────
function inputsContext(w) {
  const runInputs = perRunInputs(w);
  const describe = (b) => b.kind === "url" ? "a URL, on one line" : b.kind === "file" ? `the text of a file, e.g. ${b.file?.name ?? "notes.txt"}` : "text";
  return [
    "---", `stage: ${w.inDir}`, "kind: inputs", `writes: [${runInputs.map(b => w.paths.input[b.id]).join(", ")}]`, "---", "",
    "# Inputs for this run", "",
    "## Inputs",
    runInputs.length ? runInputs.map(b => `- \`${w.paths.input[b.id]}\`: **${b.title}**, ${describe(b)}.`).join("\n") : "This pipeline has no per-run inputs.",
    "",
    "## Process",
    w.cases.length
      ? `Write this run's values into the files above, or copy a test case from \`${w.inDir}/examples/<case>/\`.`
      : "Write this run's values into the files above. The files hold the example the pipeline was designed with.",
    "",
    "## Check",
    `Every file above exists and isn't a TODO. Write \`${w.inDir}/check.md\` with \`pass\` on the first line, or \`fail: <which input is missing>\`.`,
    "",
    "## Next",
    `Continue with ${nextFolders(w.steps.filter(b => !w.forward.some(e => e.to === b.id && runsBlock(w.byId[e.from]))), w)}.`,
    "",
  ].join("\n");
}

function exampleFiles(w) {
  const runInputs = perRunInputs(w);
  return w.cases.flatMap(c => runInputs.filter(b => c.inputs[b.id] !== undefined).map(b => ({
    path: `${w.inDir}/examples/${slug(c.name) || "case"}/${w.paths.input[b.id].split("/").pop()}`,
    text: window.DocuCases.plainText(c.inputs[b.id]) + "\n",
  })));
}

// ─── Stage contracts ─────────────────────────────────────────────────────────
function stageContext(b, w) {
  const { forward, back, byId, stages, paths, checks } = w;
  const dir = stages[b.id];
  const ins = forward.filter(e => e.to === b.id);
  const outs = forward.filter(e => e.from === b.id);
  const each = ins.find(e => e.each);
  const revisedBy = back.filter(e => e.to === b.id);
  const reviews = back.filter(e => e.from === b.id);
  const working = ins.filter(e => !byId[e.from].reference);
  const reference = ins.filter(e => byId[e.from].reference);
  const reads = ins.map(e => source(e.from, w));

  const parts = [
    "---", `stage: ${dir}`, `kind: ${b.kind === "step" ? "code" : "model"}`,
    `reads: [${reads.join(", ")}]`, `writes: [${paths.output[b.id]}${each ? `, ${dir}/output/items/` : ""}, ${dir}/check.md]`, "---", "",
    `# ${b.title}`, "",
    "## Inputs",
  ];
  const line = (e) => {
    const src = byId[e.from];
    const what = runsBlock(src) ? `the result of **${src.title}**` : `**${src.title}**`;
    return `- \`${source(e.from, w)}\`: ${what}${e.shape ? `, shaped \`${e.shape}\`` : ""}.${e.each ? " Run the process once for each item in it." : ""}`;
  };
  if (!ins.length) parts.push("Nothing. This stage works from its process alone.");
  if (working.length) parts.push("Working:", ...working.map(line));
  if (reference.length) parts.push("", "Reference:", ...reference.map(line));
  if (ins.some(e => isRouter(byId[e.from], w)))
    parts.push("", "Run this stage only if a router before it chose it (its `check.md` names this folder on its `next:` line), or if another stage feeding it has a result.");
  if (revisedBy.length)
    parts.push("", `When sent back: ${revisedBy.map(e => `\`${stages[e.from]}/check.md\``).join(" and ")} holds the feedback. Read it with your previous \`${paths.output[b.id]}\`, apply each point, and overwrite the result.`);

  parts.push("", "## Process");
  if (b.kind === "step") {
    parts.push(
      `Run \`node _tools/${toolName(b, w)}\` from the workspace root. It reads the inputs above and writes \`${paths.output[b.id]}\`.`, "",
      "What the script does:", "",
      (b.contract || "TODO: describe what this step takes in, what it gives back, and when it fails.").split("\n").map(l => `> ${l}`).join("\n"));
  } else {
    if (each) parts.push(`Take the items in \`${source(each.from, w)}\`: a JSON list, \`<item>\` tags, or one per line. For each one, follow the instructions below with that item in place of the whole file, and write the result to \`${dir}/output/items/item-01.md\`, \`item-02.md\` and so on. Then combine them into \`${paths.output[b.id]}\`: a JSON list if every result is JSON, otherwise numbered sections. If there are no items, write \`[]\` and skip the instructions.`, "");
    parts.push("Follow these instructions:", "", fence(b.system || "TODO: this step has no instructions yet."));
    if (b.tools?.length) parts.push("", `Tools it may use: ${b.tools.map(t => `\`${t}\``).join(", ")}${b.requireTool ? ". Use at least one before writing the result." : "."}`);
  }

  parts.push("", "## Output");
  parts.push(`\`${paths.output[b.id]}\`${outs.length ? `, read by ${outs.map(e => `**${byId[e.to].title}**${e.shape ? ` as \`${e.shape}\`` : ""}`).join(", ")}.` : ". It's a final result of the pipeline."}`);

  parts.push("", "## Check");
  const describe = window.DocuCases?.describeCheck ?? (l => l);
  const list = checks[b.id] ?? [];
  if (reviews.length) {
    const target = reviews.map(e => `\`${stages[e.to]}/\``).join(" and ");
    parts.push(
      "This stage reviews earlier work. Decide: approve, or send it back.",
      `- Approve: \`check.md\` starts with \`pass\`.`,
      `- Send back: \`check.md\` starts with \`fail:\` followed by specific, actionable feedback. Then redo ${target} and every stage after it, and review again.`,
      `- Keep a \`passes: n\` line in \`check.md\`. At most ${b.maxPasses} passes in all. On the last one, approve and record anything unresolved in the result instead of failing.`);
  } else if (list.length) {
    parts.push("The result must meet every one of these:", ...list.map(l => {
      const c = window.DocuCases?.parseCheck(l);
      const text = `- ${describe(l)}`;
      return c?.type === "code" ? `${text}. It passes when this returns true:\n\n${fence(c.args[1], "js").replace(/^/gm, "  ")}` : text;
    }));
  } else {
    parts.push("No checks were set in DocuBlock. TODO: say what a person, script or model confirms before the next stage.");
  }
  parts.push(`Write \`${dir}/check.md\`: first line \`pass\`, or \`fail: <why>\`.`);

  parts.push("", "## Next");
  const nextSteps = outs.filter(e => runsBlock(byId[e.to]));
  if (isRouter(b, w)) {
    parts.push("Choose exactly one next stage, the one whose description fits the result, and write it on the second line of `check.md` as `next: <folder>`:",
      ...nextSteps.map(e => `- \`${stages[e.to]}/\`: ${e.when || "TODO: give this stage a Description in DocuBlock, saying when to take this route."}`),
      "Skip the stages not chosen, unless another stage also feeds them.");
  } else if (nextSteps.length) {
    parts.push(`Continue with ${nextFolders(nextSteps.map(e => byId[e.to]), w)}.`);
  } else {
    parts.push("None: this stage's result is final. The run is done when every final stage has passed.");
  }
  return parts.join("\n") + "\n";
}

function nextFolders(blocks, { stages }) {
  const list = blocks.map(b => `\`${stages[b.id]}/\``);
  if (!list.length) return "nothing: there are no stages";
  return list.length === 1 ? list[0] : `${list.slice(0, -1).join(", ")} and ${list.at(-1)} (in any order)`;
}


// ─── _tools: code steps as scripts ───────────────────────────────────────────
function toolScript(b, w) {
  const ins = w.forward.filter(e => e.to === b.id).map(e => source(e.from, w));
  const out = w.paths.output[b.id];
  const sample = (b.sample ?? "").trim();
  return [
    `// ${b.title}: a code stage, exported from DocuBlock. Run from the workspace root:`,
    `//   node _tools/${toolName(b, w)}`,
    "//",
    ...(b.contract || "TODO: describe what this step takes in, what it gives back, and when it fails.").split("\n").map(l => `// ${l}`.trimEnd()),
    "",
    `import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";`,
    "",
    `const inputs = ${JSON.stringify(ins)};`,
    `const received = inputs.filter(existsSync).map(p => readFileSync(p, "utf8").trim()).join("\\n\\n");`,
    "",
    sample
      ? `// TODO: replace this sample result (what DocuBlock's test runs used) with the real code.\nconst result = ${JSON.stringify(sample)};`
      : "// TODO: write the real code. Until then the input passes straight on, as in DocuBlock's test runs.\nconst result = received;",
    "",
    `mkdirSync(${JSON.stringify(out.replace(/\/[^/]+$/, ""))}, { recursive: true });`,
    `writeFileSync(${JSON.stringify(out)}, result + "\\n");`,
    `console.log("Wrote ${out}");`,
    "",
  ].join("\n");
}

// ─── _shared/open-questions.md ───────────────────────────────────────────────
function questionsMd(w, files) {
  const q = openQuestions(w);
  // The context budget: a stage's contract plus the inputs and reference it reads.
  const sizeOf = Object.fromEntries(files.map(f => [f.path, tokens(f.text)]));
  for (const b of w.steps) {
    const ins = w.forward.filter(e => e.to === b.id && !runsBlock(w.byId[e.from])).map(e => w.paths.input[e.from]);
    const est = (sizeOf[`${w.stages[b.id]}/CONTEXT.md`] ?? 0) + ins.reduce((n, p) => n + (sizeOf[p] ?? 0), 0);
    if (est > BUDGET) q.push(`**${b.title}** (\`${w.stages[b.id]}/\`) loads about ${est.toLocaleString()} tokens before any earlier results, over the ${BUDGET.toLocaleString()} a stage should load. Split it, or move reference it doesn't need.`);
  }
  return ["# Open questions", "",
    q.length ? "Gaps the design leaves open. Settle them before relying on this workspace." : "None found.", "",
    ...q.map(x => `- ${x}`), ""].join("\n");
}

window.DocuWorkspace = { build: buildWorkspace, download };
