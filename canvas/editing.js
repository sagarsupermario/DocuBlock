// ─── canvas/editing.js ─── Typing in a block: phrase chips dropped from the library, cursor handling
// around chips, character counts, and renaming a block.

// ─── Prompt interactions ──────────────────────────────────────────────────────
function initPrompt(wrapper) {
  const textEl    = wrapper.querySelector(".prompt-text");
  const countEl   = wrapper.querySelector(".char-count");

  initTitle(wrapper);
  if (!textEl) return;

  textEl.addEventListener("focus", () => { lastFocusedText = textEl; });

  // padSpans: guarantees all 4 cursor positions around every chip.
  // Between two adjacent chips we need TWO ​ chars in the text node —
  // one serves as [chip1]↓ and the other as ↓[chip2].
  // Inside each span, a leading ​ makes [↓chip] reachable.
  function padSpans() {
    Array.from(textEl.querySelectorAll(".block-phrase")).forEach(span => {
      // ── Outside before ────────────────────────────────────────────────
      const prev = span.previousSibling;
      if (!prev || prev.nodeType !== Node.TEXT_NODE) {
        span.parentNode.insertBefore(document.createTextNode("\u200B"), span);
      } else if (prev.nodeType === Node.TEXT_NODE && prev.nodeValue.replace(/\u200B/g,"") === "") {
        // It's a pure-ZWS node shared with a preceding span — ensure at least 2 chars
        // so both [chip1]↓ and ↓[chip2] have their own slot
        if (prev.nodeValue.length < 2) prev.nodeValue = "\u200B\u200B";
      }

      // ── Outside after ─────────────────────────────────────────────────
      const next = span.nextSibling;
      if (!next || next.nodeType !== Node.TEXT_NODE) {
        span.parentNode.insertBefore(document.createTextNode("\u200B"), next || null);
      } else if (next.nodeType === Node.TEXT_NODE && next.nodeValue.replace(/\u200B/g,"") === "") {
        if (next.nodeValue.length < 2) next.nodeValue = "\u200B\u200B";
      }

      // ── Inside leading ​ so [↓chip] is reachable ─────────────────
      const first = span.firstChild;
      if (!first) {
        span.appendChild(document.createTextNode("\u200B"));
      } else if (first.nodeType === Node.TEXT_NODE && !first.nodeValue.startsWith("\u200B")) {
        first.nodeValue = "\u200B" + first.nodeValue;
      }
    });
  }


  let dropIndicator = null;

  function getDropRange(x, y) {
    let r = null;
    if (document.caretRangeFromPoint) r = document.caretRangeFromPoint(x, y);
    else if (document.caretPositionFromPoint) {
      const pos = document.caretPositionFromPoint(x, y);
      if (!pos) return null;
      r = document.createRange();
      r.setStart(pos.offsetNode, pos.offset);
      r.collapse(true);
    }
    return r && outsideChips(r);
  }

  // Phrases never go inside another phrase: a drop on one lands just before
  // it (first half) or just after it (second half).
  function outsideChips(range) {
    let node = range.startContainer.nodeType === Node.ELEMENT_NODE ? range.startContainer : range.startContainer.parentElement;
    let chip = null;
    for (; node && node !== textEl; node = node.parentElement)
      if (node.classList?.contains("block-phrase")) chip = node;   // the outermost one
    if (!chip) return range;
    const before = document.createRange();
    before.selectNodeContents(chip);
    before.setEnd(range.startContainer, range.startOffset);
    const r = document.createRange();
    if (before.toString().length < chip.textContent.length / 2) r.setStartBefore(chip);
    else r.setStartAfter(chip);
    r.collapse(true);
    return r;
  }

  function showDropIndicator(range) {
    removeDropIndicator();
    if (!range) return;
    const rect      = range.getClientRects()[0] || range.getBoundingClientRect();
    const blockRect = textEl.closest(".prompt-block").getBoundingClientRect();
    dropIndicator = document.createElement("div");
    dropIndicator.className = "drop-indicator";
    dropIndicator.style.left   = ((rect.left - blockRect.left) / zoomLevel) + "px";
    dropIndicator.style.top    = ((rect.top  - blockRect.top)  / zoomLevel) + "px";
    dropIndicator.style.height = ((rect.height || 24) / zoomLevel) + "px";
    dropIndicator.style.setProperty("--ind-color", window.__dragColor || "#000");
    textEl.closest(".prompt-block").appendChild(dropIndicator);
  }

  function removeDropIndicator() {
    if (dropIndicator) { dropIndicator.remove(); dropIndicator = null; }
  }

  // Phrases instruct a model. A code step describes code, so it takes only a
  // Description: what it does and when to use it, for choosing skills or routes.
  const takesPhrase = (color) => wrapper.dataset.kind !== "step"
    || String(color ?? "").toUpperCase() === descriptionColor().toUpperCase();

  textEl.addEventListener("dragover", (e) => {
    if (!takesPhrase(window.__dragColor) || !e.dataTransfer.types.includes("application/x-docublock-phrase")) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    showDropIndicator(getDropRange(e.clientX, e.clientY));
  });

  textEl.addEventListener("dragleave", (e) => {
    if (!textEl.contains(e.relatedTarget)) removeDropIndicator();
  });

  textEl.addEventListener("drop", (e) => {
    if (!e.dataTransfer.types.includes("application/x-docublock-phrase")) return;
    const color  = e.dataTransfer.getData("application/x-docublock-color");
    if (!takesPhrase(color)) { e.preventDefault(); return; }   // not even as plain text
    e.preventDefault();
    removeDropIndicator();
    const phrase = e.dataTransfer.getData("application/x-docublock-phrase");
    if (!phrase) return;
    window.__phraseLanded = true;

    const range = getDropRange(e.clientX, e.clientY);
    const span  = document.createElement("span");
    span.className = "block-phrase";
    span.style.setProperty("--phrase-color", color);
    span.textContent = phrase;

    if (range && textEl.contains(range.commonAncestorContainer)) {
      range.deleteContents();
      range.insertNode(span);
    } else {
      textEl.appendChild(span);
    }

    padSpans();

    // Place cursor after the span ([chip]↓)
    const afterNode = span.nextSibling;
    const r = document.createRange();
    r.setStart(afterNode, 1); // offset 1 = after the first ​ = [chip]↓ slot
    r.collapse(true);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);

    textEl.dispatchEvent(new Event("input", { bubbles: true }));
  });

  const updateCount = () => {
    const len = textEl.innerText.replace(/\n$/, "").length;
    if (countEl) countEl.textContent = `${len} character${len === 1 ? "" : "s"}`;
    if (!textEl.innerText.trim()) textEl.innerHTML = "";
  };

  textEl.addEventListener("keydown", (e) => {
    const sel = window.getSelection();
    if (!sel || !sel.rangeCount || !sel.isCollapsed) return;
    const { startContainer, startOffset } = sel.getRangeAt(0);

    if (e.key === "Backspace") {
      let prev = startContainer === textEl
        ? textEl.childNodes[startOffset - 1]
        : startOffset === 0 ? startContainer.previousSibling : null;
      if (prev && prev.nodeType === Node.ELEMENT_NODE && prev.classList.contains("block-phrase")) {
        e.preventDefault();
        const before = prev.previousSibling;
        prev.remove();
        if (before && before.nodeType === Node.TEXT_NODE) {
          const r = document.createRange(); r.setStart(before, before.length); r.collapse(true);
          sel.removeAllRanges(); sel.addRange(r);
        }
        updateCount(); return;
      }
    }

    if (e.key === "Delete") {
      let next = startContainer === textEl
        ? textEl.childNodes[startOffset]
        : startOffset === startContainer.length ? startContainer.nextSibling : null;
      if (next && next.nodeType === Node.ELEMENT_NODE && next.classList.contains("block-phrase")) {
        e.preventDefault();
        const after = next.nextSibling;
        next.remove();
        if (after && after.nodeType === Node.TEXT_NODE) {
          const r = document.createRange(); r.setStart(after, 0); r.collapse(true);
          sel.removeAllRanges(); sel.addRange(r);
        }
        updateCount(); return;
      }
    }
  });

  textEl.addEventListener("input", updateCount);
  textEl.addEventListener("input", () => markEdited(wrapper.dataset.id));
  textEl.addEventListener("input", scheduleShapeRefresh);   // a JSON output phrase names its arrows' shape
  textEl.addEventListener("paste", (e) => {
    e.preventDefault();
    const text = (e.clipboardData || window.clipboardData).getData("text/plain") || "";
    if (document.queryCommandSupported?.("insertText")) {
      document.execCommand("insertText", false, text);
    } else {
      const sel = window.getSelection();
      if (!sel?.rangeCount) return;
      sel.deleteFromDocument();
      sel.getRangeAt(0).insertNode(document.createTextNode(text));
      sel.collapseToEnd();
    }
  });
  updateCount();
}

function initTitle(wrapper) {
  const titleWrap = wrapper.querySelector(".prompt-title");
  const titleEl   = wrapper.querySelector(".prompt-title-text");

  const startEdit  = () => {
    titleEl.contentEditable = "true";
    titleWrap.classList.add("editing");
    titleEl.focus();
    cursorToEnd(titleEl);
  };
  const finishEdit = () => {
    titleEl.contentEditable = "false";
    titleWrap.classList.remove("editing");
    if (!titleEl.innerText.trim()) titleEl.innerText = kindOf(promptById(wrapper.dataset.id)).title;
    scheduleSave();
  };
  const enforceLimit = () => {
    if (titleEl.innerText.length > MAX_TITLE) {
      titleEl.innerText = titleEl.innerText.slice(0, MAX_TITLE);
      cursorToEnd(titleEl);
    }
  };

  const NAV_KEYS = ["Backspace", "Delete", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Tab"];

  titleEl.addEventListener("dblclick", startEdit);
  titleEl.addEventListener("blur",  () => { enforceLimit(); finishEdit(); });
  titleEl.addEventListener("input", enforceLimit);
  titleEl.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); enforceLimit(); finishEdit(); return; }
    if (titleEl.innerText.length >= MAX_TITLE && !NAV_KEYS.includes(e.key) && !e.ctrlKey && !e.metaKey)
      e.preventDefault();
  });
  titleEl.addEventListener("paste", (e) => {
    e.preventDefault();
    const pasted    = (e.clipboardData || window.clipboardData).getData("text/plain") || "";
    const remaining = MAX_TITLE - titleEl.innerText.length;
    document.execCommand("insertText", false, pasted.slice(0, Math.max(0, remaining)));
  });
}
