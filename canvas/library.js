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
      e.dataTransfer.effectAllowed = "copy";
      e.dataTransfer.setData("text/plain", phrase);
      e.dataTransfer.setData("application/x-docublock-color",  cat.color);
      e.dataTransfer.setData("application/x-docublock-phrase", phrase);
      window.__dragColor = cat.color;

      const ghost = document.createElement("canvas");
      ghost.width = ghost.height = 1;
      e.dataTransfer.setDragImage(ghost, 0, 0);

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
      window.__dragClone?.remove();
      window.__dragClone = null;
      window.__dragColor = null;
    });
    container.appendChild(chip);

    setTimeout(() => {
      chip.style.opacity = "";
      chip.classList.add("chip-enter");
      chip.addEventListener("animationend", () => chip.classList.remove("chip-enter"), { once: true });
    }, i * 40);
  });
}
