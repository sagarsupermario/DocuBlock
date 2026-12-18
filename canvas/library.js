// ─── canvas/library.js ─── The phrase library sidebar: categories, phrases and dragging them out.

// ─── Sidebar ──────────────────────────────────────────────────────────────────
let BLOCK_DATA = null;

async function loadBlockData() {
  // Always ask the server whether the library changed, so new phrases show up
  // without a hard reload.
  const res  = await fetch("prompt_blocks.json", { cache: "no-cache" });
  BLOCK_DATA = await res.json();
  window.DocuBlanks?.setLibrary(BLOCK_DATA);
}

// One transparent 1px element, kept in the page, used as every phrase's drag image.
let dragBlank = null;
function blankDragImage() {
  if (!dragBlank || !dragBlank.isConnected) {
    dragBlank = document.createElement("div");
    dragBlank.setAttribute("aria-hidden", "true");
    dragBlank.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0.01;pointer-events:none;";
    document.body.appendChild(dragBlank);
  }
  return dragBlank;
}

// A phrase dropped where it can't go springs back onto the chip it came from,
// straightening as it lands. If that chip has gone (the library closed or
// changed category), it just fades.
function springBack(clone, chip) {
  const from = clone.getBoundingClientRect();
  const to   = chip.isConnected ? chip.getBoundingClientRect() : null;
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  if (!to || !to.width || reduce || !clone.animate) {
    const fade = clone.animate?.([{ opacity: 0.96 }, { opacity: 0 }], { duration: 150, easing: "ease" });
    if (fade) fade.onfinish = () => clone.remove(); else clone.remove();
    return;
  }
  const dx = to.left - from.left, dy = to.top - from.top;
  const anim = clone.animate([
    { transform: "translate(0, 0) rotate(-3deg) scale(1.04)", boxShadow: "0 8px 24px rgba(0, 0, 0, 0.18)" },
    { transform: `translate(${dx}px, ${dy}px) rotate(0deg) scale(1)`, boxShadow: "0 0 0 rgba(0, 0, 0, 0)" },
  ], { duration: 450, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "forwards" });
  anim.onfinish = () => clone.remove();
}

function renderSidebarPhrases(key) {
  const cat = BLOCK_DATA?.[key];
  if (!cat) return;
  const square = el("sidebar-square");
  square.style.background = cat.color;
  square.innerHTML = cat.icon ?? "";
  el("sidebar-title").textContent        = cat.title;
  el("sidebar-description").textContent  = cat.description;

  const container = el("sidebar-phrases");
  container.innerHTML = "";

  cat.phrases.forEach((phrase, i) => {
    const chip = document.createElement("div");
    chip.className = "phrase-chip";
    chip.style.setProperty("--chip-color", cat.color);
    chip.style.opacity = "0";

    const h3 = document.createElement("h3");
    h3.textContent = phrase;
    chip.appendChild(h3);

    chip.draggable = true;
    chip.addEventListener("dragstart", (e) => {
      // "move" is what blank space accepts (see connecting.js), so a missed
      // drop ends at once instead of after the browser's slow cancel slide.
      e.dataTransfer.effectAllowed = "copyMove";
      window.__phraseLanded = false;
      e.dataTransfer.setData("text/plain", phrase);
      e.dataTransfer.setData("application/x-docublock-color",  cat.color);
      e.dataTransfer.setData("application/x-docublock-phrase", phrase);
      window.__dragColor = cat.color;

      // Hide the browser's own drag image, a straight copy of the chip, so only
      // the tilted clone below shows. The blank image must be in the page:
      // Safari ignores one that isn't and draws its own copy instead.
      e.dataTransfer.setDragImage(blankDragImage(), 0, 0);

      const clone = document.createElement("div");
      clone.className = "phrase-chip chip-drag-clone";
      clone.style.setProperty("--chip-color", cat.color);
      clone.style.width = chip.offsetWidth + "px";
      const cloneH3 = document.createElement("h3");
      cloneH3.textContent = phrase;
      clone.appendChild(cloneH3);
      document.body.appendChild(clone);
      window.__dragClone = clone;

      clone.style.left = (e.clientX + 12) + "px";
      clone.style.top  = (e.clientY + 12) + "px";
    });

    chip.addEventListener("dragend", () => {
      const clone = window.__dragClone;
      window.__dragClone = null;
      window.__dragColor = null;
      if (!clone) return;
      if (window.__phraseLanded) { clone.remove(); return; }
      springBack(clone, chip);
    });
    container.appendChild(chip);

    setTimeout(() => {
      chip.style.opacity = "";
      chip.classList.add("chip-enter");
      chip.addEventListener("animationend", () => chip.classList.remove("chip-enter"), { once: true });
    }, i * 40);
  });
}
