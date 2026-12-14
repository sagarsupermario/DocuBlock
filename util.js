// ─── Small helpers shared by the engine, checks and the exports ──────────────

// "Habitat Organize" → "habitat-organize": a safe file or folder name.
export const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

// A Markdown code fence longer than any run of backticks inside the text, so
// prompts and code can never break out of it.
export function fence(text, lang = "text") {
  const longest = Math.max(2, ...(String(text).match(/`+/g) ?? []).map(r => r.length));
  const f = "`".repeat(longest + 1);
  return `${f}${lang}\n${text}\n${f}`;
}

// Model output often wraps JSON in a code fence; take it off.
export const unfence = (s) => String(s ?? "").trim().replace(/^```[\w-]*\n([\s\S]*?)\n?```$/, "$1").trim();

// The value, or undefined when the text isn't JSON.
export function parseJson(s) {
  if (!/^[\[{"]/.test(s)) return undefined;
  try { return JSON.parse(s); } catch { return undefined; }
}

export const readJson = (s) => parseJson(unfence(s));

export const projectTitle = () => document.getElementById("project-title")?.innerText.trim() || "Untitled Project";

// Saves a file and briefly shows a tick on the Export button.
export function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
  window.flashButtonSuccess?.(document.getElementById("export-btn"));
}
