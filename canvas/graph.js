// ─── canvas/graph.js ─── The canvas as data: DocuGraph, the interface the engine, checks and exports
// use to read blocks and arrows, show progress and set input values.

// ─── Graph for the run engine ─────────────────────────────────────────────────
// Phrase chips become XML tags named by their category (e.g. a Rule chip →
// <rules>…</rules>), which is how the model receives the structure the user built.
// Description chips are the exception: like a skill's description, they're read
// by whatever picks the next skill or route, never sent to the block itself.
const DESCRIPTION_TAG = "description";

function chipTagByColor() {
  const map = {};
  Object.values(BLOCK_DATA ?? {}).forEach(cat => {
    map[cat.color.toUpperCase()] = cat.xml_tag.replace(/[<>/]/g, "");
  });
  return map;
}

// descriptions: an array to collect Description chips into, leaving them out of
// the text. Without it they stay in, as for input blocks.
function compileBlockText(textEl, descriptions = null) {
  if (!textEl) return "";
  const tags = chipTagByColor();
  function walk(node) {
    let out = "";
    node.childNodes.forEach(child => {
      if (child.nodeType === Node.TEXT_NODE) { out += child.textContent; return; }
      if (child.nodeType !== Node.ELEMENT_NODE) return;
      if (child.classList.contains("block-phrase")) {
        const color = child.style.getPropertyValue("--phrase-color").trim().toUpperCase();
        const text  = child.textContent.replace(/​/g, "").trim();
        const tag   = tags[color];
        if (tag === DESCRIPTION_TAG && descriptions) descriptions.push(text);
        else out += tag ? `<${tag}>${text}</${tag}>` : text;
      } else if (child.tagName === "BR") {
        out += "\n";
      } else if (child.tagName === "DIV" || child.tagName === "P") {
        out += "\n" + walk(child);
      } else {
        out += walk(child);
      }
    });
    return out;
  }
  return walk(textEl).replace(/​/g, "").replace(/\n{3,}/g, "\n\n").trim();
}

// ─── Reading the canvas ───────────────────────────────────────────────────────
// One reading of every block, shared by runs (graphSnapshot), export
// (snapshotPrompts) and autosave (saveProject), so they never disagree.
function readCanvas() {
  const canvas = getCanvas();
  return prompts.map(p => {
    const w = canvas?.querySelector(`.prompt-wrapper[data-id="${p.id}"]`);
    const title = (w?.querySelector(".prompt-title-text")?.innerText ?? "").replace(/\u200B/g, "").trim() || kindOf(p).title;
    return { p, title, textEl: w?.querySelector(".prompt-text") ?? null };
  });
}

const fileInfo = (f) => f ? { name: f.name, kind: f.kind, size: f.size, mime: f.mime } : null;

// A block's Description chips, joined: what it does and when to use it.
function blockDescription(id) {
  const textEl = getCanvas()?.querySelector(`.prompt-wrapper[data-id="${id}"] .prompt-text`);
  const descriptions = [];
  compileBlockText(textEl, descriptions);
  return descriptions.join(" ");
}

// ─── Skills libraries ─────────────────────────────────────────────────────────
// Blocks with no arrows between them can be a library of skills: for each
// request, one call picks the skills it needs, in order, by each block's
// Description, the way Claude picks skills. The one definition, used by the
// engine and exports.
const isRunnable = (p) => p?.kind === "prompt" || p?.kind === "step";

// Could be a library: runnable blocks, none connected to another. One skill
// with a Description counts too: it ships as a single Agent Skill.
function couldBeLibrary() {
  const runnable = prompts.filter(isRunnable);
  return runnable.length >= 1 && !connections.some(c => isRunnable(promptById(c.fromId)) && isRunnable(promptById(c.toId)));
}

// Is one: and at least one block has a Description.
function isLibrary() {
  return couldBeLibrary() && prompts.some(p => isRunnable(p) && blockDescription(p.id));
}

function graphSnapshot() {
  const blocks = readCanvas().map(({ p, title, textEl }) => {
    const b = { id: p.id, kind: p.kind, title, row: p.row, slot: p.slot };
    const descriptions = [];
    if (p.kind === "prompt") Object.assign(b, {
      system: compileBlockText(textEl, descriptions),
      tools: [...p.tools], requireTool: p.requireTool, branch: p.branch, maxPasses: p.maxPasses,
    });
    if (p.kind === "step") Object.assign(b, { contract: compileBlockText(textEl, descriptions), sample: p.sample });
    if (isRunnable(p)) b.description = descriptions.join(" ");
    if (isInput(p)) b.reference = !!p.reference;
    if (p.kind === "text") b.text = compileBlockText(textEl);
    if (p.kind === "url")  b.url  = p.url ?? "";
    if (p.kind === "file") b.file = p.file ?? null;
    return b;
  });
  const edges = connections
    .filter(c => isForwardEdge(c) || isBackEdge(c))
    .map(c => ({ from: c.fromId, to: c.toId, back: isBackEdge(c), when: isRoutingEdge(c) ? blockDescription(c.toId) : "",
                 shape: isBackEdge(c) ? "" : shapeOf(c), each: !isBackEdge(c) && !!c.each }));
  return { blocks, edges, library: isLibrary() };
}

// Header stage line: "Thinking…", "Calling Calculator", "Done", "Error"…
function setBlockStage(id, text, state = "") {
  const w = getCanvas()?.querySelector(`.prompt-wrapper[data-id="${id}"]`);
  if (!w) return;
  const stage = w.querySelector(".block-stage");
  const count = w.querySelector(".character-count");
  stage.textContent = text ?? "";
  stage.hidden = !text;
  stage.dataset.state = state;
  if (count) count.hidden = !!text;
  w.dataset.runState = state;
}

function pulseToolChip(id, tool) {
  const chip = getCanvas()?.querySelector(`.prompt-wrapper[data-id="${id}"] .tool-chip[data-tool="${tool}"]`);
  if (!chip) return;
  chip.classList.remove("is-called");
  void chip.offsetWidth; // restart the animation
  chip.classList.add("is-called");
}

function markToolsUnsupported(id, on) {
  getCanvas()?.querySelector(`.prompt-wrapper[data-id="${id}"] .tool-chips`)?.classList.toggle("is-unsupported", on);
}

// ─── Input values, for test cases (cases.js) ──────────────────────────────────
// Text inputs travel in the export encoding, so chips inside them survive.
function inputValues() {
  const values = {};
  prompts.filter(p => p.kind === "text" || p.kind === "url").forEach(p => {
    const textEl = getCanvas()?.querySelector(`.prompt-wrapper[data-id="${p.id}"] .prompt-text`);
    values[p.id] = p.kind === "url" ? (p.url ?? "") : (textEl ? extractPlainText(textEl) : "");
  });
  return values;
}

function setInputValues(values) {
  Object.entries(values ?? {}).forEach(([id, value]) => {
    const p = promptById(id);
    const w = getCanvas()?.querySelector(`.prompt-wrapper[data-id="${id}"]`);
    if (!p || !w) return;
    if (p.kind === "url") {
      p.url = value;
      w.querySelector(".url-field").value = value;
      markEdited(id);
    } else if (p.kind === "text") {
      fillEncodedText(w.querySelector(".prompt-text"), value);   // fires input → markEdited
    }
  });
}

window.DocuGraph = {
  snapshot: graphSnapshot, setStage: setBlockStage, pulseTool: pulseToolChip, markToolsUnsupported,
  relayout, canvas: () => getCanvas(), inputValues, setInputValues,
  isSink: (id) => !connections.some(c => c.fromId === id && isForwardEdge(c)),
};
