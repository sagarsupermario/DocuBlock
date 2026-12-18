// ─── canvas/connecting.js ─── Working with arrows: hover and select to trace them, delete, and drag
// from a dot to make a new one. An arrow's panel (contracts.js) edits it.

// ─── Tracing: hover or select to see one block's or one arrow's connections ───
function applyConnFocus() {
  const canvas = getCanvas(), svg = getSvg();
  if (!canvas || !svg) return;
  const edge = selectedConn ?? hoverConn;
  const matches = (c) => edge ? c === edge : !!connFocus && (c.fromId === connFocus.id || c.toId === connFocus.id);
  const active = !!edge || !!connFocus;
  canvas.classList.toggle('has-conn-focus', active);
  canvas.classList.toggle('is-edge-focus', !!edge);

  const linked = new Set(connFocus && !edge ? [connFocus.id] : []);
  svg.querySelectorAll('.conn-group[data-index]').forEach(g => {
    const c = connections[+g.dataset.index];
    const on = !!c && matches(c);
    g.classList.toggle('is-focus', on);
    if (on) { linked.add(c.fromId); linked.add(c.toId); }
  });
  // Labels on traced arrows stay bright; the selected arrow's label shows even when empty.
  canvas.querySelectorAll('.arrow-label[data-conn-index]').forEach(n => {
    const c = connections[+n.dataset.connIndex];
    n.classList.toggle('is-focus', !!c && matches(c));
    n.classList.toggle('is-open', !!c && c === selectedConn);
  });
  // Outline the two ends of a hovered/selected arrow.
  canvas.querySelectorAll('.prompt-wrapper[data-id]').forEach(w =>
    w.classList.toggle('is-linked', !!edge && linked.has(w.dataset.id)));
}

function deleteConnection(c) {
  const i = connections.indexOf(c);
  if (i === -1) return;
  connections.splice(i, 1);
  if (selectedConn === c) selectedConn = null;
  if (hoverConn === c) hoverConn = null;
  renderConnections();
  markEdited(c.toId);
}

document.addEventListener('keydown', (e) => {
  if (!selectedConn) return;
  const t = e.target;
  if (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.closest?.('.add-menu')) return;
  if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteConnection(selectedConn); }
  if (e.key === 'Escape') { DocuMenu.close(); selectedConn = null; applyConnFocus(); }
});

// Clicking empty canvas clears the selection.
document.addEventListener('click', (e) => {
  if (!selectedConn) return;
  if (e.target.closest('.conn-group, .arrow-label, .add-menu')) return;
  selectedConn = null;
  applyConnFocus();
});

function drawPreview(x1, y1, x2, y2) {
  const svg = getSvg();
  if (!svg) return;
  ensureMarkers(svg);
  let p = svg.querySelector("#preview-path");
  if (!p) {
    p = makePath({
      // Fixed on-screen width, so the line stays visible when zoomed out.
      id: "preview-path", fill: "none", stroke: "#8B8B8B",
      "stroke-width": "1.5", "stroke-dasharray": "6 4", "vector-effect": "non-scaling-stroke",
      "marker-end": "url(#arrowhead-preview)",
    });
    svg.appendChild(p);
  }
  const midY = y1 + (y2 - y1) / 2;
  const d = roundPath(`M ${x1} ${y1} L ${x1} ${midY} L ${x2} ${midY} L ${x2} ${y2}`, 6);
  p.setAttribute("d", d);
}

function initDragConnect(wrapper, id) {
  const SIDE_MAP = {'edge-dot--top':'top','edge-dot--bottom':'bottom'};
  wrapper.querySelectorAll('.edge-dot').forEach(dot => {
    const side = Object.keys(SIDE_MAP).find(cls => dot.classList.contains(cls));
    if (!side) return;
    dot.addEventListener('mousedown', (e) => {
      e.preventDefault(); e.stopPropagation();
      const pt = dotPt(blockRect(wrapper), SIDE_MAP[side]);
      drag = { fromId: id, x1: pt.x, y1: pt.y };
      document.body.style.cursor = 'crosshair';
    });
  });
}

document.addEventListener("dragover", (e) => {
  if (!window.__dragClone) return;
  window.__dragClone.style.left = (e.clientX + 12) + "px";
  window.__dragClone.style.top  = (e.clientY + 12) + "px";
  // Anywhere a block doesn't take the phrase, accept the drop as a "move"
  // anyway, so letting go ends the drag at once. The chip then springs back
  // to the library (library.js) instead of waiting out the browser's slow
  // cancel animation.
  if (!e.defaultPrevented) {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
  }
});

// A phrase let go anywhere but a block's text: nothing is inserted, not even
// as plain text into a field.
document.addEventListener("drop", (e) => {
  if (window.__dragClone && !e.defaultPrevented) e.preventDefault();
});

document.addEventListener("mousemove", (e) => {
  if (!drag) return;
  const pos = clientToCanvas(e.clientX, e.clientY);
  drawPreview(drag.x1, drag.y1, pos.x, pos.y);
});

document.addEventListener("mouseup", (e) => {
  if (!drag) return;
  const target = e.target.closest(".prompt-wrapper[data-id]");
  // Inputs only send: nothing connects into them.
  // Same-row arrows are never drawn, so don't create invisible ones.
  if (target && target.dataset.id !== drag.fromId && !isInput(promptById(target.dataset.id))
      && promptById(target.dataset.id)?.row !== promptById(drag.fromId)?.row) {
    const toId = target.dataset.id;
    if (!connections.some(c => c.fromId === drag.fromId && c.toId === toId)) {
      const conn = { fromId: drag.fromId, toId, label: "Untitled Connection", isNew: true };
      connections.push(conn);
      renderConnections();
      markEdited(toId);
    }
  }
  getSvg()?.querySelector("#preview-path")?.remove();
  drag = null;
  document.body.style.cursor = "";
});

