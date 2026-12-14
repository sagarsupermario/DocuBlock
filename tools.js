// ─── Built-in tools ──────────────────────────────────────────────────────────
// Each tool runs in the browser. The model only ever sees name, description and
// input schema; it decides when to call. Inputs are model output, so every
// handler validates before acting and never evaluates code.

export const TOOL_INFO = {
  calculator:   { label: "Calculator",   hint: "Exact arithmetic" },
  current_time: { label: "Current time", hint: "Today's date and time" },
  read_file:    { label: "Read file",    hint: "Open a file from a File input" },
  web_fetch:    { label: "Web fetch",    hint: "Read a web page by URL" },
};

export const TOOL_IDS = Object.keys(TOOL_INFO);

// Anthropic's server-side fetch (Claude only): runs on Anthropic's servers, so
// it works on sites that block browser requests.
export const CLAUDE_WEB_FETCH = { type: "web_fetch_20260209", name: "web_fetch", max_uses: 5 };

// Definitions sent to the model. `files` lists the file names read_file can open.
export function toolDefinitions(ids, { files = [], provider = "claude" } = {}) {
  const defs = [];
  for (const id of ids) {
    if (id === "calculator") defs.push({
      name: "calculator",
      description: "Evaluate an arithmetic expression exactly. Supports + - * / % ^, parentheses, and sqrt, abs, round, floor, ceil, min, max, log (base 10), ln, sin, cos, tan, pi, e. Use it for any arithmetic instead of computing in your head.",
      input_schema: {
        type: "object",
        properties: { expression: { type: "string", description: "For example: (1250 * 0.18) / 12" } },
        required: ["expression"],
        additionalProperties: false,
      },
    });
    if (id === "current_time") defs.push({
      name: "current_time",
      description: "Get the current date, time and time zone of the person running this pipeline.",
      input_schema: { type: "object", properties: {}, additionalProperties: false },
    });
    if (id === "read_file") defs.push({
      name: "read_file",
      description: files.length
        ? `Read the full text of an uploaded file. Available files: ${files.map(f => `"${f}"`).join(", ")}.`
        : "Read the full text of an uploaded file. No files are currently attached.",
      input_schema: {
        type: "object",
        properties: { name: { type: "string", ...(files.length ? { enum: files } : {}), description: "Exact file name" } },
        required: ["name"],
        additionalProperties: false,
      },
    });
    if (id === "web_fetch" && provider !== "claude") defs.push({
      name: "web_fetch",
      description: "Fetch a web page and return its readable text. Only http(s) URLs. Many sites block browser requests; if so, you'll get an error and should say so.",
      input_schema: {
        type: "object",
        properties: { url: { type: "string", description: "Full URL, starting with https://" } },
        required: ["url"],
        additionalProperties: false,
      },
    });
  }
  return defs;
}

export function serverToolsFor(ids, provider) {
  return provider === "claude" && ids.includes("web_fetch") ? [CLAUDE_WEB_FETCH] : [];
}

// Runs one tool call. Returns { content, isError }. `ctx.files` maps name → file record.
export async function executeTool(name, input, ctx = {}) {
  try {
    if (!input || typeof input !== "object" || "__invalid_json" in input) {
      return err("The tool input wasn't valid JSON. Try the call again.");
    }
    switch (name) {
      case "calculator": {
        if (typeof input.expression !== "string" || !input.expression.trim()) return err("Give an expression as a string.");
        const value = evaluate(input.expression);
        return ok(`${input.expression} = ${formatNumber(value)}`);
      }
      case "current_time": {
        const now = new Date();
        const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        return ok(`${now.toLocaleString(undefined, { dateStyle: "full", timeStyle: "long" })} (${zone}). ISO: ${now.toISOString()}`);
      }
      case "read_file": {
        const file = ctx.files?.[input.name];
        if (!file) return err(`No file named "${input.name}". Available: ${Object.keys(ctx.files ?? {}).join(", ") || "none"}.`);
        if (!file.loaded) return err(`${file.name} needs to be re-attached in its File input block.`);
        if (file.kind !== "text") return err(`${file.name} is ${file.kind === "pdf" ? "a PDF" : "an image"}; it's already attached to the conversation when connected, and can't be read as text.`);
        return ok(file.text);
      }
      case "web_fetch": {
        if (typeof input.url !== "string") return err("Give a url as a string.");
        return ok(await fetchPageText(input.url));
      }
      default:
        return err(`Unknown tool: ${name}`);
    }
  } catch (e) {
    return err(e.message || String(e));
  }
}

const ok  = (content) => ({ content, isError: false });
const err = (content) => ({ content, isError: true });

// ─── Browser page fetch (local models, and URL inputs on local) ──────────────
const MAX_PAGE_CHARS = 40000;

export async function fetchPageText(url) {
  let parsed;
  try { parsed = new URL(url); } catch { throw new Error(`Not a valid URL: ${url}`); }
  if (!/^https?:$/.test(parsed.protocol)) throw new Error("Only http and https URLs can be fetched.");
  let res;
  try {
    res = await fetch(parsed.href, { redirect: "follow" });
  } catch {
    throw new Error(`${parsed.hostname} blocked the request from this browser (CORS), or it couldn't be reached. Claude can fetch it server-side; local models can't.`);
  }
  if (!res.ok) throw new Error(`${parsed.hostname} answered ${res.status}.`);
  const type = res.headers.get("content-type") ?? "";
  const raw = await res.text();
  const text = type.includes("html") ? htmlToText(raw) : raw;
  return text.length > MAX_PAGE_CHARS ? text.slice(0, MAX_PAGE_CHARS) + "\n\n[truncated]" : text;
}

function htmlToText(html) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("script, style, noscript, svg, iframe, nav, footer").forEach(n => n.remove());
  const title = doc.title ? `${doc.title}\n\n` : "";
  return title + (doc.body?.innerText ?? doc.body?.textContent ?? "").replace(/\n{3,}/g, "\n\n").trim();
}

// ─── Calculator: a small recursive-descent parser (no eval) ──────────────────
const FUNCS = {
  sqrt: Math.sqrt, abs: Math.abs, round: Math.round, floor: Math.floor, ceil: Math.ceil,
  log: Math.log10, ln: Math.log, sin: Math.sin, cos: Math.cos, tan: Math.tan,
  min: Math.min, max: Math.max,
};
const CONSTS = { pi: Math.PI, e: Math.E };

export function evaluate(src) {
  const tokens = src.replace(/×/g, "*").replace(/÷/g, "/").match(/\d+(?:\.\d+)?(?:e[+-]?\d+)?|\.\d+|[a-z_]+|\*\*|[-+*/%^(),]|\S/gi) ?? [];
  let i = 0;
  const peek = () => tokens[i];
  const take = (t) => { if (tokens[i] !== t) throw new Error(`Expected "${t}" in ${src}`); i++; };

  function expr() {
    let v = term();
    while (peek() === "+" || peek() === "-") v = tokens[i++] === "+" ? v + term() : v - term();
    return v;
  }
  function term() {
    let v = power();
    while (["*", "/", "%"].includes(peek())) {
      const op = tokens[i++], r = power();
      if ((op === "/" || op === "%") && r === 0) throw new Error("Division by zero.");
      v = op === "*" ? v * r : op === "/" ? v / r : v % r;
    }
    return v;
  }
  function power() {
    const base = unary();
    if (peek() === "^" || peek() === "**") { i++; return Math.pow(base, power()); }
    return base;
  }
  function unary() {
    if (peek() === "-") { i++; return -unary(); }
    if (peek() === "+") { i++; return unary(); }
    return atom();
  }
  function atom() {
    const t = tokens[i++];
    if (t === undefined) throw new Error("The expression ended early.");
    if (t === "(") { const v = expr(); take(")"); return v; }
    if (/^[\d.]/.test(t)) return parseFloat(t);
    const name = t.toLowerCase();
    if (name in CONSTS) return CONSTS[name];
    if (name in FUNCS) {
      take("(");
      const args = [expr()];
      while (peek() === ",") { i++; args.push(expr()); }
      take(")");
      return FUNCS[name](...args);
    }
    throw new Error(`Unknown symbol "${t}".`);
  }

  const v = expr();
  if (i < tokens.length) throw new Error(`Unexpected "${tokens[i]}" in ${src}`);
  if (!Number.isFinite(v)) throw new Error("The result isn't a finite number.");
  return v;
}

function formatNumber(v) {
  return Number.isInteger(v) ? String(v) : String(Math.round(v * 1e10) / 1e10);
}
