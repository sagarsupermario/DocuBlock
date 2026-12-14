// ─── canvas/setup.js ─── Block kinds, shared canvas state and small DOM helpers. Loaded first: every
// other canvas file reads these.

// ─── Constants ────────────────────────────────────────────────────────────────
const PROMPT_W   = 700;
const PROMPT_H   = 420;
const GAP_X      = 96;
const GAP_Y      = 96;
const PAD        = 48;
const BACK_PAD   = 200; // extra canvas padding on each side for back-edge arcs
const MAX_TITLE  = 40;
const ZOOM_STEPS = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.2];
const INPUT_W    = 360;
const STEP_W     = 520;
// Mirrors tools.js (a module); kept here so this classic script stays standalone.
const TOOL_IDS   = ["calculator", "current_time", "read_file", "web_fetch"];
const TOOL_LABELS = { calculator: "Calculator", current_time: "Current time", read_file: "Read file", web_fetch: "Web fetch" };
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const SAVE_KEY   = "docublock.project";

// Block kinds. Inputs are compact, only send (bottom dot), and feed prompts.
const KINDS = {
  prompt: { label: "Prompt",     title: "Untitled Prompt", width: PROMPT_W, isInput: false,
            hint: "A step the AI does, following your instructions" },
  step:   { label: "Code step",  title: "Code step",       width: STEP_W,   isInput: false, color: "#8B8B8B",
            hint: "A step done by ordinary code. Test runs use your sample result" },
  text:  { label: "Text input", title: "Text input",      width: INPUT_W,  isInput: true, color: "#FFB300",
            hint: "Text you type, passed to the next block" },
  file:   { label: "File input", title: "File input",      width: INPUT_W,  isInput: true, color: "#00E4D9",
            hint: "A text file, image or PDF" },
  url:    { label: "URL input",  title: "URL input",       width: INPUT_W,  isInput: true, color: "#7758FF",
            hint: "A web page the AI reads" },
};
const TEXT_FILE_RE = /\.(txt|md|markdown|csv|tsv|json|jsonl|xml|html?|css|js|mjs|ts|tsx|jsx|py|rb|go|rs|java|c|cpp|h|sh|ya?ml|toml|ini|log|sql)$/i;
const FILE_ACCEPT  = ".txt,.md,.markdown,.csv,.tsv,.json,.jsonl,.xml,.html,.htm,.css,.js,.mjs,.ts,.tsx,.jsx,.py,.rb,.go,.rs,.java,.c,.cpp,.h,.sh,.yaml,.yml,.toml,.ini,.log,.sql,image/png,image/jpeg,image/gif,image/webp,application/pdf";

// ─── State ────────────────────────────────────────────────────────────────────
const prompts     = [];   // a new project starts empty: just the + to add a first block
const connections = [];
let drag            = null;
let zoomLevel       = 1;
let measuredRowH    = {};
let newPromptId     = null;
let newBtnKey       = null;   // "right-{row}" | "row-{row}"
let isInitialRender = true;
let lastFocusedText = null;
let pendingRestore  = {};     // id → { title, html } from autosave, consumed by the next render

// ─── Utilities ────────────────────────────────────────────────────────────────
function uid()      { return Math.random().toString(36).slice(2, 9); }
function el(id)     { return document.getElementById(id); }
function svgEl(tag) { return document.createElementNS("http://www.w3.org/2000/svg", tag); }
function getMain()  { return el("main"); }
function getCanvas(){ return el("canvas"); }
function getSvg()   { return el("connections-svg"); }

function escHtml(s) {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function cursorToEnd(node) {
  const range = document.createRange();
  range.selectNodeContents(node);
  range.collapse(false);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
}

function clientToCanvas(cx, cy) {
  const rect = getCanvas().getBoundingClientRect();
  return { x: (cx - rect.left) / zoomLevel, y: (cy - rect.top) / zoomLevel };
}


function inRow(row) {
  return prompts.filter(p => p.row === row).sort((a, b) => a.slot - b.slot);
}

// Agent settings live on prompt blocks: tools it may call, how it hands off
// to several next blocks, and how many passes a review loop may take.
function withDefaults(p) {
  if (p.kind === "prompt") {
    p.tools       = Array.isArray(p.tools) ? p.tools.filter(t => TOOL_IDS.includes(t)) : [];
    p.requireTool = !!p.requireTool;
    p.branch      = p.branch === "choose" ? "choose" : "all";
    p.maxPasses   = Math.min(10, Math.max(2, parseInt(p.maxPasses, 10) || 3));
  }
  // A code step stands in for code nobody has written yet: test runs use its
  // sample result, or pass the input straight on when there isn't one.
  if (p.kind === "step") p.sample = typeof p.sample === "string" ? p.sample : "";
  // In a skills library, when the AI should choose this block (graph.js).
  return p;
}

function kindOf(p)    { return KINDS[p?.kind] ?? KINDS.prompt; }
function widthOf(p)   { return kindOf(p).width; }
function isInput(p)   { return kindOf(p).isInput; }
function promptById(id) { return prompts.find(p => p.id === id); }

// Left x of each block in a row (index = slot), centred on 0. Widths vary by kind.
function slotsForRow(row) {
  const ps    = inRow(row);
  const total = ps.reduce((s, p) => s + widthOf(p), 0) + Math.max(0, ps.length - 1) * GAP_X;
  let x = -total / 2;
  return ps.map(p => { const at = x; x += widthOf(p) + GAP_X; return at; });
}
