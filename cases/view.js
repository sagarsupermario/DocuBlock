// ─── cases/view.js ─── What you see of test cases and checks: the case button
// in the run bar, the Checks button and one dot per case on each prompt block,
// their menus, and the checks summary in the run bar. Repaints when the
// store, scoring or run-all announce a change (events.js).

import { CHECK_TYPES, CODE_PLACEHOLDER, checkLine, parseCheck, describeCheck } from "../checks.js";
import { CURRENT, cases, activeId, activeCase, caseName, checkLines, resultFor,
         newCase, selectCase, deleteCase, renameCase, setChecks } from "./store.js";
import { runAllCases, runProgress } from "./run-all.js";
import { on } from "./events.js";

const caseBtn = document.getElementById("case-btn");
const { heading, divider, item, fieldItem, esc } = window.DocuMenu;
const openMenu = (btn, className, build) => window.DocuMenu.open(btn, { className, build });
const closeMenu = () => window.DocuMenu.close();

// ─── Painting ────────────────────────────────────────────────────────────────
export function paintAll() { paintCaseButton(); paintBlocks(); }

function paintCaseButton() {
  const progress = runProgress();
  caseBtn.querySelector(".export-label").textContent = progress ? `Case ${progress.n} of ${progress.total}` : activeCase()?.name ?? "Cases";
  caseBtn.classList.toggle("has-case", !!activeCase());
}

function paintBlocks() {
  document.querySelectorAll('.prompt-wrapper[data-kind="prompt"]').forEach(decorate);
}

// The Checks button and the dots, added to a prompt block's header.
function decorate(w) {
  const id = w.dataset.id;
  const right = w.querySelector(".prompt-header-right");
  if (!right) return;
  let btn = right.querySelector(".checks-btn");
  let dots = right.querySelector(".check-dots");
  if (!btn) {
    dots = document.createElement("span");
    dots.className = "check-dots";
    btn = document.createElement("button");
    btn.className = "checks-btn";
    btn.setAttribute("aria-haspopup", "menu");
    btn.innerHTML = `<span class="export-label"></span>`;
    btn.addEventListener("click", (e) => { e.stopPropagation(); openChecksMenu(btn, id); });
    const tools = right.querySelector(".tools-btn");
    right.insertBefore(btn, tools);
    right.insertBefore(dots, btn);
  }
  const lines = checkLines(id);
  btn.querySelector(".export-label").textContent = lines.length ? `Checks · ${lines.length}` : "Checks";

  // One dot per case that has results for this block, in case order.
  const keys = cases().length ? cases().map(c => c.id) : [CURRENT];
  dots.innerHTML = "";
  if (!lines.length) return;
  for (const key of keys) {
    const r = resultFor(key, id);
    if (!r) continue;
    const scored = r.checks.filter(c => c.state !== "skip");
    const failed = scored.filter(c => c.state !== "pass");
    const dot = document.createElement("span");
    dot.className = "check-dot " + (!scored.length ? "is-skip" : failed.length ? "is-fail" : "is-pass") + (r.stale ? " is-stale" : "");
    const skipNote = r.checks[0]?.note?.replace(/\.$/, "").replace(/^\w/, c => c.toLowerCase()) ?? "not reached";
    dot.title = `${caseName(key)}: ${scored.length ? `${scored.length - failed.length} of ${scored.length} passed` : skipNote}`
      + (r.stale ? " (out of date)" : "")
      + r.checks.map(c => `\n${c.state === "pass" ? "✓" : c.state === "skip" ? "–" : "✗"} ${describeCheck(c.line)}${c.note ? ` · ${c.note}` : ""}`).join("");
    dots.appendChild(dot);
  }
}

// The run bar's last line: "… · Jazz posters: 6 of 6 checks passed".
function setStatus({ text, replace = false }) {
  const status = document.getElementById("run-status");
  if (!status) return;
  const base = replace ? "" : status.textContent.replace(/ · (Checking…|.+: \d+ of \d+ checks passed.*)$/, "");
  status.textContent = base ? `${base} · ${text}` : text;
}

on("cases", paintAll);
on("results", paintBlocks);
on("progress", paintCaseButton);
on("status", setStatus);
window.addEventListener("docublock-rendered", paintBlocks);

// ─── Case menu ───────────────────────────────────────────────────────────────
caseBtn.addEventListener("click", (e) => { e.stopPropagation(); openCaseMenu(); });

function openCaseMenu() {
  openMenu(caseBtn, "case-menu", (el, redraw) => {
    const progress = runProgress();
    heading(el, "Test cases · saved inputs to run the pipeline on. Double-click a name to rename it.");
    cases().forEach(c => {
      const li = item(el, {
        label: c.name, checked: c.id === activeId(),
        onClick: () => { if (!runProgress()) { selectCase(c.id); redraw(); } },
        remove: progress ? null : () => { deleteCase(c.id); redraw(); },
      });
      li.querySelector(".add-menu-label").addEventListener("dblclick", (e) => {
        e.stopPropagation();
        const name = e.currentTarget;
        name.contentEditable = "true";
        name.focus();
        document.getSelection().selectAllChildren(name);
        name.addEventListener("keydown", (k) => { k.stopPropagation(); if (k.key === "Enter") { k.preventDefault(); name.blur(); } });
        name.addEventListener("blur", () => { renameCase(c.id, name.innerText); redraw(); }, { once: true });
      });
    });
    const n = cases().length;
    if (n) divider(el);
    fieldItem(el, {
      label: "New case from current inputs",
      hint: "Saves what's in the input blocks now",
      placeholder: `Name, e.g. ${["Easy", "Tricky", "Broken input"][n] ?? "Edge case"}`,
      onSubmit: (name) => { newCase(name); redraw(); },
    });
    const prompts = window.DocuGraph.snapshot().blocks.filter(b => b.kind === "prompt").length;
    item(el, {
      label: progress ? `Running case ${progress.n} of ${progress.total}…` : n ? `Run all ${n} case${n === 1 ? "" : "s"}` : "Run all cases",
      hint: n ? `At least ${n * prompts} AI calls` : "Save a case first",
      disabled: !n || !!progress,
      onClick: () => { closeMenu(); runAllCases(); },
    });
  });
}

// ─── Checks menu ─────────────────────────────────────────────────────────────
function openChecksMenu(btn, blockId) {
  openMenu(btn, "checks-menu", (el, redraw) => {
    heading(el, "Checks · what a good result from this block looks like. Checked after every run.");
    const lines = checkLines(blockId);
    lines.forEach((line, i) => item(el, {
      label: describeCheck(line),
      remove: () => { setChecks(blockId, lines.filter((_, j) => j !== i)); redraw(); },
    }));
    if (lines.length) divider(el);
    const add = (line) => { setChecks(blockId, [...lines, line]); redraw(); };
    const steps = stepsFeeding(blockId);
    Object.entries(CHECK_TYPES).forEach(([type, t]) => {
      if (!t.fields) item(el, { label: `+ ${t.label}`, hint: t.hint, onClick: () => add(type) });
      else formItem(el, { label: `+ ${t.label}`, hint: t.hint, fields: t.fields, steps,
                          onSubmit: (values) => { const line = checkLine(type, values); if (parseCheck(line)) add(line); else return "Fill in every blank first."; } });
    });
  });
}

// An item that opens a small form of blanks when clicked. The last field (or
// the Add button) submits; onSubmit may return a message to show instead.
function formItem(el, { label, hint, fields, steps, onSubmit }) {
  const li = item(el, { label, hint, onClick: () => {
    if (li.querySelector(".menu-form")) return;
    const form = document.createElement("div");
    form.className = "menu-form";
    const inputs = fields.map(f => {
      let input;
      if (f.step) {
        input = document.createElement("select");
        input.innerHTML = steps.length ? steps.map(s => `<option>${esc(s)}</option>`).join("") : `<option value="">No step sends to this block</option>`;
      } else if (f.code) {
        input = document.createElement("textarea");
        input.rows = 6;
        input.placeholder = CODE_PLACEHOLDER;
        input.spellcheck = false;
      } else {
        input = document.createElement("input");
        input.type = "text";
        input.inputMode = f.number ? "decimal" : "text";
        input.placeholder = f.placeholder;
      }
      input.className = "menu-field";
      form.appendChild(input);
      return input;
    });
    const row = document.createElement("div");
    row.className = "menu-form-row";
    row.innerHTML = `<span class="add-menu-hint menu-form-note"></span><button class="menu-add"><span class="export-label">Add</span></button>`;
    form.appendChild(row);
    li.querySelector(".add-menu-text").appendChild(form);
    window.DocuMenu.place();
    form.scrollIntoView({ block: "nearest" });
    inputs[0].focus();
    const submit = () => { const note = onSubmit(inputs.map(i => i.value)); if (note) row.querySelector(".menu-form-note").textContent = note; };
    row.querySelector(".menu-add").addEventListener("click", (e) => { e.stopPropagation(); submit(); });
    form.addEventListener("click", (e) => e.stopPropagation());
    form.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !(e.target.tagName === "TEXTAREA" && !(e.metaKey || e.ctrlKey))) { e.preventDefault(); submit(); }
    });
  } });
  return li;
}

// Titles of the steps that send to this block, for "from which step".
function stepsFeeding(blockId) {
  const { blocks, edges } = window.DocuGraph.snapshot();
  return edges.filter(e => e.to === blockId && !e.back).map(e => blocks.find(b => b.id === e.from)?.title).filter(Boolean);
}
