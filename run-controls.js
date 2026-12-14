// ─── Run / Step / Stop controls ──────────────────────────────────────────────
import { runAll, step, stop, getRun, hasStale } from "./engine.js";
import { getSettings } from "./llm.js";

const $ = (id) => document.getElementById(id);
const runBtn  = $("run-btn");
const stepBtn = $("step-btn");
const stopBtn = $("stop-btn");
const status  = $("run-status");

runBtn.addEventListener("click",  () => runAll());
stepBtn.addEventListener("click", () => step());
stopBtn.addEventListener("click", () => stop());

const money = (n) => n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`;
const tokens = (u) => `${fmt(u.input)} in · ${fmt(u.output)} out`;
const fmt = (n) => n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);

function costText(d) {
  if (!d?.usage) return "";
  const parts = [tokens(d.usage)];
  if (getSettings().provider === "claude") parts.push(money(d.cost ?? 0));
  return parts.join(" · ");
}

function setButtons() {
  const r = getRun();
  const busy = r && ["running", "halting"].includes(r.status);
  runBtn.disabled  = busy;
  stepBtn.disabled = busy;
  stopBtn.disabled = !(busy || r?.status === "paused");
  runBtn.querySelector(".export-label").textContent  = r?.status === "paused" ? "Continue" : "Run";
  const resumable = r && ["done", "stopped"].includes(r.status) && hasStale();
  stepBtn.title = resumable ? "Re-run from the first edited block, one block at a time" : "Run the next block, then pause";
  runBtn.title  = r?.status === "paused" ? "Continue from where the run paused" : "Run the whole pipeline from the start";
  document.body.classList.toggle("is-running", !!busy);
}

window.addEventListener("docurun", (e) => {
  const d = e.detail;
  switch (d.type) {
    case "run_start":
    case "run_resume":
      status.textContent = d.mode === "step" ? "Stepping…" : "Running…";
      break;
    case "usage":
      status.textContent = costText({ usage: d.total, cost: d.totalCost });
      break;
    case "skills_planning":
      status.textContent = "Choosing skills…";
      break;
    case "skills_chosen":
      status.textContent = `Skills: ${d.titles.join(" → ")}`;
      break;
    case "run_paused":
      status.textContent = (d.reason === "error" ? "Paused on an error · " : "Paused · ") + costText(d);
      break;
    case "run_end":
      status.textContent = (d.status === "stopped" ? "Stopped · " : "Done · ") + costText(d);
      break;
    case "run_error":
      status.textContent = d.message;
      break;
    case "stale":
      if (!["running", "halting"].includes(getRun()?.status))
        status.textContent = getRun()?.status === "paused" ? "Edited · Continue re-runs the changed blocks" : "Edited · Step re-runs from the change";
      break;
  }
  setButtons();
});

setButtons();
