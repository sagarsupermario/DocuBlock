// ─── canvas/render.js ─── Drawing the canvas from the block list, and fitting it to the window:
// spacer size, centring and keeping rows apart as blocks grow.

// ─── Render ───────────────────────────────────────────────────────────────────
function render() {
  const main = getMain();
  const scrollLeft = main.scrollLeft;
  const scrollTop  = main.scrollTop;
  // Keep the view where it was unless this render is meant to recentre it.
  const keepScroll = !recentreNext;

  closeAddMenu();

  // Snapshot editable content before wiping DOM; fall back to restored autosave
  const state = { ...pendingRestore };
  pendingRestore = {};
  main.querySelectorAll(".prompt-wrapper[data-id]").forEach(w => {
    state[w.dataset.id] = {
      title: w.querySelector(".prompt-title-text")?.innerText,
      html:  w.querySelector(".prompt-text")?.innerHTML || "",
    };
  });

  main.innerHTML = "";

  const spacer = document.createElement("div");
  spacer.id = "canvas-spacer";
  spacer.style.cssText = "position:relative;";
  main.appendChild(spacer);

  const canvas = document.createElement("div");
  canvas.id = "canvas";
  canvas.style.cssText = "position:absolute;top:0;left:0;transform-origin:top left;";
  spacer.appendChild(canvas);

  const svg = svgEl("svg");
  svg.id = "connections-svg";
  svg.style.cssText = "position:absolute;top:0;left:0;width:100%;height:100%;pointer-events:none;overflow:visible;z-index:0;";
  canvas.appendChild(svg);

  // Empty project: just a + in the middle to add the first block.
  if (!prompts.length) {
    renderEmptyCanvas(canvas);
    applyZoom();
    main.scrollLeft = scrollLeft;
    main.scrollTop  = scrollTop;
    if (recentreNext) { recentreNext = false; centreView(); }
    window.dispatchEvent(new Event("docublock-rendered"));
    scheduleSave();
    return;
  }

  const { maxRow, rowTop, slotsForRow, shift, canvasW, canvasH } = computeLayout();
  canvas.style.width  = canvasW + "px";
  canvas.style.height = canvasH + "px";

  prompts.forEach(p => {
    const left  = slotsForRow(p.row)[p.slot] + shift;
    const saved = state[p.id] || {};
    const w = buildWrapper(p, saved.title || kindOf(p).title, saved.html || "", left, rowTop[p.row]);
    canvas.appendChild(w);
    if (p.id === newPromptId) {
      w.classList.add("is-new");
      newPromptId = null;
    }
    initPrompt(w);
    initInputBlock(w, p);
    initDragConnect(w, p.id);
    // Hovering a block brings its arrows forward.
    w.addEventListener("mouseenter", () => { if (!drag) { connFocus = { id: p.id }; applyConnFocus(); } });
    w.addEventListener("mouseleave", () => { if (connFocus?.id === p.id) { connFocus = null; applyConnFocus(); } });
  });

  buildRowAddButtons(canvas, maxRow, rowTop, slotsForRow, shift);

  const ro = new ResizeObserver(() => repositionRows());
  canvas.querySelectorAll(".prompt-wrapper[data-id]").forEach(w => ro.observe(w));

  applyZoom();
  main.scrollLeft = scrollLeft;
  main.scrollTop  = scrollTop;
  if (recentreNext) { recentreNext = false; centreView(); }
  // The canvas was rebuilt: let the trace view put its pills back.
  window.dispatchEvent(new Event("docublock-rendered"));
  renderConnections();
  scheduleSave();

  requestAnimationFrame(() => {
    // Measure row heights
    for (let r = 0; r <= maxRow; r++) {
      const sel = inRow(r).map(p => `.prompt-wrapper[data-id="${p.id}"]`).join(",");
      let maxH = 0;
      if (sel) canvas.querySelectorAll(sel).forEach(e => { maxH = Math.max(maxH, e.offsetHeight); });
      if (maxH > 0) measuredRowH[r] = maxH;
    }
    let bottom = 0;
    canvas.querySelectorAll(".prompt-wrapper[data-id]").forEach(e => {
      bottom = Math.max(bottom, e.offsetTop + e.offsetHeight);
    });
    if (bottom + PAD * 3 > canvasH) canvas.style.height = (bottom + PAD * 3) + "px";
    updateSpacerSize();
    // Until rows are measured the canvas is drawn at default heights, which can
    // be shorter than the real one, and the browser clips the scroll to fit it.
    // Now that the spacer has its true size, put the view back so adding a
    // block never moves what's on screen.
    if (keepScroll) { main.scrollLeft = scrollLeft; main.scrollTop = scrollTop; }
    repositionRowAddButtons();
    renderConnections();

    // Stagger entry animation on first load only
    if (isInitialRender) {
      isInitialRender = false;
      const wrappers = [...canvas.querySelectorAll(".prompt-wrapper[data-id]")];
      wrappers.forEach(w => { w.style.opacity = "0"; });
      wrappers.forEach((w, i) => {
        setTimeout(() => {
          w.style.opacity = "";
          w.classList.add("is-new");
          w.addEventListener("animationend", () => w.classList.remove("is-new"), { once: true });
        }, i * 120);
      });
    }
  });
}

// Room to pan: the pipeline sits inside a margin of half a screen on every
// side. Zoomed out it can be moved anywhere, but its edge can never pass the
// middle of the screen, so it can't get lost off-screen.
function panMargin(main) {
  return { x: Math.round(main.clientWidth / 2), y: Math.round(main.clientHeight / 2) };
}

function sidebarWidth() {
  return (el("sidebar")?.classList.contains("is-open") ? 320 : 48) + 24;
}

let lastSidebarW = null;

function updateSpacerSize(animate = false) {
  const canvas = getCanvas();
  const spacer = el("canvas-spacer");
  const main   = getMain();
  if (!canvas || !spacer) return;

  const scaledW = (parseFloat(canvas.style.width)  || canvas.offsetWidth)  * zoomLevel;
  const scaledH = (parseFloat(canvas.style.height) || canvas.offsetHeight) * zoomLevel;
  const m       = panMargin(main);
  const left    = m.x + zoomPad.left;
  const top     = m.y + zoomPad.top;
  const prevLeft = parseFloat(canvas.style.left) || 0;
  const prevTop  = parseFloat(canvas.style.top)  || 0;

  canvas.style.transition = "";
  canvas.style.left       = left + "px";
  canvas.style.top        = top + "px";
  spacer.style.width      = (left + scaledW + m.x) + "px";
  spacer.style.height     = (top + scaledH + m.y) + "px";

  // If the margin moved (window resized), scroll with it so nothing jumps.
  if (prevLeft && left !== prevLeft) main.scrollLeft += left - prevLeft;
  if (prevTop  && top  !== prevTop)  main.scrollTop  += top  - prevTop;

  // Opening/closing the sidebar shifts the visible area; follow it by half.
  const sidebarW = sidebarWidth();
  if (lastSidebarW !== null && sidebarW !== lastSidebarW) {
    main.scrollBy({ left: -(sidebarW - lastSidebarW) / 2, behavior: animate ? "smooth" : "auto" });
  }
  lastSidebarW = sidebarW;
}

// Put the pipeline in view: centred in the area right of the sidebar (or
// aligned to its left edge when wider than the screen), top row at the top.
function centreView() {
  const main = getMain(), canvas = getCanvas();
  if (!canvas) return;
  const sidebarW = sidebarWidth();
  const scaledW  = (parseFloat(canvas.style.width) || canvas.offsetWidth) * zoomLevel;
  const left     = parseFloat(canvas.style.left) || 0;
  const visibleW = main.clientWidth - sidebarW;
  main.scrollLeft = scaledW <= visibleW
    ? left + scaledW / 2 - (sidebarW + visibleW / 2)
    : left - sidebarW;
  main.scrollTop = parseFloat(canvas.style.top) || 0;
}

let recentreNext = true;   // set on first load and after an import

let zoomPad = { left: 0, top: 0 };

function expandSpacerForLabels() {
  const svg    = getSvg();
  const canvas = getCanvas();
  const spacer = el("canvas-spacer");
  const main   = getMain();
  if (!svg || !canvas || !spacer) return;

  const LABEL_HALF_W = 100 / zoomLevel;
  const LABEL_HALF_H = 20  / zoomLevel;

  let maxRight  = parseFloat(canvas.style.width)  || 0;
  let maxBottom = parseFloat(canvas.style.height) || 0;

  canvas.querySelectorAll(".conn-label-node").forEach(node => {
    const x = parseFloat(node.style.left) || 0;
    const y = parseFloat(node.style.top)  || 0;
    maxRight  = Math.max(maxRight,  x + LABEL_HALF_W + PAD);
    maxBottom = Math.max(maxBottom, y + LABEL_HALF_H + PAD);
  });

  if (maxRight  > parseFloat(canvas.style.width))  canvas.style.width  = maxRight  + "px";
  if (maxBottom > parseFloat(canvas.style.height)) canvas.style.height = maxBottom + "px";

  updateSpacerSize();
}

// Centre each pill under its block, a short arrow below the bottom dot.
function positionPills() {
  getCanvas()?.querySelectorAll(".out-pill[data-from]").forEach(pill => {
    const w = getCanvas().querySelector(`.prompt-wrapper[data-id="${pill.dataset.from}"]`);
    if (!w) { pill.remove(); return; }
    pill.style.left = (w.offsetLeft + w.offsetWidth / 2) + "px";
    pill.style.top  = (w.offsetTop + w.offsetHeight + PILL_TOP) + "px";
  });
}

// Pills grow while text streams in; batch the relayout to one per frame.
let relayoutQueued = false;
function relayout() {
  if (relayoutQueued) return;
  relayoutQueued = true;
  requestAnimationFrame(() => { relayoutQueued = false; repositionRows(); });
}

function repositionRows() {
  const canvas = getCanvas();
  if (!canvas || !prompts.length) return;
  const maxRow = Math.max(...prompts.map(p => p.row));

  for (let r = 0; r <= maxRow; r++) {
    let maxH = 0;
    inRow(r).forEach(p => {
      const w = canvas.querySelector(`.prompt-wrapper[data-id="${p.id}"]`);
      if (w) maxH = Math.max(maxH, w.offsetHeight);
    });
    if (maxH > 0) measuredRowH[r] = maxH;
  }

  const rowTop = computeRowTops(maxRow);

  prompts.forEach(p => {
    const w = canvas.querySelector(`.prompt-wrapper[data-id="${p.id}"]`);
    if (w) w.style.top = rowTop[p.row] + "px";
  });
  positionPills();

  let bottom = 0;
  canvas.querySelectorAll(".prompt-wrapper[data-id], .out-pill").forEach(w => {
    bottom = Math.max(bottom, w.offsetTop + w.offsetHeight);
  });
  canvas.style.height = (bottom + PAD * 3) + "px";
  updateSpacerSize();
  repositionRowAddButtons();
  renderConnections();
}
