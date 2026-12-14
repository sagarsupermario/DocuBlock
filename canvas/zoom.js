// ─── canvas/zoom.js ─── Zoom buttons and trackpad pinch.

// ─── Zoom ─────────────────────────────────────────────────────────────────────
function applyZoom(anchorCX, anchorCY, anchorVX, anchorVY, { redraw = true } = {}) {
  const canvas = getCanvas();
  if (!canvas) return;
  canvas.style.transform       = `scale(${zoomLevel})`;
  canvas.style.transformOrigin = "top left";
  el("zoom-label").textContent = Math.round(zoomLevel * 100) + "%";
  updateSpacerSize();
  if (anchorCX !== undefined) {
    const main = getMain();
    const targetX = () => anchorCX * zoomLevel + (parseInt(canvas.style.left) || 0) - anchorVX;
    const targetY = () => anchorCY * zoomLevel + (parseInt(canvas.style.top) || 0) - anchorVY;
    const dx = targetX(), dy = targetY();
    const nextPad = {
      left: dx < 0 ? zoomPad.left - dx : Math.max(0, zoomPad.left - dx),
      top:  dy < 0 ? zoomPad.top  - dy : Math.max(0, zoomPad.top  - dy),
    };
    if (nextPad.left !== zoomPad.left || nextPad.top !== zoomPad.top) {
      zoomPad = nextPad;
      updateSpacerSize();
    }
    main.scrollLeft = targetX();
    main.scrollTop  = targetY();
  }
  // Arrows live in unscaled canvas space, so a pinch only needs one redraw at the end.
  if (redraw) renderConnections();
}

function viewportCenter() {
  const main       = getMain();
  const canvas     = getCanvas();
  const leftOffset = parseInt(canvas?.style.left) || 0;
  const vx = main.clientWidth  / 2;
  const vy = main.clientHeight / 2;
  return {
    cx: (main.scrollLeft + vx - leftOffset) / zoomLevel,
    cy: (main.scrollTop  + vy - (parseInt(canvas?.style.top) || 0)) / zoomLevel,
    vx,
    vy,
  };
}

function zoom(dir) {
  const { cx, cy, vx, vy } = viewportCenter();
  const next = dir > 0
    ? ZOOM_STEPS.find(s => s > zoomLevel + 0.001)
    : [...ZOOM_STEPS].reverse().find(s => s < zoomLevel - 0.001);
  if (next === undefined) return;
  zoomLevel = next;
  applyZoom(cx, cy, vx, vy);
}

// ─── Trackpad pinch zoom ──────────────────────────────────────────────────────
// Chrome, Firefox and Edge report a pinch as a wheel event with ctrlKey set;
// Safari sends gesture events instead. Both zoom smoothly around the cursor,
// within the same range as the +/− buttons.
const ZOOM_MIN = ZOOM_STEPS[0];
const ZOOM_MAX = ZOOM_STEPS[ZOOM_STEPS.length - 1];
let pinch = null;            // { factor, clientX, clientY } waiting for the next frame
let pinchRedrawTimer = null;

function zoomAt(nextZoom, clientX, clientY) {
  const main   = getMain();
  const canvas = getCanvas();
  if (!canvas) return;
  const clamped = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, nextZoom));
  if (Math.abs(clamped - zoomLevel) < 0.0005) return;
  const rect = main.getBoundingClientRect();
  const vx = clientX - rect.left;
  const vy = clientY - rect.top;
  const leftOffset = parseInt(canvas.style.left) || 0;
  const cx = (main.scrollLeft + vx - leftOffset) / zoomLevel;   // canvas point under the cursor
  const cy = (main.scrollTop  + vy - (parseInt(canvas.style.top) || 0)) / zoomLevel;
  zoomLevel = clamped;
  applyZoom(cx, cy, vx, vy, { redraw: false });
  closeAddMenu();
  clearTimeout(pinchRedrawTimer);
  pinchRedrawTimer = setTimeout(renderConnections, 150);
}

function initPinchZoom() {
  const main = getMain();

  main.addEventListener("wheel", (e) => {
    if (!e.ctrlKey) return;                 // ordinary two-finger scroll pans as usual
    e.preventDefault();                      // stop the browser zooming the whole page
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;   // lines → px
    const factor = Math.exp(-dy * 0.01);
    if (pinch) { pinch.factor *= factor; pinch.clientX = e.clientX; pinch.clientY = e.clientY; return; }
    pinch = { factor, clientX: e.clientX, clientY: e.clientY };
    requestAnimationFrame(() => {
      const p = pinch; pinch = null;
      zoomAt(zoomLevel * p.factor, p.clientX, p.clientY);
    });
  }, { passive: false });

  // Safari
  let gestureStart = 1;
  main.addEventListener("gesturestart",  (e) => { e.preventDefault(); gestureStart = zoomLevel; });
  main.addEventListener("gesturechange", (e) => { e.preventDefault(); zoomAt(gestureStart * e.scale, e.clientX, e.clientY); });
  main.addEventListener("gestureend",    (e) => { e.preventDefault(); });
}
