// ─── Checks: what good output from a block looks like ────────────────────────
// Each check reads like a sentence with blanks, the same way library phrases
// do. Every one is code: an exact yes or no with no model involved. "Write
// your own" runs sealed off (below). Judging what code can't, such as tone,
// is a Prompt block's job, not a check's.
//
import { readJson } from "./util.js";

// A check is stored as one line: its type, then its blanks separated by " | "
// (a single blank needs no separator).

export const CHECK_TYPES = {
  json:      { label: "Is valid data", hint: "Structured data (JSON) a program can read. Not needed if you also use Includes" },
  has:       { label: "Includes …", hint: "A named part is there, even if it's empty",
               fields: [{ placeholder: "what to look for, e.g. placements" }] },
  once:      { label: "Nothing missing, nothing twice …", hint: "Every item from an earlier step shows up exactly once",
               fields: [{ placeholder: "an item, e.g. f1" }, { step: true }, { placeholder: "where, e.g. placements (optional)", optional: true }] },
  real:      { label: "Only uses what exists …", hint: "Every choice is one from a list, e.g. every group number is a real group. Numbers count from 1",
               fields: [{ placeholder: "which value, e.g. g" }, { placeholder: "the list, e.g. groups" }] },
  range:     { label: "Stays in range …", hint: "Every number is between two limits",
               fields: [{ placeholder: "which number, e.g. x" }, { placeholder: "lowest, e.g. -1", number: true }, { placeholder: "highest, e.g. 1", number: true }] },
  max_words: { label: "At most … words", hint: "A word limit",
               fields: [{ placeholder: "e.g. 200", number: true, positive: true }] },
  contains:  { label: "Mentions …", hint: "These words appear somewhere (any case)",
               fields: [{ placeholder: "e.g. Paris" }] },
  excludes:  { label: "Never mentions …", hint: "These words never appear (any case)",
               fields: [{ placeholder: "e.g. TODO" }] },
  code:      { label: "Write your own …", hint: "For anything else: a few lines of JavaScript",
               fields: [{ placeholder: "name, e.g. Every file placed once" }, { code: true }] },
};

export const CODE_PLACEHOLDER = "Return true if it passes, or a message saying what failed.\nYou can use output (the text), json (the same, read as JSON) and received (what each earlier step sent, by name).";

// ─── Reading and writing a check line ────────────────────────────────────────
export function checkLine(type, values) {
  const fields = CHECK_TYPES[type]?.fields ?? [];
  if (type === "code") return `code ${values[0].trim()} | ${JSON.stringify(values[1])}`;
  const vals = fields.map((f, i) => String(values[i] ?? "").trim());
  while (vals.length && fields[vals.length - 1]?.optional && !vals[vals.length - 1]) vals.pop();
  return vals.length ? `${type} ${vals.join(" | ")}` : type;
}

export function parseCheck(line) {
  const m = String(line).trim().match(/^(\w+)(?:\s+([\s\S]*))?$/);
  const type = m?.[1], rest = m?.[2] ?? "";
  const t = CHECK_TYPES[type];
  if (!t) return null;
  const fields = t.fields ?? [];
  let args;
  if (type === "code") {
    const at = rest.indexOf(" | ");
    if (at < 0) return null;
    try { args = [rest.slice(0, at).trim(), JSON.parse(rest.slice(at + 3))]; } catch { return null; }
  } else {
    args = fields.length > 1 ? rest.split(" | ").map(s => s.trim()) : [rest.trim()];
  }
  for (const [i, f] of fields.entries()) {
    const v = args[i] ?? "";
    if (!v && !f.optional) return null;
    if (v && f.number && !Number.isFinite(Number(v))) return null;
    if (f.positive && !(Number(v) > 0)) return null;
  }
  return { type, args };
}

// The check as a plain sentence, for menus, tooltips and hand-off documents.
export function describeCheck(line) {
  const c = parseCheck(line);
  if (!c) return line;
  const [a, b, d] = c.args;
  switch (c.type) {
    case "json":      return "Is valid data";
    case "has":       return `Includes “${a}”`;
    case "once":      return `Nothing missing, nothing twice: every item like “${a}” from ${b} shows up exactly once${d ? ` in “${d}”` : ""}`;
    case "real":      return `Every “${a}” is one of the “${b}”`;
    case "range":     return `Every “${a}” is between ${b} and ${d}`;
    case "max_words": return `At most ${a} words`;
    case "contains":  return `Mentions “${a}”`;
    case "excludes":  return `Never mentions “${a}”`;
    case "code":      return a;
  }
}

// ─── Scoring the exact checks ────────────────────────────────────────────────
// received: what each step feeding this block sent, by its title.
export function scoreExact(c, output, received) {
  const out = String(output ?? "");
  const json = readJson(out);
  const [a, b, d] = c.args;
  const needJson = () => ({ state: "fail", note: "The result isn't structured data, so there's nothing to look inside." });
  switch (c.type) {
    case "json":
      return json !== undefined ? { state: "pass", note: "Valid." } : { state: "fail", note: "Not valid data: a program couldn't read it." };
    case "has":
      if (json === undefined) return needJson();
      return partsNamed(json, a).length ? { state: "pass", note: "It's there." } : { state: "fail", note: `“${a}” isn't there.` };
    case "once": {
      if (!(b in received)) return { state: "fail", note: `No step called “${b}” feeds this block.` };
      const pattern = itemPattern(a);
      const wanted = [...new Set(String(received[b]).match(pattern) ?? [])];
      if (!wanted.length) return { state: "pass", note: `Nothing like “${a}” in ${b}, so nothing can be missing.` };
      let found;
      if (d) {
        if (json === undefined) return needJson();
        const parts = partsNamed(json, d);
        if (!parts.length) return { state: "fail", note: `“${d}” isn't there.` };
        found = parts.flatMap(leaves).map(String).filter(v => exactItem(a).test(v));
      } else {
        found = json !== undefined ? leaves(json).map(String).filter(v => exactItem(a).test(v)) : out.match(pattern) ?? [];
      }
      const count = (x) => found.filter(v => v === x).length;
      const missing = wanted.filter(x => !count(x));
      const twice = wanted.filter(x => count(x) > 1);
      if (!missing.length && !twice.length) return { state: "pass", note: wanted.length === 1 ? "It shows up once." : `All ${wanted.length} show up once.` };
      return { state: "fail", note: [missing.length && `Missing: ${list(missing)}.`, twice.length && `More than once: ${list(twice)}.`].filter(Boolean).join(" ") };
    }
    case "real": {
      if (json === undefined) return needJson();
      const entries = partsNamed(json, b).find(Array.isArray);
      if (!entries) return { state: "fail", note: `There's no “${b}” list to compare with.` };
      const values = partsNamed(json, a).filter(v => v !== null && typeof v !== "object");
      const bad = values.filter(v => {
        const n = Number(v);
        if (v !== "" && Number.isFinite(n)) return !(Number.isInteger(n) && n >= 1 && n <= entries.length);
        return !entries.some(e => e === v || (e && typeof e === "object" && [e.name, e.title, e.id].includes(v)));
      });
      if (!values.length) return { state: "pass", note: `No “${a}” to check.` };
      return bad.length ? { state: "fail", note: `Not one of the “${b}”: ${list([...new Set(bad.map(String))])}.` } : { state: "pass", note: `All ${values.length} are in “${b}”.` };
    }
    case "range": {
      if (json === undefined) return needJson();
      const low = Number(b), high = Number(d);
      const values = partsNamed(json, a).filter(v => v !== null && typeof v !== "object");
      const bad = values.filter(v => !Number.isFinite(Number(v)) || Number(v) < low || Number(v) > high);
      if (!values.length) return { state: "pass", note: `No “${a}” to check.` };
      return bad.length ? { state: "fail", note: `Out of range: ${list(bad.map(String))}.` } : { state: "pass", note: `All ${values.length} are in range.` };
    }
    case "max_words": {
      const n = out.trim().split(/\s+/).filter(Boolean).length;
      return { state: n <= Number(a) ? "pass" : "fail", note: `${n} word${n === 1 ? "" : "s"}.` };
    }
    case "contains": {
      const ok = out.toLowerCase().includes(a.toLowerCase());
      return { state: ok ? "pass" : "fail", note: ok ? "It's mentioned." : "It isn't mentioned." };
    }
    case "excludes": {
      const ok = !out.toLowerCase().includes(a.toLowerCase());
      return { state: ok ? "pass" : "fail", note: ok ? "Not mentioned." : "It's mentioned." };
    }
  }
  return null;   // code is scored elsewhere
}

const list = (xs) => xs.length > 8 ? `${xs.slice(0, 8).join(", ")} and ${xs.length - 8} more` : xs.join(", ");

// Every value stored under a key with this name, anywhere in the result.
function partsNamed(value, name, out = []) {
  if (Array.isArray(value)) value.forEach(v => partsNamed(v, name, out));
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      if (k === name) out.push(v);
      partsNamed(v, name, out);
    }
  }
  return out;
}

function leaves(value) {
  if (Array.isArray(value)) return value.flatMap(leaves);
  if (value && typeof value === "object") return Object.values(value).flatMap(leaves);
  return [value];
}

// "f1" → items like f1, f2, f140: the example's letters, any number in place of its digits.
const itemBody = (example) => example.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\d+/g, "\\d+");
const itemPattern = (example) => new RegExp(`(?<![A-Za-z0-9_])${itemBody(example)}(?![A-Za-z0-9_])`, "g");
const exactItem = (example) => new RegExp(`^${itemBody(example)}$`);

// ─── "Write your own": sealed off ────────────────────────────────────────────
// The code runs in a sandboxed frame with its own blank origin: it can't read
// DocuBlock's storage (where the API key lives), reach the page, or use the
// network. It gets the result and what the block received, and has a second.
const SANDBOX = `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'">
<script>
addEventListener("message", (e) => {
  const { code, output, received } = e.data;
  let json = null;
  try { json = JSON.parse(String(output).trim().replace(/^\`\`\`[\\w-]*\\n([\\s\\S]*?)\\n?\`\`\`$/, "$1")); } catch {}
  let reply;
  try { reply = { value: new Function("output", "json", "received", code)(output, json, received) }; }
  catch (err) { reply = { error: String(err && err.message || err) }; }
  if (typeof reply.value !== "string" && typeof reply.value !== "boolean") reply.value = reply.value === undefined ? undefined : Boolean(reply.value);
  parent.postMessage(reply, "*");
});
<\/script>`;

// Each check gets its own frame, so a check that never ends can only fail itself.
const replies = new Map();   // frame window → resolve

globalThis.window?.addEventListener("message", (e) => {
  const done = replies.get(e.source);
  if (done) done(e.data);
});

// One at a time: sealed frames can share a thread, so a check that never ends
// would stall any running beside it.
let queue = Promise.resolve();
export function scoreCode(code, output, received) {
  const next = queue.then(() => runCode(code, output, received));
  queue = next.catch(() => {});
  return next;
}

async function runCode(code, output, received) {
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.hidden = true;
  frame.srcdoc = SANDBOX;
  const loaded = new Promise(resolve => frame.addEventListener("load", resolve, { once: true }));
  document.body.appendChild(frame);
  await loaded;
  const win = frame.contentWindow;
  const reply = await new Promise(resolve => {
    const timer = setTimeout(() => resolve({ timedOut: true }), 1000);
    replies.set(win, (data) => { clearTimeout(timer); resolve(data); });
    win.postMessage({ code, output: String(output ?? ""), received }, "*");
  });
  replies.delete(win);
  frame.remove();   // also stops a check that was still running
  if (reply.timedOut) return { state: "fail", note: "It took longer than a second, so it was stopped." };
  if (reply.error) return { state: "fail", note: `The check itself has a mistake: ${reply.error}` };
  if (reply.value === true) return { state: "pass", note: "Passed." };
  if (typeof reply.value === "string" && reply.value.trim()) return { state: "fail", note: reply.value.trim() };
  return { state: "fail", note: "It didn't pass." };
}
