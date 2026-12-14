// ─── cases/run-all.js ─── "Run all cases": each case in turn, as an ordinary
// run, then a summary of every check across them.

import { runAll, stop, getRun } from "../engine.js";
import { cases, selectCase, summarise } from "./store.js";
import { clearPending, pendingScoring } from "./scoring.js";
import { emit } from "./events.js";

let progress = null;   // { n, total } while running all cases
export const runProgress = () => progress;

// One run. Resolves "done", "error", "stopped" or "not_started" (no API key,
// an unfilled blank, or nothing to run).
function runOnce() {
  if (getRun()?.status === "paused") stop();   // settle it, so Run starts fresh
  return new Promise(resolve => {
    let started = false, settled = false;
    const finish = (outcome) => {
      if (settled) return;
      settled = true;
      window.removeEventListener("docurun", on);
      resolve(outcome);
    };
    const on = (e) => {
      const d = e.detail;
      if (d.type === "run_start") started = true;
      if (d.type === "run_error") finish("not_started");
      if (d.type === "run_end") finish(d.status === "stopped" ? "stopped" : "done");
      if (d.type === "run_paused" && d.reason === "error") finish("error");
    };
    window.addEventListener("docurun", on);
    runAll();
    if (!started) finish("not_started");
  });
}

export async function runAllCases() {
  if (progress || !cases().length) return;
  const list = [...cases()];
  const keys = [];
  progress = { n: 0, total: list.length };
  try {
    for (const c of list) {
      progress.n++;
      selectCase(c.id);
      emit("progress");
      clearPending();
      const outcome = await runOnce();
      if (outcome === "not_started" || outcome === "stopped") return;
      await pendingScoring();
      keys.push(c.id);
      if (outcome === "error") stop();
    }
    const s = summarise(keys);
    emit("status", { text: `All ${keys.length} cases: ${s.passed} of ${s.total} checks passed`, replace: true });
  } finally {
    progress = null;
    emit("progress");
  }
}
