// ─── cases/store.js ─── Test cases and checks as data: the saved cases, which
// one is active, each block's checks, and the latest results. Saved in this
// browser, exported with the pipeline. Announces changes (events.js); draws
// nothing itself.
//
// A case is a named set of values for the per-run Text and URL input blocks.
// Reference inputs (a style guide, About me) are the same in every case, so
// cases never store them.

import { emit } from "./events.js";

const STORE = "docublock.cases";
export const CURRENT = "current";   // results key when the project has no cases yet

let state   = load();   // { cases: [{ id, name, inputs }], active, checks: { blockId: [line] } }
let results = {};       // caseKey → blockId → { checks: [{ line, state, note }], stale }
let switching = false;  // inputs are being swapped for a case, not edited

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE) || "null");
    if (s && Array.isArray(s.cases)) return { cases: s.cases, active: s.active ?? null, checks: withoutAiChecks(s.checks ?? {}).checks };
  } catch { /* storage blocked or corrupt */ }
  return { cases: [], active: null, checks: {} };
}

// Checks are code only. Older projects could have "Ask the AI" checks (judge
// lines): judging what code can't is a Prompt block's job, so they're dropped.
function withoutAiChecks(checks) {
  let dropped = 0;
  const out = {};
  for (const [id, lines] of Object.entries(checks)) {
    const kept = lines.filter(l => !/^judge\b/.test(String(l).trim()));
    dropped += lines.length - kept.length;
    if (kept.length) out[id] = kept;
  }
  return { checks: out, dropped };
}

function save() {
  try { localStorage.setItem(STORE, JSON.stringify(state)); } catch { /* storage full or blocked */ }
}

const uid = () => Math.random().toString(36).slice(2, 9);

// ─── Reading ─────────────────────────────────────────────────────────────────
export const cases      = () => state.cases;
export const activeId   = () => state.active;
export const activeCase = () => state.cases.find(c => c.id === state.active) ?? null;
export const resultKey  = () => activeCase()?.id ?? CURRENT;
export const caseName   = (key) => key === CURRENT ? "Current inputs" : state.cases.find(c => c.id === key)?.name ?? "Case";
export const allChecks  = () => state.checks;
export const checkLines = (blockId) => [...(state.checks[blockId] ?? [])];
export const resultFor  = (key, blockId) => results[key]?.[blockId];

// The input values a case holds: everything but Reference inputs.
const referenceIds = () => new Set(window.DocuGraph.snapshot().blocks.filter(b => b.reference).map(b => b.id));
function perRunValues() {
  const refs = referenceIds();
  return Object.fromEntries(Object.entries(window.DocuGraph.inputValues()).filter(([id]) => !refs.has(id)));
}

// ─── Cases ───────────────────────────────────────────────────────────────────
export function newCase(name) {
  const c = { id: uid(), name: name.trim() || `Case ${state.cases.length + 1}`, inputs: perRunValues() };
  state.cases.push(c);
  // The first case adopts the results already shown for the current inputs.
  if (state.cases.length === 1 && results[CURRENT]) { results[c.id] = results[CURRENT]; delete results[CURRENT]; }
  state.active = c.id;
  save();
  emit("cases");
}

export function selectCase(id) {
  const c = state.cases.find(x => x.id === id);
  if (!c) return;
  state.active = id;
  // Older cases may still hold a Reference input's value; it isn't theirs to set.
  const refs = referenceIds();
  switching = true;
  try { window.DocuGraph.setInputValues(Object.fromEntries(Object.entries(c.inputs).filter(([k]) => !refs.has(k)))); } finally { switching = false; }
  save();
  emit("cases");
}

export function deleteCase(id) {
  state.cases = state.cases.filter(c => c.id !== id);
  delete results[id];
  if (state.active === id) state.active = state.cases[0]?.id ?? null;
  save();
  emit("cases");
}

export function renameCase(id, name) {
  const c = state.cases.find(x => x.id === id);
  if (!c || !name.trim()) return;
  c.name = name.trim().slice(0, 40);
  save();
  emit("cases");
}

// ─── Checks and results ──────────────────────────────────────────────────────
export function setChecks(blockId, lines) {
  if (lines.length) state.checks[blockId] = lines; else delete state.checks[blockId];
  save();
  markStale(Object.keys(results), [blockId]);
  emit("cases");
}

export function setResults(key, scored) {
  results[key] = { ...results[key], ...scored };
  emit("results");
}

export function summarise(keys) {
  let passed = 0, total = 0;
  for (const key of keys) for (const r of Object.values(results[key] ?? {})) for (const c of r.checks) {
    if (c.state === "skip") continue;
    total++;
    if (c.state === "pass") passed++;
  }
  return { passed, total };
}

// Editing a per-run input while a case is active edits that case, and puts
// only that case's results out of date. Editing a prompt, its checks or a
// Reference input puts that block's results, and everything after it, out of
// date in every case.
window.addEventListener("docublock-edited", (e) => {
  if (switching) return;
  const id = e.detail.id;
  const values = window.DocuGraph.inputValues();
  if (id in values && !referenceIds().has(id)) {
    const c = activeCase();
    if (c) { c.inputs[id] = values[id]; save(); }
    markStale([resultKey()], downstream(id));
  } else {
    markStale(Object.keys(results), [id, ...downstream(id)]);
  }
});

// Reference switched on: no case keeps its own value any more. Switched off:
// every case starts from the value on the canvas now.
window.addEventListener("docublock-reference", (e) => {
  const { id, reference } = e.detail;
  const value = window.DocuGraph.inputValues()[id];
  for (const c of state.cases) {
    if (reference) delete c.inputs[id];
    else if (value !== undefined) c.inputs[id] = value;
  }
  save();
});

function downstream(id) {
  const { edges } = window.DocuGraph.snapshot();
  const seen = new Set();
  const visit = (x) => edges.filter(e => e.from === x && !e.back).forEach(e => { if (!seen.has(e.to)) { seen.add(e.to); visit(e.to); } });
  visit(id);
  return [...seen];
}

function markStale(keys, ids) {
  let changed = false;
  for (const key of keys) for (const id of ids) {
    const r = results[key]?.[id];
    if (r && !r.stale) { r.stale = true; changed = true; }
  }
  if (changed) emit("results");
}

// ─── Export / import (called by canvas/exchange.js) ─────────────────────────
// [CASE] sections follow the pipeline. Each input's value sits under a
// "--- input <id> ---" line, in the same encoding as block bodies.
export function exportText() {
  const existing = perRunValues();
  return state.cases.map(c => {
    const lines = ["[CASE]", `name: ${c.name}`];
    if (c.id === state.active) lines.push("active: yes");
    Object.entries(c.inputs).filter(([id]) => id in existing).forEach(([id, v]) => lines.push(`--- input ${id} ---`, v));
    lines.push("[/CASE]", "");
    return lines.join("\n");
  }).join("\n");
}

export function parseExport(text) {
  const parsed = [];
  let active = null;
  for (const m of text.matchAll(/\[CASE\]\n([\s\S]*?)\n\[\/CASE\]/g)) {
    const chunk = m[1];
    const first = chunk.search(/^--- input \S+ ---$/m);
    const head = first === -1 ? chunk : chunk.slice(0, first);
    const c = { id: uid(), name: head.match(/^name:\s*(.+)$/m)?.[1].trim() || `Case ${parsed.length + 1}`, inputs: {} };
    if (/^active:\s*yes$/m.test(head)) active = c.id;
    if (first !== -1) {
      const parts = chunk.slice(first).split(/^--- input (\S+) ---\n?/m);
      for (let i = 1; i < parts.length; i += 2) c.inputs[parts[i]] = parts[i + 1].replace(/\n$/, "");
    }
    parsed.push(c);
  }
  return parsed.length ? { cases: parsed, active: active ?? parsed[0].id } : null;
}

export function replace({ cases: list = [], active = null, checks = {} } = {}) {
  const kept = withoutAiChecks(checks);
  state = { cases: list, active, checks: kept.checks };
  results = {};
  save();
  emit("cases");
  if (kept.dropped) emit("status", { text: `${kept.dropped} “Ask the AI” check${kept.dropped === 1 ? " was" : "s were"} removed: checks are code only now. To judge something code can't, add a Prompt block after that step.`, replace: true });
}

// Case values are stored in the export encoding; this gives the text as a
// step receives it, with chips as their category's XML tags.
export function plainText(value) {
  const tags = window.chipTagByColor?.() ?? {};
  return String(value)
    .replace(/§\[([^|]+)\|([\s\S]*?)\]§/g, (_, color, text) => {
      const tag = tags[color.trim().toUpperCase()];
      const t = text.replace(/\\\]§/g, "]§").replace(/​/g, "");
      return tag ? `<${tag}>${t}</${tag}>` : t;
    })
    .replace(/\\\[\//g, "[/");
}
