// ─── Output pills: what each step did, on the arrow under it ─────────────────
// One pill per prompt block that has run. Top to bottom it shows the step in
// the order it happened — prompt sent, reasoning, tool calls, route or review
// decision — then the output as markdown, then tokens, time and cost.
// Pills are rebuilt from the engine's per-block trace, so they survive canvas
// re-renders and can be redrawn at any moment.

import { getRun } from "./engine.js";
import { getSettings } from "./llm.js";
import { TOOL_INFO } from "./tools.js";

const canvas = () => window.DocuGraph.canvas();
const queued = new Set();     // block ids to redraw on the next frame (streaming is batched per frame)

marked.use({ gfm: true, breaks: true });

// ─── Event wiring ────────────────────────────────────────────────────────────
window.addEventListener("docurun", (e) => {
  const d = e.detail;
  switch (d.type) {
    case "run_start":
      canvas()?.querySelectorAll(".out-pill").forEach(p => p.remove());
      window.DocuGraph.relayout();
      break;
    case "stream":
    case "block_start":
    case "trace":
    case "usage":
    case "block_done":
    case "block_error":
    case "block_stopped":
      if (d.id != null) queue(d.id);   // the run's own calls (choosing skills) have no block
      break;
    case "loop_back":
    case "run_resume":
    case "stale":
      renderAll();
      break;
    case "run_paused":
    case "run_end":
      renderAll();
      revealFinished(d);
      break;
  }
});

// The canvas was rebuilt (block added, import, …): put the pills back.
window.addEventListener("docublock-rendered", () => renderAll(true));

function queue(id) {
  if (!id) return;
  if (!queued.size) requestAnimationFrame(flush);
  queued.add(id);
}

function flush() {
  const batch = [...queued];
  queued.clear();
  batch.forEach(id => renderPill(id));
  window.DocuGraph.relayout();
}

function renderAll(immediate = false) {
  const run = getRun();
  if (!run) return;
  Object.keys(run.blocks).forEach(id => renderPill(id));
  canvas()?.querySelectorAll(".out-pill").forEach(p => { if (!run.blocks[p.dataset.from]) p.remove(); });
  immediate ? requestAnimationFrame(() => window.DocuGraph.relayout()) : window.DocuGraph.relayout();
}

// When a run ends, bring its Result (or the error that paused it) into view —
// pills sit under their block, often below the fold.
function revealFinished(d) {
  const run = getRun();
  if (!run) return;
  const ids = d.type === "run_end"
    ? (d.results ?? [])
    : Object.keys(run.blocks).filter(id => run.blocks[id].status === "error");
  if (!ids.length) return;
  // Wait for the relayout that places the pills, then scroll the first one in.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const pill = canvas()?.querySelector(`.out-pill[data-from="${ids[0]}"]`);
    const main = document.getElementById("main");
    if (!pill || !main) return;
    const p = pill.getBoundingClientRect(), m = main.getBoundingClientRect();
    if (p.top >= m.top && p.bottom <= m.bottom - 56) return;   // already visible above the run controls
    const below = p.bottom - (m.bottom - 72);          // bottom clear of the run controls
    const above = p.top - (m.top + 24);                // but never past the pill's top
    main.scrollBy({ top: p.top < m.top ? above : Math.min(below, above), behavior: "smooth" });
  }));
}

// ─── Pill DOM ────────────────────────────────────────────────────────────────
function shouldShow(st) {
  if (!st) return false;
  if (st.status === "skipped") return false;
  return st.trace.length > 0 || st.history.length > 0 || st.status === "running";
}

function ensurePill(id) {
  let pill = canvas()?.querySelector(`.out-pill[data-from="${id}"]`);
  if (pill) return pill;
  pill = document.createElement("div");
  pill.className = "out-pill";
  pill.dataset.from = id;
  pill.innerHTML = `
    <div class="pill-head"><h6 class="pill-label"></h6><h6 class="pill-status"></h6></div>
    <div class="pill-steps"></div>
    <div class="pill-output md"></div>
    <button class="pill-expand" hidden><h6>Show all</h6></button>
    <div class="pill-foot"><h6></h6></div>`;
  pill.querySelector(".pill-expand").addEventListener("click", (e) => {
    e.stopPropagation();
    pill.classList.toggle("is-expanded");
    syncExpand(pill);
    window.DocuGraph.relayout();
  });
  pill.addEventListener("toggle", () => window.DocuGraph.relayout(), true);
  pill.addEventListener("mousedown", (e) => e.stopPropagation());
  canvas()?.appendChild(pill);
  return pill;
}

function renderPill(id) {
  const run = getRun();
  const st = run?.blocks[id];
  if (!canvas()) return;
  if (!shouldShow(st)) { canvas().querySelector(`.out-pill[data-from="${id}"]`)?.remove(); return; }

  const pill = ensurePill(id);
  const state = st.status === "idle" ? (st.trace.length ? "stopped" : "waiting") : st.status;
  pill.dataset.state = state;
  pill.dataset.stale = st.stale ? "true" : "false";

  pill.querySelector(".pill-label").textContent = window.DocuGraph.isSink(id) ? "Result" : "Output";
  pill.querySelector(".pill-status").textContent =
      st.stale            ? "Out of date"
    : state === "running" ? elapsed(st)
    : state === "done"    ? `${((st.endedAt - st.startedAt) / 1000).toFixed(1)}s`
    : state === "error"   ? "Error"
    : state === "stopped" ? "Stopped"
    : st.history.length   ? `Waiting · pass ${st.history.length + 1}`
    : "";

  renderSteps(pill, st);
  renderOutput(pill, st, state);
  renderFoot(pill, st);
}

function renderFoot(pill, st) {
  const u = st.usage;
  const parts = [];
  if (u.input || u.output) parts.push(`${fmt(u.input)} in · ${fmt(u.output)} out`);
  if (getSettings().provider === "claude" && st.cost) parts.push(money(st.cost));
  pill.querySelector(".pill-foot h6").textContent = parts.join(" · ");
  pill.querySelector(".pill-foot").hidden = !parts.length;
}

// ─── Output (markdown) ───────────────────────────────────────────────────────
function renderOutput(pill, st, state) {
  const out = pill.querySelector(".pill-output");
  let text = null;
  if (state === "done") text = st.output;
  else if (state === "running" || state === "stopped") {
    const last = st.trace[st.trace.length - 1];
    if (last?.type === "text") text = last.text;
  }

  if (state === "error") {
    out.className = "pill-output pill-error";
    out.innerHTML = "";
    const h = document.createElement("h6");
    h.textContent = st.error ?? "Something went wrong.";
    out.appendChild(h);
  } else if (text) {
    out.className = "pill-output md";
    const keep = out.scrollTop;
    out.innerHTML = markdown(text);
    out.scrollTop = keep;
  } else if (state === "running" || state === "waiting") {
    out.className = "pill-output pill-dots";
    if (!out.querySelector(".dot")) out.innerHTML = `<span class="dot"></span><span class="dot"></span><span class="dot"></span>`;
  } else {
    out.className = "pill-output";
    out.innerHTML = "";
  }
  syncExpand(pill);
}

function markdown(text) {
  const html = DOMPurify.sanitize(marked.parse(text), { ADD_ATTR: ["target"] });
  const tpl = document.createElement("template");
  tpl.innerHTML = html;
  tpl.content.querySelectorAll("a[href]").forEach(a => { a.target = "_blank"; a.rel = "noopener noreferrer"; });
  return tpl.innerHTML;
}

function syncExpand(pill) {
  const out = pill.querySelector(".pill-output");
  const btn = pill.querySelector(".pill-expand");
  const expanded = pill.classList.contains("is-expanded");
  const overflowing = out.scrollHeight > out.clientHeight + 2;
  btn.hidden = !(expanded || overflowing) || !out.classList.contains("md");
  btn.querySelector("h6").textContent = expanded ? "Show less" : "Show all";
  out.classList.toggle("is-clipped", overflowing && !expanded);
}

// ─── Steps: prompt, reasoning, tools, decisions ──────────────────────────────
function renderSteps(pill, st) {
  const box = pill.querySelector(".pill-steps");
  const open = new Set([...box.querySelectorAll("details[open]")].map(d => d.dataset.key));
  box.innerHTML = "";
  const rows = buildRows(st);
  // Long agent loops (many tool calls) fold their middle steps into one row,
  // keeping the prompt and the latest steps in view.
  const MAX_ROWS = 8, KEEP_TAIL = 4;
  if (rows.length > MAX_ROWS) {
    const head = rows.findIndex(r => r.icon === "prompt") + 1 || 1;
    const middle = rows.slice(head, rows.length - KEEP_TAIL);
    rows.slice(0, head).forEach(r => box.appendChild(rowEl(r, open.has(r.key))));
    const group = rowEl({ key: "group", icon: "note", summary: `${middle.length} earlier steps`, group: true }, open.has("group"));
    group.classList.add("pill-group");
    const body = group.querySelector(".step-body");
    middle.forEach(r => body.appendChild(rowEl(r, open.has(r.key))));
    box.appendChild(group);
    rows.slice(-KEEP_TAIL).forEach(r => box.appendChild(rowEl(r, open.has(r.key))));
  } else {
    rows.forEach(r => box.appendChild(rowEl(r, open.has(r.key))));
  }
  box.hidden = !rows.length;
}

export function buildRows(st) {
  const rows = [];
  const t = st.trace;

  st.history.forEach((h, n) => {
    if (h.output) rows.push({ key: `hist${n}`, icon: "pass", summary: `Pass ${n + 1} output`, md: h.output });
  });

  // The last text with no tool call after it is the answer — it's shown below, not as a step.
  let finalText = -1;
  for (let i = t.length - 1; i >= 0; i--) {
    if (t[i].type === "text") { finalText = i; break; }
    if (t[i].type === "tool_call") break;
  }

  const calls = new Map();   // tool_use id or name → row awaiting its result
  t.forEach((e, i) => {
    switch (e.type) {
      case "prompt":
        rows.push({ key: `prompt${i}`, icon: "prompt",
                    summary: "Prompt sent" + (e.item ? ` · item ${e.item} of ${e.items}` : "") + (e.pass > 1 ? ` · pass ${e.pass}` : ""),
                    sections: [["System prompt", e.system], ["Message", e.user]] });
        break;
      case "step":
        rows.push({ key: `step${i}`, icon: "step", summary: e.sample ? "Code step · used the sample result" : "Code step · passed the input on",
                    sections: [["What the code will do", e.contract || "(not described yet)"], ["Received", e.received || "(nothing)"]] });
        break;
      case "thinking": {
        const end = t[i + 1]?.at ?? (st.status === "running" ? performance.now() : st.endedAt || e.at);
        const secs = Math.max(0.1, (end - e.at) / 1000).toFixed(1);
        rows.push({ key: `think${i}`, icon: "think", summary: `Thought for ${secs}s`,
                    sections: e.text.trim() ? [[null, e.text]] : [[null, "The reasoning isn't shown with the current setting. In Settings, set “Show in each step” to Reasoning summary."]] });
        break;
      }
      case "text":
        if (i !== finalText) rows.push({ key: `note${i}`, icon: "note", summary: `Said: ${oneLine(e.text, 60)}`, sections: [[null, e.text]] });
        break;
      case "tool_call": {
        const label = TOOL_INFO[e.name]?.label ?? e.name;
        const row = {
          key: `tool${i}`, icon: "tool",
          summary: `${label}${e.auto ? " (URL input)" : e.server ? " (Anthropic)" : ""}${argText(e.name, e.input)}`,
          result: "…", sections: [["Input", JSON.stringify(e.input ?? {}, null, 2)]],
        };
        rows.push(row);
        calls.set(e.id ?? `name:${e.name}`, row);
        break;
      }
      case "tool_result": {
        const row = calls.get(e.id ?? `name:${e.name}`) ?? [...calls.values()].reverse().find(r => r.result === "…");
        if (!row) break;
        row.result = oneLine(String(e.output), 48);
        row.error = e.isError;
        row.sections.push([e.isError ? "Error" : "Result", String(e.output)]);
        calls.delete(e.id ?? `name:${e.name}`);
        break;
      }
      case "route":
        rows.push({
          key: `route${i}`, icon: "route", summary: `Chose → ${e.toTitle}`, accent: true,
          sections: [["Why", e.reason || "—"], ["Options", e.options.map(o => `${o.title}: ${o.when || "(no Description)"}`).join("\n")]],
        });
        break;
      case "review":
        rows.push({
          key: `review${i}`, icon: "review", accent: true,
          summary: e.verdict === "revise"  ? `Sent back for revision · pass ${e.pass} of ${e.max}`
                 : e.verdict === "approve" ? `Approved · pass ${e.pass}`
                 : e.verdict === "final"   ? `Final pass · ${e.pass} of ${e.max}`
                 : `Reached ${e.max} passes · continuing`,
          sections: e.feedback ? [[e.verdict === "approve" ? "Notes" : "Feedback", e.feedback]] : null,
        });
        break;
      case "notice":
        rows.push({ key: `notice${i}`, icon: "notice", summary: e.message, muted: true });
        break;
    }
  });
  return rows;
}

const ICONS = {
  prompt: `<path d="M2 3h8M2 6h8M2 9h5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>`,
  think:  `<circle cx="6" cy="6" r="4" stroke="currentColor" stroke-width="1.3"/><circle cx="6" cy="6" r="1.2" fill="currentColor"/>`,
  note:   `<path d="M2.5 3.5h7v4h-4l-2 2v-2h-1z" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/>`,
  tool:   `<path d="M7.5 2.2a2.5 2.5 0 0 0-2.9 3.3L2 8.1 3.9 10l2.6-2.6a2.5 2.5 0 0 0 3.3-2.9L8.4 5.9 6.6 5.4 6.1 3.6z" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round"/>`,
  route:  `<path d="M2 6h4.5M6.5 6l3-3M6.5 6l3 3M9.5 3H7.8M9.5 3v1.7" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>`,
  review: `<path d="M2.5 6.2 5 8.5l4.5-5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>`,
  notice: `<circle cx="6" cy="6" r="4" stroke="currentColor" stroke-width="1.2"/><path d="M6 3.8v2.6M6 8.2v.1" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>`,
  step:   `<path d="M4.5 2.5c-1 0-1.5.5-1.5 1.5v1c0 .6-.4 1-1 1 .6 0 1 .4 1 1v1c0 1 .5 1.5 1.5 1.5M7.5 2.5c1 0 1.5.5 1.5 1.5v1c0 .6.4 1 1 1-.6 0-1 .4-1 1v1c0 1-.5 1.5-1.5 1.5" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/>`,
  pass:   `<path d="M9.5 4.5A3.8 3.8 0 1 0 9.8 7" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/><path d="M9.8 2.2v2.5H7.3" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/>`,
};

function rowEl(r, isOpen) {
  const icon = `<svg class="step-icon" width="12" height="12" viewBox="0 0 12 12" fill="none">${ICONS[r.icon] ?? ""}</svg>`;
  const head = document.createElement("span");
  head.className = "step-head";
  head.innerHTML = icon;
  const label = document.createElement("h6");
  label.className = "step-label";
  label.textContent = r.summary;
  head.appendChild(label);
  if (r.result !== undefined) {
    const res = document.createElement("h6");
    res.className = "step-result" + (r.error ? " is-error" : "");
    res.textContent = `→ ${r.result}`;
    head.appendChild(res);
  }

  const hasBody = (r.sections && r.sections.length) || r.md || r.group;
  if (!hasBody) {
    const div = document.createElement("div");
    div.className = "pill-step is-plain" + (r.muted ? " is-muted" : "");
    div.appendChild(head);
    return div;
  }

  const det = document.createElement("details");
  det.className = "pill-step" + (r.accent ? " is-accent" : "") + (r.muted ? " is-muted" : "");
  det.dataset.key = r.key;
  det.open = isOpen;
  const sum = document.createElement("summary");
  sum.appendChild(head);
  det.appendChild(sum);
  const body = document.createElement("div");
  body.className = "step-body";
  if (r.md) {
    body.classList.add("md");
    body.innerHTML = markdown(r.md);
  }
  (r.sections ?? []).forEach(([title, text]) => {
    if (title) {
      const h = document.createElement("h6");
      h.className = "step-section-title";
      h.textContent = title;
      body.appendChild(h);
    }
    const pre = document.createElement("pre");
    pre.textContent = text ?? "";
    body.appendChild(pre);
  });
  det.appendChild(body);
  return det;
}

// ─── Formatting ──────────────────────────────────────────────────────────────
function argText(name, input) {
  if (!input) return "";
  const v = input.expression ?? input.url ?? input.name;
  if (name === "current_time") return "";
  if (v !== undefined) return `(${oneLine(String(v), 40)})`;
  const json = JSON.stringify(input);
  return json === "{}" ? "" : `(${oneLine(json, 40)})`;
}

const oneLine = (s, n) => { const l = s.replace(/\s+/g, " ").trim(); return l.length > n ? l.slice(0, n - 1) + "…" : l; };
const fmt     = (n) => n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
const money   = (n) => n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`;
const elapsed = (st) => `${((performance.now() - st.startedAt) / 1000).toFixed(0)}s`;

// Running pills tick their elapsed time.
setInterval(() => {
  const run = getRun();
  if (!run || !["running", "halting"].includes(run.status)) return;
  Object.entries(run.blocks).forEach(([id, st]) => {
    if (st.status !== "running") return;
    const el = canvas()?.querySelector(`.out-pill[data-from="${id}"] .pill-status`);
    if (el) el.textContent = elapsed(st);
  });
}, 1000);
