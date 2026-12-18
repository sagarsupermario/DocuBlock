// ─── canvas/arrows.js ─── Drawing the arrows between blocks: paths, ports, lanes
// and each arrow's role. Labels are in contracts.js.

// ─── Connections ──────────────────────────────────────────────────────────────
function makePath(attrs) {
  const p = svgEl("path");
  Object.entries(attrs).forEach(([k, v]) => p.setAttribute(k, v));
  return p;
}

function ensureMarkers(svg) {
  if (svg.querySelector("#arrowhead")) return;
  const defs = svgEl("defs");
  const makeMarker = (id, color) => {
    const m = svgEl("marker");
    [["id", id], ["markerWidth", "8"], ["markerHeight", "8"], ["refX", "4"], ["refY", "3"], ["orient", "auto"]]
      .forEach(([k, v]) => m.setAttribute(k, v));
    m.appendChild(makePath({ d: "M 0 0 L 4 3 L 0 6 Z", fill: color }));
    return m;
  };
  defs.appendChild(makeMarker("arrowhead",         "#000000"));
  defs.appendChild(makeMarker("arrowhead-hover",   "#ff3333"));
  defs.appendChild(makeMarker("arrowhead-preview", "#8B8B8B"));
  defs.appendChild(makeMarker("arrowhead-input",   "#9F9F9F"));
  svg.appendChild(defs);
}

// ─── Connection geometry ──────────────────────────────────────────────────────

function blockRect(wrapperEl) {
  const block = wrapperEl.querySelector('.prompt-block') || wrapperEl;
  const br = block.getBoundingClientRect();
  const cr = getCanvas().getBoundingClientRect();
  const x = (br.left - cr.left) / zoomLevel;
  const y = (br.top  - cr.top)  / zoomLevel;
  const w =  br.width  / zoomLevel;
  const h =  br.height / zoomLevel;
  return { x, y, w, h, cx:x+w/2, cy:y+h/2,
    top:{x:x+w/2,y:y}, bottom:{x:x+w/2,y:y+h},
    left:{x:x,y:y+h/2}, right:{x:x+w,y:y+h/2} };
}

function dotPt(rect, side) {
  return rect[side];
}

// Rounds corners of an orthogonal SVG path string by replacing each
// L→L corner with a quarter-circle arc of radius r.
function roundPath(d, r) {
  // Parse all M/L commands into points
  const pts = [];
  const re = /([ML])\s*([\d.-]+)\s+([\d.-]+)/g;
  let m;
  while ((m = re.exec(d)) !== null)
    pts.push({ cmd: m[1], x: parseFloat(m[2]), y: parseFloat(m[3]) });
  if (pts.length < 2) return d;

  let out = `M ${pts[0].x} ${pts[0].y}`;
  for (let i = 1; i < pts.length; i++) {
    const prev = pts[i - 1];
    const cur  = pts[i];
    const next = pts[i + 1];

    if (!next) { out += ` L ${cur.x} ${cur.y}`; continue; }

    // Incoming direction
    const idx = Math.sign(cur.x - prev.x);
    const idy = Math.sign(cur.y - prev.y);
    // Outgoing direction
    const odx = Math.sign(next.x - cur.x);
    const ody = Math.sign(next.y - cur.y);

    // No corner (straight line) — just draw to cur
    if (idx === odx && idy === ody) { out += ` L ${cur.x} ${cur.y}`; continue; }

    // Clamp r to half the segment lengths so arc never overshoots
    const seg1 = Math.abs(idx ? cur.x - prev.x : cur.y - prev.y);
    const seg2 = Math.abs(odx ? next.x - cur.x : next.y - cur.y);
    const cr   = Math.min(r, seg1 / 2, seg2 / 2);
    if (cr < 1) { out += ` L ${cur.x} ${cur.y}`; continue; }

    // Point where line stops before corner
    const bx = cur.x - idx * cr;
    const by = cur.y - idy * cr;
    // Point where arc ends (start of next segment)
    const ax = cur.x + odx * cr;
    const ay = cur.y + ody * cr;

    // Sweep: 1 = clockwise, 0 = counter-clockwise
    // Cross product of incoming × outgoing: positive = CW
    const cross = idx * ody - idy * odx;
    const sweep = cross > 0 ? 1 : 0;

    out += ` L ${bx} ${by} A ${cr} ${cr} 0 0 ${sweep} ${ax} ${ay}`;
  }
  return out;
}

// ─── renderConnections ────────────────────────────────────────────────────────
// Arrows are planned so they never share a line:
//   • ports  — arrows leave and arrive at their own point along a block's edge,
//              ordered left-to-right by where they're going/coming from
//   • tracks — every sideways run in a gap between rows gets its own height
//   • lanes  — arrows that skip rows or loop back each get their own side lane
// They're also styled by role (input / handoff / route / loop) and by the last
// run (route not taken, data flowing into a running block).
const PORT_GAP  = 16;   // px between arrow ends on one block edge
const LANE_GAP  = 14;   // px between side lanes
const SIDE_BASE = 72;   // first side lane's distance from the outermost block
const ARROW_DRAW_MS = 500;   // a new arrow drawing itself on

let connFocus    = null;  // { id } block hovered — its arrows stand out
let hoverConn    = null;  // connection hovered
let selectedConn = null;  // connection clicked — stays highlighted while its panel is open

function connRole(c) {
  if (isInput(promptById(c.fromId))) return "input";
  if (isBackEdge(c))                 return "loop";
  if (isRoutingEdge(c))              return "route";
  return "flow";
}

// What the last run did with this arrow: "inactive" (route not taken, or its
// block was skipped) or "flowing" (it feeds the block running right now).
function connRunState(c) {
  const run = window.DocuEngine?.getRun?.();
  if (!run) return "";
  const from = run.blocks[c.fromId], to = run.blocks[c.toId];
  if (run.edgeActive?.[`${c.fromId}>${c.toId}`] === false || from?.status === "skipped" || to?.status === "skipped") return "inactive";
  if (to?.status === "running" && !isBackEdge(c) && (!from || from.status === "done")) return "flowing";
  return "";
}


function renderConnections() {
  const svg = getSvg();
  if (!svg) return;
  ensureMarkers(svg);
  svg.querySelectorAll('.conn-group,.conn-label-fo').forEach(g => g.remove());
  getCanvas()?.querySelectorAll('.arrow-label').forEach(n => n.remove());
  DocuMenu.close(getMain());   // an open arrow panel's label is about to be redrawn
  const canvas = getCanvas();
  if (!canvas) return;

  const wrap  = (id) => canvas.querySelector(`.prompt-wrapper[data-id="${id}"]`);
  const rects = {};
  prompts.forEach(p => { const w = wrap(p.id); if (w) rects[p.id] = blockRect(w); });

  // Field bounds: side lanes run outside every block so they never cut through one.
  let fieldMinX = Infinity, fieldMaxX = -Infinity;
  Object.values(rects).forEach(r => { fieldMinX = Math.min(fieldMinX, r.x); fieldMaxX = Math.max(fieldMaxX, r.x + r.w); });
  if (fieldMinX === Infinity) { fieldMinX = 0; fieldMaxX = 0; }
  const fieldMidX = (fieldMinX + fieldMaxX) / 2;

  // ── 1. Classify ──
  const edges = [];
  connections.forEach((c, index) => {
    const fRect = rects[c.fromId], tRect = rects[c.toId];
    const from = promptById(c.fromId), to = promptById(c.toId);
    if (!fRect || !tRect || !from || !to || c.fromId === c.toId) return;
    const rowDiff = to.row - from.row;
    if (rowDiff === 0) return;                           // same-row arrows aren't drawn
    const type = rowDiff === 1 ? "down1" : rowDiff > 1 ? "downN" : "up";
    edges.push({ c, index, fRect, tRect, fRow: from.row, tRow: to.row, type, role: connRole(c) });
  });

  // ── 2. Side lanes for arrows that skip rows or loop back ──
  // Shorter spans take the inner lanes so lanes nest instead of crossing.
  const sideEdges = edges.filter(e => e.type !== "down1");
  sideEdges.forEach(e => {
    const mid = (e.fRect.cx + e.tRect.cx) / 2;
    e.side = e.type === "downN" ? (e.tRect.cx >= e.fRect.cx ? "right" : "left") : (mid >= fieldMidX ? "right" : "left");
    e.span = Math.abs(e.tRow - e.fRow);
  });
  ["left", "right"].forEach(side => {
    sideEdges.filter(e => e.side === side)
      .sort((a, b) => a.span - b.span || Math.min(a.fRow, a.tRow) - Math.min(b.fRow, b.tRow))
      .forEach((e, i) => {
        e.laneX = side === "right" ? fieldMaxX + SIDE_BASE + i * LANE_GAP : fieldMinX - SIDE_BASE - i * LANE_GAP;
      });
  });

  // ── 3. Ports, ordered by where the other end is so arrows don't cross at the edge ──
  const spread = (list, keyOf, setX, centreX) => {
    list.sort((a, b) => keyOf(a) - keyOf(b));
    list.forEach((e, i) => setX(e, centreX + (i - (list.length - 1) / 2) * PORT_GAP));
  };
  Object.keys(rects).forEach(id => {
    const r = rects[id];
    spread(edges.filter(e => e.c.fromId === id), e => e.laneX ?? e.tRect.cx, (e, x) => { e.fp = { x, y: r.y + r.h }; }, r.cx);
    spread(edges.filter(e => e.c.toId === id),   e => e.laneX ?? e.fRect.cx, (e, x) => { e.tp = { x, y: r.y }; },       r.cx);
  });

  // ── 4. Tracks: every sideways run in a gap between rows gets its own height ──
  // Gap g is the space under row g (g = -1 is above the first row).
  const rowBottom = {}, rowTopY = {};
  prompts.forEach(p => {
    const w = wrap(p.id); if (!w) return;
    const pill = pillFor(p.id);
    const bottom = Math.max(w.offsetTop + w.offsetHeight, pill ? pill.offsetTop + pill.offsetHeight : 0);
    rowBottom[p.row] = Math.max(rowBottom[p.row] ?? -Infinity, bottom);
    rowTopY[p.row]   = Math.min(rowTopY[p.row] ?? Infinity, w.offsetTop);
  });
  const tracks = {};   // gap → [{ e, key, xa, xb }]
  const addTrack = (gap, e, key, xa, xb) => (tracks[gap] ??= []).push({ e, key, xa, xb });
  edges.forEach(e => {
    if (e.type === "down1") addTrack(e.fRow, e, "mid", e.fp.x, e.tp.x);
    else {
      addTrack(e.fRow, e, "exit", e.fp.x, e.laneX);
      addTrack(e.tRow - 1, e, "entry", e.laneX, e.tp.x);
    }
  });
  Object.entries(tracks).forEach(([gapStr, list]) => {
    const gap = Number(gapStr);
    const top    = gap < 0 ? (rowTopY[0] ?? PAD) - 40 : (rowBottom[gap] ?? 0) + 14;
    // Under the last row there's no next row, only the + button: keep tracks tight above it.
    const bottom = rowTopY[gap + 1] !== undefined ? rowTopY[gap + 1] - 12 : top + 24;
    // Right-going runs that start further right sit higher (and mirrored for
    // left-going), which keeps interleaved runs from crossing each other.
    const right = list.filter(t => t.xb >= t.xa).sort((a, b) => b.xa - a.xa);
    const left  = list.filter(t => t.xb <  t.xa).sort((a, b) => a.xa - b.xa);
    const ordered = [...right, ...left];
    const step = Math.min(LANE_GAP, (bottom - top) / (ordered.length + 1));
    const first = (top + bottom) / 2 - step * (ordered.length - 1) / 2;
    ordered.forEach((t, i) => { t.e[t.key + "Y"] = first + i * step; });
  });

  // ── 5. Draw ──
  edges.forEach(e => {
    const { c, index, fp, tp } = e;
    let d, mid;
    if (e.type === "down1") {
      d   = `M ${fp.x} ${fp.y} L ${fp.x} ${e.midY} L ${tp.x} ${e.midY} L ${tp.x} ${tp.y}`;
      mid = { x: (fp.x + tp.x) / 2, y: e.midY };
    } else {
      d   = `M ${fp.x} ${fp.y} L ${fp.x} ${e.exitY} L ${e.laneX} ${e.exitY} L ${e.laneX} ${e.entryY} L ${tp.x} ${e.entryY} L ${tp.x} ${tp.y}`;
      mid = { x: e.laneX, y: (e.exitY + e.entryY) / 2 };
    }
    d = roundPath(d, 6);
    e.mid = mid;

    const runState = connRunState(c);
    const g = svgEl('g');
    g.classList.add('conn-group', `role-${e.role}`);
    if (runState) g.classList.add(`is-${runState}`);
    g.dataset.index = index;
    const isInputRole = e.role === "input";
    const vis = makePath({
      fill:'none', stroke: isInputRole ? '#9F9F9F' : '#000000', 'stroke-width': isInputRole ? '1.25' : '1.5',
      'stroke-linecap':'round','stroke-linejoin':'round',
      'marker-end': isInputRole ? 'url(#arrowhead-input)' : 'url(#arrowhead)', d });
    if (isInputRole)         vis.setAttribute('stroke-dasharray', '2 4');
    if (e.role === "loop")   vis.setAttribute('stroke-dasharray', '7 4');
    vis.classList.add('conn-vis');
    const hit = makePath({ fill:'none', stroke:'transparent', 'stroke-width':'12', d });
    hit.style.pointerEvents = 'stroke';
    hit.style.cursor = 'pointer';
    vis.style.pointerEvents = 'none';
    g.appendChild(hit); g.appendChild(vis);

    svg.appendChild(g);

    // One black label: how information moves along this arrow (contracts.js).
    const label = buildArrowLabel(c, index, mid, e.role, runState);
    hit.addEventListener('mouseenter', () => { hoverConn = c; applyConnFocus(); });
    hit.addEventListener('mouseleave', () => { if (hoverConn === c) { hoverConn = null; applyConnFocus(); } });
    hit.addEventListener('click', (ev) => { ev.stopPropagation(); openArrowPanel(c, label); });


    // A new arrow draws itself on. The draw keeps its start time on the
    // connection, so a redraw mid-way (a loop arrow adds Critic's loop
    // control, which moves everything) picks it up where it was instead of
    // showing the finished arrow at once.
    if (c.isNew) { c.isNew = false; c.drawnAt = performance.now(); }
    if (c.drawnAt != null && performance.now() - c.drawnAt < ARROW_DRAW_MS) {
      const marker = vis.getAttribute('marker-end');
      vis.removeAttribute('marker-end');
      requestAnimationFrame(()=>{
        if (!vis.isConnected) return;
        const len=vis.getTotalLength();
        const age=performance.now()-c.drawnAt;
        if (age >= ARROW_DRAW_MS) { vis.setAttribute('marker-end',marker); return; }
        vis.style.strokeDasharray=`${len} ${len}`;
        const anim=vis.animate([{strokeDashoffset:len},{strokeDashoffset:0}],
          { duration:ARROW_DRAW_MS, delay:-age, easing:'cubic-bezier(0.22,1,0.36,1)', fill:'forwards' });
        anim.onfinish=()=>{
          anim.cancel();
          vis.style.strokeDasharray='';
          vis.setAttribute('marker-end',marker);
        };
      });
    }
  });

  // A block with nothing after it gets a short arrow into its Result pill.
  canvas.querySelectorAll('.out-pill[data-from]').forEach(pill => {
    const id = pill.dataset.from;
    if (connections.some(c => c.fromId === id)) return;
    const r = rects[id];
    if (!r) return;
    const g = svgEl('g');
    g.classList.add('conn-group', 'role-result');
    g.appendChild(makePath({
      fill:'none', stroke:'#000000', 'stroke-width':'1.5', 'stroke-linecap':'round',
      'marker-end':'url(#arrowhead)', d:`M ${r.cx} ${r.y + r.h} L ${r.cx} ${pill.offsetTop - 3}` }));
    svg.appendChild(g);
  });

  if (selectedConn && !connections.includes(selectedConn)) selectedConn = null;
  if (hoverConn && !connections.includes(hoverConn)) hoverConn = null;
  applyConnFocus();
  refreshAgentControls();
  requestAnimationFrame(()=>expandSpacerForLabels());
}
