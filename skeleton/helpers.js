// ─── skeleton/helpers.js ─── Names and text helpers for the generated TypeScript: identifiers from
// block titles, template-literal escaping, and turning a sample of DocuBlock's
// own text (rules.js) into a TypeScript template.

// ─── Names ───────────────────────────────────────────────────────────────────
export function ident(s) {
  const words = String(s).replace(/[^A-Za-z0-9]+/g, " ").trim().split(/\s+/).filter(Boolean);
  const id = words.map((w, i) => i ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w.toLowerCase()).join("");
  return /^[a-z_]/i.test(id) ? id : `step${id}`;
}

// Each block gets a unique identifier from its title.
export function uniqueIdents(blocks) {
  const seen = {}, out = {};
  for (const b of blocks) {
    const base = ident(b.title || b.kind);
    seen[base] = (seen[base] ?? 0) + 1;
    out[b.id] = seen[base] > 1 ? `${base}${seen[base]}` : base;
  }
  return out;
}

export const pascal = (s) => s[0].toUpperCase() + s.slice(1);

// A string as a TypeScript template literal body.
export const tmpl = (s) => String(s).replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${");

// Turns a sample of RUNTIME's output into a template literal: markers in the
// sample become ${expressions}.
export function fromSample(sample, subs) {
  let body = tmpl(sample);
  for (const [marker, expr] of Object.entries(subs)) body = body.split(marker).join("${" + expr + "}");
  return "`" + body + "`";
}

export const comment = (s) => String(s).split("\n").map(l => `// ${l}`.trimEnd()).join("\n");
export const json = (v) => JSON.stringify(v, null, 2);
