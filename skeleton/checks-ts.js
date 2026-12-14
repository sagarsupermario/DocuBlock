// ─── skeleton/checks-ts.js ─── cases.ts, checks.ts and code-checks.ts: test cases and checks as tests.

import { json, tmpl } from "./helpers.js";

// ─── cases.ts and checks.ts ──────────────────────────────────────────────────
export function casesTs({ blocks, names }) {
  const inputs = blocks.filter(b => ["text", "url", "file"].includes(b.kind));
  const current = Object.fromEntries(inputs.map(b => [b.id, b.kind === "url" ? b.url ?? "" : b.kind === "file" ? b.file?.text ?? "" : b.text ?? ""]));
  const saved = window.DocuCases?.list() ?? [];
  const cases = saved.length
    ? saved.map(c => ({ name: c.name, values: Object.fromEntries(inputs.map(b => [b.id, c.inputs[b.id] !== undefined ? window.DocuCases.plainText(c.inputs[b.id]) : current[b.id]])) }))
    : [{ name: "Current inputs", values: current }];
  const fileNote = inputs.some(b => b.kind === "file") ? "\n// File inputs aren't saved with cases: paste each file's text in (TODO where empty)." : "";
  return `// Test cases from DocuBlock: the inputs the pipeline was tested on.${fileNote}

import type { Inputs } from "./pipeline.js";

export const CASES: { name: string; inputs: Inputs }[] = [
${cases.map(c => `  {
    name: ${JSON.stringify(c.name)},
    inputs: {
${inputs.map(b => `      ${names[b.id]}: \`${tmpl(c.values[b.id] ?? "")}\`,${b.kind === "file" && !c.values[b.id] ? " // TODO: the file's text" : ""}`).join("\n")}
    },
  },`).join("\n")}
];
`;
}

export function checksTs({ blocks }) {
  const describe = window.DocuCases?.describeCheck ?? (l => l);
  const checks = blocks.filter(b => b.kind === "prompt")
    .flatMap(b => (window.DocuCases?.checkLines(b.id) ?? []).map(line => ({ step: b.id, title: b.title, label: describe(line), line })));
  return `// Acceptance checks from DocuBlock: what good output looks like, step by step.
// Each gives an exact yes or no in plain code. Checks you wrote yourself are
// in code-checks.ts.

import { unfence, type RunResult } from "./runtime.js";
import { pipeline } from "./pipeline.js";
import { CODE_CHECKS } from "./code-checks.js";

export interface Check { step: string; title: string; label: string; line: string }

export const CHECKS: Check[] = ${json(checks)};

export interface Score { pass: boolean; skipped?: boolean; note: string }

/** What each step feeding a step sent it in a run, by the sender's title. */
export function receivedBy(stepId: string, result: RunResult): Record<string, string> {
  const out: Record<string, string> = {};
  for (const a of pipeline.arrows.filter(a => a.to === stepId)) {
    out[result.titles[a.from]] = result.outputs[a.from] ?? result.inputs[a.from] ?? "";
  }
  return out;
}

export async function score(check: Check, result: RunResult): Promise<Score> {
  const output = result.outputs[check.step];
  if (output === undefined) return { pass: true, skipped: true, note: "Not reached in this run." };
  if (result.nothingToDo.includes(check.step)) return { pass: true, skipped: true, note: "Nothing to check: it had no items to work on." };
  const received = receivedBy(check.step, result);
  const [, type, rest = ""] = check.line.match(/^(\\w+)(?:\\s+([\\s\\S]*))?$/) ?? [];
  if (type === "code") {
    const fn = CODE_CHECKS[check.line];
    let value: unknown;
    try { value = fn(output, readJson(output) ?? null, received); }
    catch (err) { return { pass: false, note: "The check itself has a mistake: " + (err as Error).message }; }
    if (value === true) return { pass: true, note: "Passed." };
    return { pass: false, note: typeof value === "string" && value.trim() ? value.trim() : "It didn't pass." };
  }
  return exact(type ?? "", rest.split(" | ").map(x => x.trim()), output, received);
}
` + EXACT_TS;
}

// The exact checks, as in checks.js. Written without template literals so it
// sits inside this file's own template unchanged.
const EXACT_TS = String.raw`
function exact(type: string, args: string[], output: string, received: Record<string, string>): Score {
  const json = readJson(output);
  const [a, b, d] = args;
  const noJson: Score = { pass: false, note: "The result isn't structured data, so there's nothing to look inside." };
  switch (type) {
    case "json":
      return json !== undefined ? { pass: true, note: "Valid." } : { pass: false, note: "Not valid data: a program couldn't read it." };
    case "has":
      if (json === undefined) return noJson;
      return partsNamed(json, a).length ? { pass: true, note: "It's there." } : { pass: false, note: "“" + a + "” isn't there." };
    case "once": {
      if (!(b in received)) return { pass: false, note: "No step called “" + b + "” feeds this step." };
      const wanted = [...new Set(received[b].match(itemPattern(a)) ?? [])];
      if (!wanted.length) return { pass: true, note: "Nothing like “" + a + "” in " + b + ", so nothing can be missing." };
      const whole = new RegExp("^" + itemBody(a) + "$");
      let found: string[];
      if (d) {
        if (json === undefined) return noJson;
        const parts = partsNamed(json, d);
        if (!parts.length) return { pass: false, note: "“" + d + "” isn't there." };
        found = parts.flatMap(leaves).map(String).filter(v => whole.test(v));
      } else {
        found = json !== undefined ? leaves(json).map(String).filter(v => whole.test(v)) : output.match(itemPattern(a)) ?? [];
      }
      const count = (x: string) => found.filter(v => v === x).length;
      const missing = wanted.filter(x => !count(x));
      const twice = wanted.filter(x => count(x) > 1);
      if (!missing.length && !twice.length) return { pass: true, note: wanted.length === 1 ? "It shows up once." : "All " + wanted.length + " show up once." };
      return { pass: false, note: [missing.length ? "Missing: " + list(missing) + "." : "", twice.length ? "More than once: " + list(twice) + "." : ""].filter(Boolean).join(" ") };
    }
    case "real": {
      if (json === undefined) return noJson;
      const entries = partsNamed(json, b).find(Array.isArray) as unknown[] | undefined;
      if (!entries) return { pass: false, note: "There's no “" + b + "” list to compare with." };
      const values = partsNamed(json, a).filter(v => v === null || typeof v !== "object");
      const bad = values.filter(v => {
        const n = Number(v);
        if (v !== "" && Number.isFinite(n)) return !(Number.isInteger(n) && n >= 1 && n <= entries.length);
        return !entries.some(e => e === v || (!!e && typeof e === "object" && [(e as Record<string, unknown>).name, (e as Record<string, unknown>).title, (e as Record<string, unknown>).id].includes(v)));
      });
      if (!values.length) return { pass: true, note: "No “" + a + "” to check." };
      return bad.length ? { pass: false, note: "Not one of the “" + b + "”: " + list([...new Set(bad.map(String))]) + "." } : { pass: true, note: "All " + values.length + " are in “" + b + "”." };
    }
    case "range": {
      if (json === undefined) return noJson;
      const low = Number(b), high = Number(d);
      const values = partsNamed(json, a).filter(v => v === null || typeof v !== "object");
      const bad = values.filter(v => !Number.isFinite(Number(v)) || Number(v) < low || Number(v) > high);
      if (!values.length) return { pass: true, note: "No “" + a + "” to check." };
      return bad.length ? { pass: false, note: "Out of range: " + list(bad.map(String)) + "." } : { pass: true, note: "All " + values.length + " are in range." };
    }
    case "max_words": {
      const n = output.trim().split(/\s+/).filter(Boolean).length;
      return { pass: n <= Number(a), note: n + (n === 1 ? " word." : " words.") };
    }
    case "contains":
      return output.toLowerCase().includes(a.toLowerCase()) ? { pass: true, note: "It's mentioned." } : { pass: false, note: "“" + a + "” isn't mentioned." };
    case "excludes":
      return output.toLowerCase().includes(a.toLowerCase()) ? { pass: false, note: "“" + a + "” is mentioned." } : { pass: true, note: "Not mentioned." };
  }
  return { pass: false, note: "Unknown check: " + type };
}

const list = (xs: string[]) => xs.length > 8 ? xs.slice(0, 8).join(", ") + " and " + (xs.length - 8) + " more" : xs.join(", ");

function readJson(s: string): unknown {
  const text = unfence(s);
  if (!/^[\[{"]/.test(text)) return undefined;
  try { return JSON.parse(text); } catch { return undefined; }
}

// Every value stored under a key with this name, anywhere in the result.
function partsNamed(value: unknown, name: string, out: unknown[] = []): unknown[] {
  if (Array.isArray(value)) value.forEach(v => partsNamed(v, name, out));
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      if (k === name) out.push(v);
      partsNamed(v, name, out);
    }
  }
  return out;
}

function leaves(value: unknown): unknown[] {
  if (Array.isArray(value)) return value.flatMap(leaves);
  if (value && typeof value === "object") return Object.values(value).flatMap(leaves);
  return [value];
}

// "f1" → items like f1, f2, f140: the example's letters, any number in place of its digits.
const itemBody = (example: string) => example.trim().replace(/[.*+?^$\{\}()|[\]\\]/g, "\\$&").replace(/\d+/g, "\\d+");
const itemPattern = (example: string) => new RegExp("(?<![A-Za-z0-9_])" + itemBody(example) + "(?![A-Za-z0-9_])", "g");
`;

// ─── code-checks.ts: checks people wrote themselves ─────────────────────────
export function codeChecksTs({ blocks }) {
  const lines = blocks.filter(b => b.kind === "prompt").flatMap(b => window.DocuCases?.checkLines(b.id) ?? [])
    .map(line => ({ line, c: window.DocuCases?.parseCheck(line) })).filter(x => x.c?.type === "code");
  return `// @ts-nocheck: these were written in plain JavaScript in DocuBlock.
// Checks written by hand in DocuBlock, keyed by their check line. Each gets
// the step's result as text (output), the same read as JSON (json, or null),
// and what each earlier step sent it, by name (received). It returns true,
// or a message saying what failed.

export const CODE_CHECKS: Record<string, (output: string, json: any, received: Record<string, string>) => unknown> = {
${lines.map(({ line, c }) => `  // ${c.args[0]}\n  ${JSON.stringify(line)}: (output, json, received) => {\n${c.args[1].split("\n").map(l => `    ${l}`.trimEnd()).join("\n")}\n  },`).join("\n")}
};
`;
}
