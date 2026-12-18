// ─── canvas/layout.js ─── Where rows and blocks sit, the + buttons beside and under rows, and the
// + menu (block kinds).

// ─── Layout ───────────────────────────────────────────────────────────────────
// Output pills sit in the gap under their block, so a row with pills pushes the
// next row down by the tallest pill (plus the short arrow above it).
const PILL_TOP = 24;

function pillFor(id) {
  return getCanvas()?.querySelector(`.out-pill[data-from="${id}"]`) ?? null;
}

function pillGapForRow(r) {
  let h = 0;
  inRow(r).forEach(p => { const pill = pillFor(p.id); if (pill) h = Math.max(h, pill.offsetHeight); });
  return h ? h + PILL_TOP : 0;
}

function computeRowTops(maxRow) {
  const rowTop = [PAD];
  for (let r = 1; r <= maxRow; r++)
    rowTop[r] = rowTop[r - 1] + (measuredRowH[r - 1] ?? PROMPT_H) + pillGapForRow(r - 1) + GAP_Y;
  return rowTop;
}

function computeLayout() {
  const maxRow = Math.max(...prompts.map(p => p.row));

  const rowTop = computeRowTops(maxRow);

  let minX = Infinity, maxX = -Infinity, maxBottom = 0;
  for (let r = 0; r <= maxRow; r++) {
    const h  = measuredRowH[r] ?? PROMPT_H;
    const ps = inRow(r);
    slotsForRow(r).forEach((x, i) => {
      minX      = Math.min(minX, x);
      maxX      = Math.max(maxX, x + widthOf(ps[i]));
      maxBottom = Math.max(maxBottom, rowTop[r] + h);
    });
  }

  // BACK_PAD reserves space on both sides for back-edge arcs so they never clip
  const shift   = PAD + BACK_PAD - minX;
  const canvasW = maxX + shift + PAD + BACK_PAD;
  const canvasH = maxBottom + PAD * 3;
  return { maxRow, rowTop, slotsForRow, shift, canvasW, canvasH };
}

function addBelow(sourceRow, kind = "prompt") {
  const nextRow = sourceRow + 1;
  if (!prompts.length) recentreNext = true;   // first block: bring it into view
  const p = withDefaults({ id: uid(), row: nextRow, slot: inRow(nextRow).length, kind });
  newPromptId = p.id;
  newBtnKey   = `row-${nextRow}`;
  prompts.push(p);
  render();
}

function addSibling(row, kind = "prompt") {
  const p = withDefaults({ id: uid(), row, slot: inRow(row).length, kind });
  newPromptId = p.id;
  newBtnKey   = null;
  prompts.push(p);
  // Rows keep their measured heights, as they do when adding a row below:
  // forgetting them drew every row at the default height for a frame, which
  // shrank the canvas and moved the view. The new row height is measured
  // after render.
  render();
}

function deletePrompt(id) {
  const idx = prompts.findIndex(p => p.id === id);
  if (idx === -1) return;
  const fed = connections.filter(c => c.fromId === id).map(c => c.toId);
  prompts.splice(idx, 1);
  if (!prompts.length) recentreNext = true;

  for (let i = connections.length - 1; i >= 0; i--) {
    if (connections[i].fromId === id || connections[i].toId === id)
      connections.splice(i, 1);
  }

  const uniqueRows = [...new Set(prompts.map(p => p.row))].sort((a, b) => a - b);
  uniqueRows.forEach((oldRow, newRow) => {
    prompts
      .filter(p => p.row === oldRow)
      .sort((a, b) => a.slot - b.slot)
      .forEach((p, slot) => { p.row = newRow; p.slot = slot; });
  });

  measuredRowH = {};
  render();
  fed.forEach(markEdited);
}

// ─── Row-level add buttons ────────────────────────────────────────────────────
const BTN_SVG = `<svg width="16" height="16" viewBox="0 0 20 20" fill="none">
  <line x1="10" y1="2" x2="10" y2="18" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
  <line x1="2" y1="10" x2="18" y2="10" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
</svg>`;

function rowBtnPositions(r, rowTop, slotsForRow, shift) {
  const slots    = slotsForRow(r);
  const ps       = inRow(r);
  const rowH     = measuredRowH[r] ?? PROMPT_H;
  const rowRight = slots[slots.length - 1] + shift + widthOf(ps[ps.length - 1]);
  const rowMidY  = rowTop[r] + rowH / 2;
  const rowBotY  = rowTop[r] + rowH + pillGapForRow(r) + GAP_Y / 2;
  const rowMidX  = (slots[0] + shift + rowRight) / 2;
  const rightX   = rowRight + GAP_X / 2;
  return { rowMidY, rowBotY, rowMidX, rightX };
}

function makeAddBtn(className, row, label, x, y, isNew, onClick) {
  const btn = document.createElement("button");
  btn.className     = `add-prompt-btn ${className}${isNew ? " is-new" : ""}`;
  btn.dataset.row   = row;
  btn.setAttribute("aria-label", label);
  btn.style.cssText = `position:absolute;left:${x}px;top:${y}px;transform:translate(-50%,-50%);z-index:2;`;
  btn.innerHTML     = BTN_SVG;
  btn.addEventListener("click", onClick);
  if (isNew) btn.addEventListener("animationend", () => btn.classList.remove("is-new"), { once: true });
  return btn;
}

function buildRowAddButtons(canvas, maxRow, rowTop, slotsForRow, shift) {
  for (let r = 0; r <= maxRow; r++) {
    if (!inRow(r).length) continue;
    const { rowMidY, rowBotY, rowMidX, rightX } = rowBtnPositions(r, rowTop, slotsForRow, shift);
    const isNewRow = newBtnKey === `row-${r}`;

    canvas.appendChild(makeAddBtn("add-right-btn", r, "Add block to row", rightX, rowMidY, isNewRow,
      (e) => openAddMenu(e.currentTarget, kind => addSibling(r, kind))));

    if (r === maxRow)
      canvas.appendChild(makeAddBtn("add-bottom-btn", r, "Add row below", rowMidX, rowBotY, isNewRow,
        (e) => openAddMenu(e.currentTarget, kind => addBelow(r, kind))));
  }
  newBtnKey = null;
}

const EMPTY_W = 360, EMPTY_H = 220;

function renderEmptyCanvas(canvas) {
  canvas.style.width  = EMPTY_W + "px";
  canvas.style.height = EMPTY_H + "px";
  const wrap = document.createElement("div");
  wrap.className = "empty-start";
  const btn = makeAddBtn("add-first-btn", -1, "Add your first block", 0, 0, false,
    (e) => openAddMenu(e.currentTarget, kind => addBelow(-1, kind)));
  btn.style.position = "static";
  btn.style.transform = "none";
  const hint = document.createElement("h6");
  hint.textContent = "Add a block to begin";
  wrap.append(btn, hint);
  canvas.appendChild(wrap);
}

// ─── Add menu (block kinds; also the Export menu) ─────────────────────────────
// Menus themselves are menu.js (DocuMenu), shared with Tools, Checks and Cases.
const KIND_OPTIONS = () => Object.entries(KINDS).map(([key, k]) => ({ key, label: k.label, hint: k.hint, swatch: k.color ?? "prompt" }));

function openAddMenu(btn, onPick, options = KIND_OPTIONS()) {
  DocuMenu.open(btn, { align: "center", build: (el) => options.forEach(o =>
    DocuMenu.item(el, { key: o.key, label: o.label, hint: o.hint, swatch: o.swatch,
                        onClick: () => { DocuMenu.close(); onPick(o.key); } })) });
}

// The canvas redraws, scrolls or zooms: menus opened from blocks on it close.
const closeAddMenu = () => DocuMenu.close(getMain());

function repositionRowAddButtons() {
  const canvas = getCanvas();
  if (!canvas || !prompts.length) return;
  const maxRow = Math.max(...prompts.map(p => p.row));

  const rowTop = computeRowTops(maxRow);

  let minX = Infinity;
  for (let r = 0; r <= maxRow; r++) {
    const slots = slotsForRow(r);
    if (slots.length) minX = Math.min(minX, slots[0]);
  }
  const shift = PAD + BACK_PAD - minX;

  canvas.querySelectorAll(".add-right-btn, .add-bottom-btn").forEach(btn => {
    const r = parseInt(btn.dataset.row, 10);
    if (!inRow(r).length) return;
    const { rowMidY, rowBotY, rowMidX, rightX } = rowBtnPositions(r, rowTop, slotsForRow, shift);
    if (btn.classList.contains("add-right-btn")) {
      btn.style.left = rightX + "px";
      btn.style.top  = rowMidY + "px";
    } else {
      btn.style.left = rowMidX + "px";
      btn.style.top  = rowBotY + "px";
    }
  });
}
