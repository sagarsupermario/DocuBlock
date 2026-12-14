// ─── Unfilled blanks ─────────────────────────────────────────────────────────
// Library phrases carry blanks like "[criteria, e.g. under 200 words]". Left
// as they are, the model reads the hint as the instruction, so blocks show
// them highlighted and a run won't start until they're filled in.
//
// A blank counts as unfilled only while its text is exactly the library's.
// Once the user edits it, or for brackets they typed themselves, it's theirs.
(() => {
  const BLANK = /\[[^\[\]\n]+\]/g;
  let known = new Set();

  // Learn every blank in the phrase library (prompt_blocks.json).
  function setLibrary(data) {
    known = new Set();
    Object.values(data ?? {}).forEach(cat =>
      cat.phrases.forEach(p => (p.match(BLANK) ?? []).forEach(b => known.add(b))));
    refresh();
  }

  // The unfilled blanks in a piece of text, each listed once.
  function find(text) {
    const found = (String(text).match(BLANK) ?? []).filter(b => known.has(b));
    return [...new Set(found)];
  }

  // Highlight unfilled blanks in every block on the canvas. Uses the CSS
  // Custom Highlight API, so the editable text itself is never touched.
  function refresh() {
    if (!window.CSS?.highlights || typeof Highlight === "undefined") return;
    const ranges = [];
    document.querySelectorAll(".prompt-text").forEach(root => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        for (const m of node.nodeValue.matchAll(BLANK)) {
          if (!known.has(m[0])) continue;
          const r = new Range();
          r.setStart(node, m.index);
          r.setEnd(node, m.index + m[0].length);
          ranges.push(r);
        }
      }
    });
    CSS.highlights.set("unfilled-blank", new Highlight(...ranges));
  }

  document.addEventListener("input", (e) => {
    if (e.target.closest?.(".prompt-text")) refresh();
  });
  window.addEventListener("docublock-rendered", () => requestAnimationFrame(refresh));

  window.DocuBlanks = { setLibrary, find, refresh };
})();
