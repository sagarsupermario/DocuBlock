// ─── canvas/contracts.js ─── One black label per arrow, saying how information
// moves along it, and the small panel for changing that.
//
//   first line (white)  how it passes on, when that isn't the default:
//                       "One at a time" (For each), "When: …" (a route,
//                       from the next block's Description), "Loop · max 3"
//   second line (grey)  what it carries, when that's set
//
// An arrow with nothing to say has no visible label. Clicking a label, or the
// arrow itself, opens the panel (menu.js), which is also where an arrow is
// deleted.

const MAX_SHAPE = 120;
const SHAPE_RE  = /matching this shape:\s*([\s\S]+?)\.\s+No text before or after it/;

// A prompt whose JSON output phrase is filled in gives its arrows that shape
// until an arrow is given its own.
function derivedShape(fromId) {
  if (promptById(fromId)?.kind !== "prompt") return "";
  const text = getCanvas()?.querySelector(`.prompt-wrapper[data-id="${fromId}"] .prompt-text`)?.innerText ?? "";
  const m = text.replace(/​/g, "").match(SHAPE_RE);
  return m && !window.DocuBlanks?.find(m[1]).length ? m[1].replace(/\s+/g, " ").trim() : "";
}

function shapeOf(c) { return c.shape || derivedShape(c.fromId); }

function blockTitle(id) {
  return getCanvas()?.querySelector(`.prompt-wrapper[data-id="${id}"] .prompt-title-text`)?.innerText.trim() || kindOf(promptById(id)).title;
}

// A JSON shape reads as its outline on the label, so a long output phrase
// shows as {reasoning, view, summary} or list of {f, g, r}. Anything else is
// shown as written.
function outline(shape) {
  const t = shape.trim();
  const list = t.startsWith("[");
  const body = list ? t.slice(1).trim() : t;
  if (!body.startsWith("{")) return shape;
  const keys = [];
  let depth = 0, inString = false, escaped = false, text = "", key = null;
  for (const ch of body) {
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') { inString = false; if (depth === 1) key = text; }
      else text += ch;
      continue;
    }
    if (ch === '"') { inString = true; text = ""; continue; }
    if (ch === "{" || ch === "[") depth++;
    else if (ch === "}" || ch === "]") { depth--; if (depth === 0) break; }
    else if (ch === ":" && depth === 1 && key !== null) { keys.push(key); key = null; }
    else if (ch === ",") key = null;
  }
  if (!keys.length) return shape;
  return list ? `list of {${keys.join(", ")}}` : `{${keys.join(", ")}}`;
}

// "Pass 2 of 3" during or after a run, otherwise "Loop · max 3".
function loopText(c) {
  const max = promptById(c.fromId)?.maxPasses ?? 3;
  const run = window.DocuEngine?.getRun?.();
  // A finished run's pass count only applies until the reviewer is edited.
  const used = run?.blocks?.[c.fromId]?.stale ? 0 : run?.passes?.[c.fromId];
  return used ? `Pass ${used} of ${max}` : `Loop · max ${max}`;
}

// A route's label shows the "Use when …" part of the next block's Description,
// as "When …"; a Description without one shows whole.
function routeWhen(description) {
  const m = description.match(/\bUse (?:this (?:skill|block) )?when\s+(.+)$/i);
  return m ? `When ${m[1]}` : description;
}

// ─── The label ───────────────────────────────────────────────────────────────
function buildArrowLabel(c, index, mid, role, runState) {
  const node = document.createElement('div');
  node.className = 'conn-label-node arrow-label';
  node.dataset.connIndex = index;
  node.innerHTML = `<h6 class="arrow-mode"></h6><h6 class="arrow-carries"></h6>`;
  const mode = node.querySelector('.arrow-mode'), carries = node.querySelector('.arrow-carries');
  if (runState === 'inactive') node.classList.add('is-inactive');

  const show = () => {
    const derived = role === "loop" ? "" : derivedShape(c.fromId);
    const what = role === "loop" ? "" : c.shape || derived;
    const route = role === "route", when = route ? blockDescription(c.toId) : "";
    const placeholder = route && !when;
    mode.textContent = role === "loop" ? loopText(c)
      : route ? (when ? routeWhen(when) : "No description")
      : c.each ? "One at a time" : "All at once";
    carries.textContent = outline(what);
    carries.title = !what ? "" : !c.shape && derived ? `${what}\n\nTaken from the output phrase in “${blockTitle(c.fromId)}”` : what;
    // "All at once" is the default, so it only shows while the arrow is open.
    const plain = role !== "loop" && !route && !c.each;
    node.classList.toggle('is-plain', plain);
    node.classList.toggle('is-placeholder', placeholder);
    node.classList.toggle('is-empty', plain && !what);
  };
  node._show = show;
  show();
  node.style.left = mid.x + 'px';
  node.style.top  = mid.y + 'px';

  node.addEventListener('mouseenter', () => { hoverConn = c; applyConnFocus(); });
  node.addEventListener('mouseleave', () => { if (hoverConn === c) { hoverConn = null; applyConnFocus(); } });
  node.addEventListener('click', (ev) => { ev.stopPropagation(); openArrowPanel(c, node); });
  getCanvas().appendChild(node);
  return node;
}

let shapeRefresh = 0;
function scheduleShapeRefresh() {
  cancelAnimationFrame(shapeRefresh);
  shapeRefresh = requestAnimationFrame(() =>
    getCanvas()?.querySelectorAll('.arrow-label').forEach(n => n._show?.()));
}

// ─── The panel ───────────────────────────────────────────────────────────────
function openArrowPanel(c, anchor) {
  selectedConn = c;
  applyConnFocus();
  const loop = isBackEdge(c);
  const refresh = () => anchor._show?.();
  DocuMenu.open(anchor, {
    className: "arrow-menu", align: "center",
    onClose: () => { if (selectedConn === c) { selectedConn = null; applyConnFocus(); } },
    build: (menu, redraw) => {
      DocuMenu.heading(menu, `${blockTitle(c.fromId)} → ${blockTitle(c.toId)}`);
      if (loop) {
        DocuMenu.item(menu, { label: "Sends work back for another pass",
          hint: `Up to ${promptById(c.fromId)?.maxPasses ?? 3} passes in all. Set the limit on “${blockTitle(c.fromId)}”.`, disabled: true });
      } else {
        const intoPrompt = promptById(c.toId)?.kind === "prompt";
        const setEach = (on) => { if (!!c.each === on) return; c.each = on; refresh(); markEdited(c.toId); redraw(); };
        DocuMenu.item(menu, { label: "All at once", hint: "The next block gets everything together", checked: !c.each, onClick: () => setEach(false) });
        DocuMenu.item(menu, { label: "One at a time",
          hint: intoPrompt || c.each ? "The next block runs once for each item in a list" : "Only for arrows into a Prompt block",
          checked: !!c.each, disabled: !intoPrompt && !c.each, onClick: () => setEach(true) });
        if (isRoutingEdge(c)) DocuMenu.item(menu, {
          label: blockDescription(c.toId) ? `Taken when, from “${blockTitle(c.toId)}”` : "No description yet",
          hint: blockDescription(c.toId) || `Add a Description phrase to “${blockTitle(c.toId)}” to say when this route is taken.`,
          disabled: true });
        fieldRow(menu, {
          cls: "arrow-shape", label: "What it carries", value: c.shape || derivedShape(c.fromId), max: MAX_SHAPE,
          placeholder: "e.g. a list of files, each with a group",
          save: (v) => { c.shape = v === derivedShape(c.fromId) ? "" : v; refresh(); markEdited(c.toId); },
        });
      }
      DocuMenu.divider(menu);
      DocuMenu.item(menu, { label: "Delete arrow", onClick: () => { DocuMenu.close(); deleteConnection(c); } }).classList.add("is-danger");
    },
  });
}

// A labelled text field in the panel. Saves on Enter or when focus leaves.
function fieldRow(menu, { cls, label, value, max, placeholder, save }) {
  const li = document.createElement("li");
  li.className = `menu-field-row ${cls}`;
  li.setAttribute("role", "presentation");
  li.innerHTML = `<span class="add-menu-hint"></span><input class="menu-field" type="text">`;
  li.querySelector(".add-menu-hint").textContent = label;
  const input = li.querySelector("input");
  input.value = value;
  input.maxLength = max;
  input.placeholder = placeholder;
  const commit = () => {
    const v = input.value.replace(/\s+/g, " ").trim();
    if (v !== value) { value = v; save(v); }
  };
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); commit(); input.blur(); } });
  input.addEventListener("change", commit);
  menu.appendChild(li);
}
