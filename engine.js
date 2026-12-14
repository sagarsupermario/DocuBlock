// ─── Run engine: a chain of agents ───────────────────────────────────────────
// Each prompt block is one step. Its text (with chips as XML tags) is the
// system prompt; whatever arrives on its incoming arrows is the user message.
// Inside a step the model runs a real agent loop — think, call tools, read
// results, repeat — until it answers without calling a tool.
//
// Between steps:
//   • Several arrows out, "Send to all"  → every next block runs (parallelization)
//   • Several arrows out, "Model chooses" → a router call picks one (routing)
//   • Arrow back to an earlier row        → this block reviews; revise sends
//                                           feedback back up (evaluator–optimizer)
//
// Everything that happens is emitted as `docurun` events on window, and kept per
// block in run.blocks[id].trace so the canvas can redraw it at any time.

import { runTurn, getSettings, readinessProblem, describeError, costFor } from "./llm.js";
import { RUNTIME, MAX_TURNS, MAX_ITEMS, splitItems, combineOutputs, xmlAttr } from "./rules.js";

// The engine's fixed text and For each rules live in rules.js, shared with
// the Build brief and the starter code; re-exported for older callers.
export { RUNTIME, splitItems, combineOutputs };
import { toolDefinitions, serverToolsFor, executeTool, fetchPageText, CLAUDE_WEB_FETCH, TOOL_INFO } from "./tools.js";


// Blocks the engine runs: prompts call a model; code steps stand in for code.
const runs = (b) => b?.kind === "prompt" || b?.kind === "step";


let run = null;

// ─── Public API ──────────────────────────────────────────────────────────────
export function getRun() { return run; }

// Run: resume a paused run (after an error or a Step), otherwise start fresh.
export function runAll() {
  if (run && run.status === "paused") return resume("all");
  return startFresh("all");
}

// Step: run the next block, then pause. After edits to a finished run, Step
// picks up from the first out-of-date block instead of starting over.
export function step() {
  if (run && run.status === "paused") return resume("step");
  if (run && ["done", "stopped"].includes(run.status) && hasStale()) return resume("step");
  return startFresh("step");
}

export function hasStale() {
  return !!run && Object.values(run.blocks).some(b => b.stale);
}

// A block changed on the canvas: its output, and everything downstream of it,
// no longer matches what's there. Keep showing it, dimmed, until re-run.
export function invalidate(id) {
  if (!run) return;
  const graph = window.DocuGraph.snapshot();
  const start = graph.blocks.find(b => b.id === id);
  if (!start) return;
  const affected = new Set(runs(start) ? [id] : []);
  if (run.library) {
    // A skills library: an input reaches every chosen skill; a skill reaches the ones after it.
    const chosen = run.library.order;
    const from = runs(start) ? chosen.indexOf(id) : 0;
    if (from >= 0) chosen.slice(from).forEach(x => affected.add(x));
  } else {
    const visit = (x) => graph.edges
      .filter(e => e.from === x && !e.back)
      .forEach(e => { if (!affected.has(e.to)) { affected.add(e.to); visit(e.to); } });
    visit(id);
  }

  const changed = [];
  for (const x of affected) {
    const st = run.blocks[x];
    if (!st) continue;
    if (st.status === "running") { st.editedWhileRunning = true; continue; }
    if (st.stale || (st.status === "idle" && !st.trace.length)) continue;
    st.stale = true;
    changed.push(x);
    window.DocuGraph.setStage(x, "Out of date", "stale");
  }
  if (changed.length) emit("stale", { ids: changed });
}

window.addEventListener("docublock-edited", (e) => invalidate(e.detail.id));

export function stop() {
  if (run?.status === "paused") { run.stopping = true; settle(); return; }
  if (!run || !["running", "halting"].includes(run.status)) return;
  run.stopping = true;
  run.controller.abort();
  if (!run.inflight.size) settle();
}

// ─── Lifecycle ───────────────────────────────────────────────────────────────
function startFresh(mode) {
  if (run && ["running", "halting"].includes(run.status)) return;
  const problem = readinessProblem();
  if (problem) { window.DocuSettings?.open(problem); return; }

  const graph = window.DocuGraph.snapshot();
  const prompts = graph.blocks.filter(runs);
  if (!prompts.length) { emit("run_error", { message: "Add a Prompt block to run." }); return; }
  const unfilled = prompts.map(blanksProblem).find(Boolean);
  if (unfilled) { emit("run_error", { message: unfilled }); return; }

  run = {
    id: Math.random().toString(36).slice(2),
    graph,
    mode,
    status: "running",
    controller: new AbortController(),
    inflight: new Set(),
    blocks: {},          // id → block run state
    edgeActive: {},      // "from>to" → false when a router didn't pick it
    feedback: {},        // id → [{ from, text, previous }]
    passes: {},          // reviewer id → passes run so far
    usage: { input: 0, output: 0 },
    cost: 0,
    startedAt: performance.now(),
    stepBudget: mode === "step" ? 1 : Infinity,
    // No arrows between blocks, and Descriptions: choose skills first (planSkills).
    library: graph.library ? { planned: false, planning: false, order: [], reason: "" } : null,
  };
  prompts.forEach(b => resetBlock(b.id));
  prompts.forEach(b => window.DocuGraph.setStage(b.id, mode === "step" ? "" : "Waiting", "queued"));
  emit("run_start", { mode });
  pump();
}

function resume(mode) {
  // Re-read the canvas so fixes made while paused (text, tools, files) apply.
  const fresh = window.DocuGraph.snapshot();
  for (const b of fresh.blocks.filter(runs)) {
    if (!run.blocks[b.id]) resetBlock(b.id);
  }
  run.graph = fresh;
  for (const id of Object.keys(run.blocks)) {
    if (!fresh.blocks.some(b => b.id === id)) { delete run.blocks[id]; continue; }
    const st = run.blocks[id];
    if (st.stale) {
      // Edited since it ran: start this block over, without its old loop state.
      delete run.feedback[id];
      delete run.passes[id];
      outEdges(id).forEach(e => delete run.edgeActive[edgeKey(e)]);
      resetBlock(id, { fresh: true });
      window.DocuGraph.setStage(id, mode === "step" ? "" : "Waiting", "queued");
    } else if (st.status === "error") {
      resetBlock(id);
    }
  }
  run.mode = mode;
  run.status = "running";
  run.stopping = false;
  run.controller = new AbortController();
  run.stepBudget = mode === "step" ? 1 : Infinity;
  emit("run_resume", { mode });
  pump();
}

// A block still holding a library blank like "[criteria, e.g. …]" would send
// the hint to the model as if it were the instruction (see blanks.js).
function blanksProblem(block) {
  const blanks = window.DocuBlanks?.find(block.system ?? "") ?? [];
  if (!blanks.length) return null;
  const first = blanks[0].length > 40 ? blanks[0].slice(0, 39) + "…]" : blanks[0];
  const more = blanks.length > 1 ? ` and ${blanks.length - 1} more` : "";
  return `Fill in the blanks in “${block.title}” first: ${first}${more}.`;
}

// Earlier passes of a review loop are kept in `history` so they stay inspectable.
// A fresh reset (the block was edited) drops them: they no longer apply.
function resetBlock(id, { fresh = false } = {}) {
  const prev = run.blocks[id];
  const history = prev && !fresh ? [...prev.history, ...(prev.trace.length ? [{ trace: prev.trace, output: prev.output }] : [])] : [];
  run.blocks[id] = {
    history,
    status: "idle", output: null, trace: [], usage: { input: 0, output: 0 }, cost: 0,
    pass: (run.passes[id] ?? 0), startedAt: 0, endedAt: 0, error: null, toolsUnsupported: false,
  };
}

// Launch whatever can run now; finish or pause when nothing can.
function pump() {
  if (run.status !== "running") { if (!run.inflight.size) settle(); return; }
  if (run.library && !run.library.planned) { if (!run.library.planning) planSkills(); return; }
  const ready = runnable();

  if (run.mode === "step") {
    if (run.inflight.size) return;
    if (ready.length && run.stepBudget > 0) { run.stepBudget--; launch(ready[0]); return; }
    if (ready.length) { pause("step"); return; }
    finish();
    return;
  }

  ready.forEach(launch);
  if (!run.inflight.size && !ready.length) finish();
}

function launch(block) {
  const st = run.blocks[block.id];
  st.status = "running";
  run.inflight.add(block.id);
  const runId = run.id;
  runBlock(block)
    .then(() => {
      if (run?.id !== runId) return;
      st.status = "done";
      st.endedAt = performance.now();
      window.DocuGraph.setStage(block.id, `Done · ${seconds(st)}`, "done");
      emit("block_done", { id: block.id, output: st.output });
      if (st.editedWhileRunning) invalidate(block.id);
    })
    .catch(err => {
      if (run?.id !== runId) return;
      if (err instanceof Revise) {
        // sendBack() already reset this block (it sits downstream of the
        // block it sent work to); if it didn't, reset it so it reviews again.
        if (run.blocks[block.id] === st) resetBlock(block.id);
        window.DocuGraph.setStage(block.id, `Sent back · pass ${run.passes[block.id]}`, "queued");
        return;
      }
      st.endedAt = performance.now();
      if (run.stopping) {
        st.status = "idle";
        window.DocuGraph.setStage(block.id, "Stopped", "stopped");
        emit("block_stopped", { id: block.id });
        return;
      }
      st.status = "error";
      st.error = describeError(err);
      record(block.id, { type: "error", message: st.error });
      window.DocuGraph.setStage(block.id, "Error", "error");
      emit("block_error", { id: block.id, message: st.error });
      // Let branches already running finish, but start nothing new.
      if (run.status === "running") run.status = "halting";
    })
    .finally(() => {
      if (run?.id !== runId) return;
      run.inflight.delete(block.id);
      if (run.stopping || run.status === "halting") { if (!run.inflight.size) settle(); return; }
      pump();
    });
}

function settle() {
  if (run.stopping) {
    run.status = "stopped";
    for (const [id, st] of Object.entries(run.blocks)) {
      if (st.status === "idle") window.DocuGraph.setStage(id, "", "");
    }
    emit("run_end", { status: "stopped", ...totals() });
  } else {
    pause("error");
  }
}

function pause(reason) {
  run.status = "paused";
  run.pauseReason = reason;
  emit("run_paused", { reason, next: runnable()[0]?.id ?? null, ...totals() });
}

function finish() {
  run.status = "done";
  const results = sinks().filter(b => run.blocks[b.id]?.status === "done").map(b => b.id);
  for (const [id, st] of Object.entries(run.blocks)) {
    if (st.status === "idle") { st.status = "skipped"; window.DocuGraph.setStage(id, "Not reached", "skipped"); }
  }
  emit("run_end", { status: "done", results, ...totals() });
}

const totals = () => ({ usage: { ...run.usage }, cost: run.cost, elapsed: performance.now() - run.startedAt });

// ─── Graph queries ───────────────────────────────────────────────────────────
const blockById = (id) => run.graph.blocks.find(b => b.id === id);
const inEdges   = (id) => run.graph.edges.filter(e => e.to === id && !e.back);
const outEdges  = (id) => run.graph.edges.filter(e => e.from === id && !e.back);
const backEdges = (id) => run.graph.edges.filter(e => e.from === id && e.back);
const edgeKey   = (e) => `${e.from}>${e.to}`;
const order     = (a, b) => a.row - b.row || a.slot - b.slot;

function sinks() {
  return run.graph.blocks.filter(b => runs(b) && !outEdges(b.id).length);
}

function descendants(id, seen = new Set()) {
  for (const e of outEdges(id)) {
    if (!seen.has(e.to)) { seen.add(e.to); descendants(e.to, seen); }
  }
  return seen;
}

// A prompt block can run when every upstream prompt block has settled and at
// least one of them actually sends to it (or it has no upstream prompts).
// If every upstream sender was skipped or routed elsewhere, it's skipped too.
function runnable() {
  if (run.library) return nextSkill();
  let changed = true;
  while (changed) {
    changed = false;
    for (const b of promptBlocks()) {
      const st = run.blocks[b.id];
      if (st.status !== "idle") continue;
      const preds = inEdges(b.id).filter(e => runs(blockById(e.from)));
      if (!preds.length) continue;
      const settled = preds.every(e => ["done", "skipped"].includes(run.blocks[e.from]?.status));
      const sending = preds.some(e => run.blocks[e.from]?.status === "done" && run.edgeActive[edgeKey(e)] !== false);
      if (settled && !sending) {
        st.status = "skipped";
        window.DocuGraph.setStage(b.id, "Not chosen", "skipped");
        record(b.id, { type: "skipped" });
        changed = true;
      }
    }
  }
  return promptBlocks().filter(b => {
    if (run.blocks[b.id].status !== "idle") return false;
    const preds = inEdges(b.id).filter(e => runs(blockById(e.from)));
    return preds.every(e => ["done", "skipped"].includes(run.blocks[e.from]?.status))
        && (!preds.length || preds.some(e => run.blocks[e.from]?.status === "done" && run.edgeActive[edgeKey(e)] !== false));
  }).sort(order);
}

// ─── Skills libraries: choose the skills, then run them in that order ────────
async function planSkills() {
  const lib = run.library, runId = run.id;
  lib.planning = true;
  const skills = promptBlocks().sort(order);
  const names = uniqueNames(skills.map(b => b.title));
  // Like Claude choosing skills: it sees the request and shared inputs, and each
  // skill's description, not the files that belong to one skill.
  const inputs = sharedInputs()
    .map(b => RUNTIME.input(b.title, rawValue(b))).join("\n\n") || RUNTIME.emptyMessage;
  skills.forEach(b => window.DocuGraph.setStage(b.id, "Choosing skills…", "running"));
  emit("skills_planning");
  let input;
  try {
    input = await decide(null, {
      system: RUNTIME.skillsSystem,
      user: RUNTIME.skillsUser(inputs, skills.map((b, i) => ({ name: names[i], description: b.description || firstLine(b.system ?? b.contract) || "(no description)" }))),
      tool: RUNTIME.skillsTool(names),
    });
  } catch (err) {
    if (run?.id !== runId) return;
    lib.planning = false;
    skills.forEach(b => window.DocuGraph.setStage(b.id, "", ""));
    run.status = "stopped";
    emit("run_error", { message: run.stopping ? "Stopped." : `Couldn't choose skills: ${describeError(err)}` });
    emit("run_end", { status: "stopped", ...totals() });
    return;
  }
  if (run?.id !== runId || run.stopping) return;
  const picked = [...new Set((Array.isArray(input?.skills) ? input.skills : []).map(n => names.indexOf(n)).filter(i => i >= 0))].map(i => skills[i].id);
  lib.order = picked.length ? picked : skills.map(b => b.id);
  lib.reason = picked.length ? String(input.reason ?? "") : "The AI didn't choose clearly, so every skill runs, in canvas order.";
  lib.planned = true;
  lib.planning = false;
  lib.order.forEach((id, i) => {
    record(id, { type: "notice", message: `Skill ${i + 1} of ${lib.order.length} for this request.${i === 0 && lib.reason ? ` ${lib.reason}` : ""}` });
    window.DocuGraph.setStage(id, run.mode === "step" ? "" : "Waiting", "queued");
  });
  skills.filter(b => !lib.order.includes(b.id)).forEach(b => {
    run.blocks[b.id].status = "skipped";
    run.blocks[b.id].notNeeded = true;
    window.DocuGraph.setStage(b.id, "Not needed", "skipped");
  });
  emit("skills_chosen", { titles: lib.order.map(id => blockById(id).title), reason: lib.reason });
  pump();
}

// The next chosen skill, once every skill before it has finished.
function nextSkill() {
  for (const id of run.library.order) {
    const st = run.blocks[id];
    if (!st || st.status === "done" || st.status === "skipped") continue;
    return st.status === "idle" ? [blockById(id)] : [];
  }
  return [];
}

function promptBlocks() {
  return run.graph.blocks.filter(b => runs(b) && run.blocks[b.id]);
}

// ─── One step: build the request, run the agent loop, then hand off ──────────
async function runBlock(block) {
  const st = run.blocks[block.id];
  const signal = run.controller.signal;
  const settings = getSettings();
  st.trace = [];
  st.output = null;
  st.startedAt = performance.now();
  run.passes[block.id] = (run.passes[block.id] ?? 0);
  window.DocuGraph.setStage(block.id, "Preparing…", "running");
  emit("block_start", { id: block.id });

  if (block.kind === "step") return runStep(block);
  if (!block.system) throw new Error(`“${block.title}” has no instructions yet. Write what this step should do.`);
  const unfilled = blanksProblem(block);
  if (unfilled) throw new Error(unfilled);

  const files = fileIndex();
  // A reviewer on its last allowed pass can't send the work back, so it
  // finalises instead of ending the run on a list of fixes.
  const finalPass = backEdges(block.id).length > 0 && (run.passes[block.id] ?? 0) + 1 >= block.maxPasses;
  const system = block.system + (block.requireTool && block.tools.length
    ? "\n\n" + RUNTIME.requireToolNote
    : "") + (finalPass
    ? "\n\n" + RUNTIME.finalPassNote
    : "");

  const tools = toolDefinitions(block.tools, { files: Object.keys(files), provider: settings.provider });

  // An arrow marked "For each" runs this block once per item it carries.
  const items = eachItems(block);
  const outputs = [];
  for (const item of items) {
    if (item) window.DocuGraph.setStage(block.id, `Item ${item.n} of ${item.total}`, "running");
    const { content: userContent, preview, needsServerFetch } = await buildUserMessage(block, settings, signal, item);
    const serverTools = serverToolsFor(block.tools, settings.provider);
    if (needsServerFetch && !serverTools.length) serverTools.push(CLAUDE_WEB_FETCH);
    record(block.id, { type: "prompt", system, user: preview, tools: block.tools, pass: st.history.length + 1,
                       ...(item ? { item: item.n, items: item.total } : {}) });
    outputs.push(await agentLoop(block, { system, userContent, tools, serverTools, files, signal }));
  }
  st.output = !items.length ? "[]" : items[0] ? combineOutputs(outputs) : outputs[0];
  st.nothingToDo = !items.length;   // checks skip a step that had no items to work on

  // Review loop: an arrow back upstream makes this block the reviewer.
  const backs = backEdges(block.id);
  if (backs.length) {
    const passesSoFar = (run.passes[block.id] ?? 0) + 1;
    run.passes[block.id] = passesSoFar;
    const verdict = finalPass ? { verdict: "final" } : await reviewDecision(block, st.output, passesSoFar, signal);
    if (verdict.verdict === "revise" && passesSoFar < block.maxPasses) {
      record(block.id, { type: "review", verdict: "revise", feedback: verdict.feedback, pass: passesSoFar, max: block.maxPasses, reason: verdict.reason });
      for (const e of backs) sendBack(block, e.to, verdict.feedback);
      throw new Revise();
    }
    record(block.id, {
      type: "review", verdict: verdict.verdict === "revise" ? "cap" : verdict.verdict,
      feedback: verdict.feedback, pass: passesSoFar, max: block.maxPasses, reason: verdict.reason,
    });
  }

  // Routing: several next blocks and "Model chooses".
  const outs = outEdges(block.id).filter(e => runs(blockById(e.to)));
  if (block.branch === "choose" && outs.length > 1) {
    const choice = await routeDecision(block, st.output, outs, signal);
    outs.forEach(e => { run.edgeActive[edgeKey(e)] = e.to === choice.to; });
    record(block.id, { type: "route", to: choice.to, toTitle: blockById(choice.to).title, reason: choice.reason, fallback: choice.fallback,
                       options: outs.map(e => ({ to: e.to, title: blockById(e.to).title, when: e.when })) });
  } else {
    outs.forEach(e => { run.edgeActive[edgeKey(e)] = true; });
  }
}

// ─── Code steps: stand-ins for code the developer will write ─────────────────
// No model call. A test run uses the step's sample result, or passes what it
// received straight on, so the blocks after it can be tried before it exists.
async function runStep(block) {
  const st = run.blocks[block.id];
  const received = incomingSources(block).map(rawValue).filter(Boolean).join("\n\n");
  const sample = (block.sample ?? "").trim();
  if (!sample && !received) throw new Error(`“${block.title}” has nothing to pass on. Connect an input to it, or write a sample result.`);
  record(block.id, { type: "step", contract: block.contract, received, sample: !!sample });
  st.output = sample || received;
  outEdges(block.id).filter(e => runs(blockById(e.to))).forEach(e => { run.edgeActive[edgeKey(e)] = true; });
}

function incomingSources(block) {
  // In a library a skill gets the shared inputs, the inputs linked to it (its
  // own files), and the results of the skills used before it.
  if (run.library) {
    const own = inEdges(block.id).map(e => blockById(e.from)).filter(b => b && !runs(b));
    const before = run.library.order.slice(0, Math.max(0, run.library.order.indexOf(block.id)))
      .map(blockById).filter(b => b && run.blocks[b.id]?.status === "done");
    return [...sharedInputs(), ...own.sort(order), ...before];
  }
  return inEdges(block.id)
    .filter(e => run.edgeActive[edgeKey(e)] !== false)
    .map(e => blockById(e.from))
    .filter(Boolean)
    .sort(order);
}

// In a library: inputs not linked to any one skill, so every skill gets them.
function sharedInputs() {
  return run.graph.blocks.filter(b => !runs(b) && !run.graph.edges.some(e => e.from === b.id)).sort(order);
}

// What a block hands on, as plain text.
function rawValue(src) {
  if (runs(src)) return run.blocks[src.id]?.status === "done" ? run.blocks[src.id].output ?? "" : "";
  if (src.kind === "text") return src.text ?? "";
  if (src.kind === "url")  return src.url ?? "";
  if (src.kind === "file") return src.file?.text ?? (src.file ? `[${src.file.kind}: ${src.file.name}]` : "");
  return "";
}

// ─── For each: one run per item an arrow carries ─────────────────────────────
// Returns [null] for an ordinary block, so the caller always loops.
function eachItems(block) {
  const edge = inEdges(block.id).find(e => e.each && run.edgeActive[edgeKey(e)] !== false);
  if (!edge) return [null];
  const src = blockById(edge.from);
  const all = splitItems(rawValue(src));
  // No items is a real outcome (nothing left to do), not an error: run nothing, pass on [].
  if (!all.length) { record(block.id, { type: "notice", message: `“${src.title}” gave no items, so nothing ran.` }); return []; }
  const items = all.slice(0, MAX_ITEMS);
  if (all.length > items.length)
    record(block.id, { type: "notice", message: `Ran the first ${MAX_ITEMS} of ${all.length} items, to keep test runs affordable.` });
  return items.map((text, i) => ({ from: src.id, n: i + 1, total: items.length, text }));
}


// Thrown when a reviewer sends work back: not an error, the loop continues.
class Revise extends Error {}

function sendBack(reviewer, targetId, feedback) {
  const target = blockById(targetId);
  if (!runs(target)) return;
  (run.feedback[targetId] ??= []).push({
    from: reviewer.title, text: feedback, previous: run.blocks[targetId]?.output ?? null,
  });
  const reset = new Set([targetId, ...descendants(targetId)]);
  for (const id of reset) {
    if (!run.blocks[id]) continue;
    const keepPass = run.passes[id];
    resetBlock(id);
    run.passes[id] = keepPass;
    outEdges(id).forEach(e => delete run.edgeActive[edgeKey(e)]);
    if (id !== reviewer.id) window.DocuGraph.setStage(id, "Revising", "queued");
  }
  emit("loop_back", { from: reviewer.id, to: targetId, feedback });
}

// The model's own loop: call, run requested tools, feed results back, repeat.
async function agentLoop(block, { system, userContent, tools, serverTools, files, signal }) {
  const messages = [{ role: "user", content: userContent }];
  let usedTool = false, nudged = false;

  for (let turn = 1; turn <= MAX_TURNS; turn++) {
    record(block.id, { type: "turn", turn });
    const res = await runTurn({
      system, messages, tools, serverTools, signal,
      onEvent: (ev) => onModelEvent(block, ev, () => { usedTool = true; }),
    });
    addUsage(block.id, res.usage);

    if (res.toolsUnsupported && !run.blocks[block.id].toolsUnsupported) {
      run.blocks[block.id].toolsUnsupported = true;
      window.DocuGraph.markToolsUnsupported(block.id, true);
      record(block.id, { type: "notice", message: "This model doesn't support tool calling, so it ran without its tools." });
    }
    if (res.reasoningUnsupported && !run.blocks[block.id].reasoningNoticed) {
      run.blocks[block.id].reasoningNoticed = true;
      record(block.id, { type: "notice", message: "This server didn't accept the Reasoning effort setting, so the model used its default." });
    }
    if (res.stopReason === "refusal") {
      const why = res.stopDetails?.explanation ? ` (${res.stopDetails.explanation})` : "";
      throw new Error(`Claude declined this step${why}.`);
    }
    if (res.stopReason === "pause_turn") {
      messages.push({ role: "assistant", content: res.content });
      continue;
    }

    const calls = res.content.filter(c => c.type === "tool_use");
    if (!calls.length) {
      const text = res.content.filter(c => c.type === "text").map(c => c.text).join("").trim();
      if (block.requireTool && tools.length + serverTools.length && !usedTool && !nudged && !res.toolsUnsupported) {
        nudged = true;
        record(block.id, { type: "notice", message: "Answered without a tool; reminded it that this step must use one." });
        messages.push({ role: "assistant", content: res.content });
        messages.push({ role: "user", content: RUNTIME.requireToolNudge });
        continue;
      }
      if (res.stopReason === "max_tokens") record(block.id, { type: "notice", message: "The answer hit the output limit and may be cut off." });
      if (!text) throw new Error("The model finished without writing an answer.");
      return text;
    }
    if (res.stopReason === "max_tokens") throw new Error("A tool call was cut off by the output limit.");

    usedTool = true;
    messages.push({ role: "assistant", content: res.content });
    const results = await Promise.all(calls.map(async (call) => {
      window.DocuGraph.setStage(block.id, `Using ${TOOL_INFO[call.name]?.label ?? call.name}`, "running");
      window.DocuGraph.pulseTool(block.id, call.name);
      record(block.id, { type: "tool_call", id: call.id, name: call.name, input: call.input });
      const r = await executeTool(call.name, call.input, { files });
      record(block.id, { type: "tool_result", id: call.id, name: call.name, output: r.content, isError: r.isError });
      return { type: "tool_result", tool_use_id: call.id, content: r.content, ...(r.isError ? { is_error: true } : {}) };
    }));
    if (signal.aborted) throw new DOMException("Stopped", "AbortError");
    messages.push({ role: "user", content: results });
  }
  throw new Error(`No final answer after ${MAX_TURNS} model turns.`);
}

function onModelEvent(block, ev, markToolUsed) {
  const id = block.id;
  switch (ev.type) {
    case "thinking":
      appendStream(id, "thinking", ev.text);
      window.DocuGraph.setStage(id, "Thinking…", "running");
      break;
    case "text":
      appendStream(id, "text", ev.text);
      window.DocuGraph.setStage(id, "Writing…", "running");
      break;
    case "tool_input":
      window.DocuGraph.setStage(id, `Calling ${TOOL_INFO[ev.name]?.label ?? ev.name}`, "running");
      break;
    case "server_tool":
      markToolUsed();
      window.DocuGraph.pulseTool(id, ev.name);
      window.DocuGraph.setStage(id, "Fetching page (Anthropic)", "running");
      record(id, { type: "tool_call", name: ev.name, input: ev.input, server: true });
      break;
    case "server_tool_result": {
      const c = ev.content;
      const isError = !!c?.error_code || c?.type === "web_fetch_tool_error";
      const title = c?.content?.title ?? c?.url ?? "";
      record(id, { type: "tool_result", name: ev.name, server: true, isError,
                   output: isError ? `Fetch failed: ${c.error_code ?? "unknown error"}` : `Fetched ${title}`.trim() });
      break;
    }
    case "fallback":
      record(id, { type: "notice", message: `${ev.from} declined; Anthropic re-ran this step on ${ev.to}.` });
      break;
  }
}

// ─── Building what a step receives ───────────────────────────────────────────
function fileIndex() {
  const files = {};
  run.graph.blocks.filter(b => b.kind === "file" && b.file).forEach(b => { files[b.file.name] = b.file; });
  return files;
}

// `item` (from a "For each" arrow) replaces its source's whole output with one item.
async function buildUserMessage(block, settings, signal, item = null) {
  const parts = [];       // Anthropic content blocks
  const preview = [];     // what the pill shows as "sent"
  let needsServerFetch = false;
  const text = (t) => { parts.push({ type: "text", text: t }); preview.push(t); };

  for (const src of incomingSources(block)) {
    const name = xmlAttr(src.title);
    if (item?.from === src.id) {
      text(RUNTIME.item(src.title, item.n, item.total, item.text));
    } else if (runs(src)) {
      const out = run.blocks[src.id]?.output;
      if (run.blocks[src.id]?.status === "done" && out) text(RUNTIME.input(src.title, out));
    } else if (src.kind === "text") {
      if (!src.text) throw new Error(`The text input “${src.title}” is empty.`);
      text(RUNTIME.input(src.title, src.text));
    } else if (src.kind === "url") {
      if (!src.url) throw new Error(`The URL input “${src.title}” is empty.`);
      if (settings.provider === "claude") {
        needsServerFetch = true;
        text(RUNTIME.input(src.title, `Read this web page with web_fetch before you answer: ${src.url}`));
      } else {
        window.DocuGraph.setStage(block.id, "Fetching page…", "running");
        record(block.id, { type: "tool_call", name: "web_fetch", input: { url: src.url }, auto: true });
        const page = await fetchPageText(src.url);
        if (signal.aborted) throw new DOMException("Stopped", "AbortError");
        record(block.id, { type: "tool_result", name: "web_fetch", output: `Fetched ${page.length.toLocaleString()} characters`, auto: true });
        parts.push({ type: "text", text: `<input source="${name}" url="${xmlAttr(src.url)}">\n${page}\n</input>` });
        preview.push(`<input source="${name}" url="${xmlAttr(src.url)}">\n[page text: ${page.length.toLocaleString()} characters]\n</input>`);
      }
    } else if (src.kind === "file") {
      const f = src.file;
      if (!f) throw new Error(`Attach a file in “${src.title}”.`);
      if (!f.loaded) throw new Error(`Re-attach ${f.name} in “${src.title}”; files aren't kept after a reload.`);
      if (f.kind === "text") {
        parts.push({ type: "text", text: RUNTIME.document(src.title, f.name, f.text) });
        preview.push(RUNTIME.document(src.title, f.name, `[${f.text.length.toLocaleString()} characters]`));
      } else if (f.kind === "image") {
        text(`<input source="${name}">Image: ${f.name}</input>`);
        parts.push({ type: "image", source: { type: "base64", media_type: f.mime, data: f.base64 } });
        preview.push(`[image: ${f.name}]`);
      } else {
        if (settings.provider !== "claude") throw new Error(`Local models can't read PDFs (${f.name}). Switch to Claude in Settings, or upload the text instead.`);
        text(`<input source="${name}">PDF: ${f.name}</input>`);
        parts.push({ type: "document", source: { type: "base64", media_type: "application/pdf", data: f.base64 }, title: f.name });
        preview.push(`[PDF: ${f.name}]`);
      }
    }
  }

  for (const fb of run.feedback[block.id] ?? []) {
    if (fb.previous) text(RUNTIME.previous(fb.previous));
    text(RUNTIME.feedback(fb.from, fb.text));
  }

  if (!parts.length) text(RUNTIME.emptyMessage);

  // Merge neighbouring text parts so the request reads as one message.
  const merged = [];
  for (const p of parts) {
    const last = merged[merged.length - 1];
    if (p.type === "text" && last?.type === "text") last.text += "\n\n" + p.text;
    else merged.push({ ...p });
  }
  return { content: merged, preview: preview.join("\n\n"), needsServerFetch };
}

// ─── Decisions: routing and review ───────────────────────────────────────────
// Both ask for a structured answer through a tool, the reliable way to get a
// machine-readable choice. Local models that can't call tools answer in JSON.
async function decide(block, { system, user, tool }) {
  const res = await runTurn({ system, messages: [{ role: "user", content: user }], tools: [tool], signal: run.controller.signal });
  addUsage(block?.id, res.usage);   // no block: the run's own call (choosing skills)
  const call = res.content.find(c => c.type === "tool_use" && c.name === tool.name);
  if (call) return call.input;
  const text = res.content.filter(c => c.type === "text").map(c => c.text).join("");
  const json = text.match(/\{[\s\S]*\}/);
  if (json) { try { return JSON.parse(json[0]); } catch { /* fall through */ } }
  return null;
}

async function routeDecision(block, output, outs, signal) {
  window.DocuGraph.setStage(block.id, "Choosing next step…", "running");
  const names = uniqueNames(outs.map(e => blockById(e.to).title));
  const routes = outs.map((e, i) => ({ name: names[i], description: e.when || firstLine(blockById(e.to).system) || "(no description)" }));
  const input = await decide(block, {
    system: RUNTIME.routerSystem,
    user: RUNTIME.routerUser(output, routes),
    tool: RUNTIME.routeTool(names),
  });
  const i = names.indexOf(input?.route);
  if (i === -1) return { to: outs[0].to, reason: "The model didn't pick a valid route, so the first one was used.", fallback: true };
  return { to: outs[i].to, reason: String(input.reason ?? "") };
}

async function reviewDecision(block, review, pass, signal) {
  window.DocuGraph.setStage(block.id, "Deciding: approve or revise…", "running");
  const input = await decide(block, {
    system: RUNTIME.reviewSystem,
    user: RUNTIME.reviewUser(block.title, review, pass, block.maxPasses),
    tool: RUNTIME.reviewTool,
  });
  if (!input || !["approve", "revise"].includes(input.verdict)) {
    return { verdict: "approve", feedback: "", reason: "The model didn't give a clear decision, so the work was approved." };
  }
  return { verdict: input.verdict, feedback: String(input.feedback || review) };
}

// ─── Bookkeeping ─────────────────────────────────────────────────────────────
function record(id, entry) {
  const st = run.blocks[id];
  if (!st) return;
  entry.at = performance.now();
  st.trace.push(entry);
  emit("trace", { id, entry });
}

// Streamed text/thinking extend the last entry of the same kind in this turn.
function appendStream(id, kind, chunk) {
  const st = run.blocks[id];
  if (!st || !chunk) return;
  const last = st.trace[st.trace.length - 1];
  if (last?.type === kind) last.text += chunk;
  else st.trace.push({ type: kind, text: chunk, at: performance.now() });
  emit("stream", { id, kind, chunk });
}

function addUsage(id, usage) {
  if (!usage) return;
  const st = run.blocks[id];
  const c = costFor(usage);
  if (st) {
    st.usage.input  += usage.input;
    st.usage.output += usage.output;
    st.cost += c;
  }
  run.usage.input  += usage.input;
  run.usage.output += usage.output;
  run.cost += c;
  emit("usage", { id, usage: st ? { ...st.usage } : null, cost: st?.cost ?? 0, total: { ...run.usage }, totalCost: run.cost });
}

function emit(type, detail = {}) {
  window.dispatchEvent(new CustomEvent("docurun", { detail: { type, ...detail } }));
}

const seconds   = (st) => `${((st.endedAt - st.startedAt) / 1000).toFixed(1)}s`;
const firstLine = (s) => (s ?? "").split("\n").find(l => l.trim())?.trim().slice(0, 160) ?? "";

function uniqueNames(titles) {
  const seen = {};
  return titles.map(t => {
    const base = t || "Untitled";
    seen[base] = (seen[base] ?? 0) + 1;
    return seen[base] > 1 ? `${base} (${seen[base]})` : base;
  });
}

window.DocuEngine = { runAll, step, stop, getRun, invalidate, hasStale };
