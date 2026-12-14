// ─── cases/scoring.js ─── Scoring each block's checks against the run that
// just finished, for the active case. Every check is code, from checks.js.

import { getRun } from "../engine.js";
import { parseCheck, scoreExact, scoreCode } from "../checks.js";
import { allChecks, setResults, summarise, caseName, resultKey } from "./store.js";
import { emit } from "./events.js";

let pending = null;   // the scoring started by the latest finished run

// Every finished run scores the active case. A run paused on an error scores
// too: the failed block's checks fail with the error as the reason.
window.addEventListener("docurun", (e) => {
  const d = e.detail;
  if ((d.type === "run_end" && d.status === "done") || (d.type === "run_paused" && d.reason === "error"))
    pending = evaluate(resultKey());
});

// For Run all cases: forget the last scoring before a run, await it after.
export const clearPending = () => { pending = null; };
export const pendingScoring = () => pending;

export async function evaluate(key) {
  const run = getRun();
  if (!run) return;
  const jobs = [];
  const scored = {};
  for (const [blockId, lines] of Object.entries(allChecks())) {
    const block = run.graph.blocks.find(b => b.id === blockId && b.kind === "prompt");
    if (!block || !lines.length) continue;
    const st = run.blocks[blockId];
    const received = receivedBy(run, blockId);
    scored[blockId] = { checks: lines.map(line => ({ line, state: "pending", note: "" })), stale: false };
    scored[blockId].checks.forEach((c, i) => jobs.push(score(c.line, st, received).then(r => { scored[blockId].checks[i] = { line: c.line, ...r }; })));
  }
  if (!jobs.length) return null;
  emit("status", { text: "Checking…" });
  await Promise.all(jobs);
  setResults(key, scored);
  const summary = summarise([key]);
  emit("status", { text: `${caseName(key)}: ${summary.passed} of ${summary.total} checks passed` });
  return summary;
}

async function score(line, st, received) {
  const c = parseCheck(line);
  if (!c) return { state: "fail", note: "This check can't be read." };
  if (st?.notNeeded) return { state: "skip", note: "Not needed for this request." };
  if (!st || st.status === "skipped" || st.status === "idle") return { state: "skip", note: "Not reached in this run." };
  if (st.status !== "done") return { state: "fail", note: st.error ? `The block stopped with a problem: ${st.error}` : "The block didn't finish." };
  if (st.nothingToDo) return { state: "skip", note: "Nothing to check: it had no items to work on." };
  const out = String(st.output ?? "");
  if (c.type === "code") return scoreCode(c.args[1], out, received);
  return scoreExact(c, out, received);
}

// What each step feeding this block sent it in the run, by the step's title.
function receivedBy(run, blockId) {
  const out = {};
  for (const e of run.graph.edges.filter(e => e.to === blockId && !e.back)) {
    const src = run.graph.blocks.find(b => b.id === e.from);
    if (!src) continue;
    const st = run.blocks[src.id];
    out[src.title] = st ? (st.status === "done" ? st.output ?? "" : "")
      : src.kind === "url" ? src.url ?? "" : src.kind === "file" ? src.file?.text ?? "" : src.text ?? "";
  }
  return out;
}
