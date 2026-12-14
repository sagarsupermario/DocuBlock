// ─── canvas/exchange.js ─── Export and import: the pipeline as a re-importable text file, and the
// Export menu.

// ─── Export / Import ──────────────────────────────────────────────────────────
function extractPlainText(textEl) {
  // Recursively walk nodes, preserving block-phrase encoding and newlines
  function walk(node) {
    let out = "";
    node.childNodes.forEach(child => {
      if (child.nodeType === Node.TEXT_NODE) {
        out += child.textContent.replace(/\[\//g, "\\[/");
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        const tag = child.tagName.toLowerCase();
        if (child.classList.contains("block-phrase")) {
          const color = child.style.getPropertyValue("--phrase-color").trim() || "#cccccc";
          const text  = child.textContent.replace(/\u200B/g, "").replace(/\]§/g, "\\]§");
          out += `§[${color}|${text}]§`;
        } else if (tag === "br") {
          out += "\n";
        } else if (tag === "div" || tag === "p") {
          out += "\n" + walk(child);
        } else {
          out += walk(child);
        }
      }
    });
    return out;
  }
  return walk(textEl).replace(/\u200B/g, "").replace(/\n{3,}/g, "\n\n").trim();
}

// The canvas in export form: chips written as §[#COLOR|text]§.
function snapshotPrompts() {
  const snap = {};
  readCanvas().forEach(({ p, title, textEl }) => {
    snap[p.id] = { id: p.id, kind: p.kind ?? "prompt", label: title, text: textEl ? extractPlainText(textEl) : "",
                   url: p.url ?? "", file: fileInfo(p.file), row: p.row, slot: p.slot };
  });
  return snap;
}

// A code step's body is its contract, then (optionally) this line and its sample result.
const STEP_SAMPLE_SEP = "--- sample result ---";

function buildTextExport(snap, orderedIds) {
  const lines = [];
  const projectTitle = document.getElementById("project-title")?.innerText.trim() || "Untitled Project";
  lines.push("DOCUBLOCK PIPELINE EXPORT");
  lines.push(`Project: ${projectTitle}`);
  lines.push(`Generated: ${new Date().toLocaleString()}`);
  lines.push("");

  orderedIds.forEach(id => {
    const p = snap[id];
    lines.push("[BLOCK]");
    lines.push(`id: ${p.id}`);
    lines.push(`kind: ${p.kind}`);
    lines.push(`title: ${p.label}`);
    lines.push(`row: ${p.row}`);
    lines.push(`slot: ${p.slot}`);
    const src = promptById(p.id);
    if (p.kind === "prompt" && src) {
      if (src.tools.length)       lines.push(`tools: ${src.tools.join(", ")}`);
      if (src.requireTool)        lines.push(`require_tool: yes`);
      if (src.branch === "choose") lines.push(`branch: choose`);
      if (src.maxPasses !== 3)    lines.push(`passes: ${src.maxPasses}`);
      (window.DocuCases?.checkLines(p.id) ?? []).forEach(l => lines.push(`check: ${l}`));
    }
    if (src?.reference)              lines.push(`reference: yes`);
    if (p.kind === "url"  && p.url)  lines.push(`url: ${p.url}`);
    if (p.kind === "file" && p.file) lines.push(`file: ${p.file.name} | ${p.file.kind} | ${p.file.size} | ${p.file.mime}`);
    lines.push("---");
    lines.push(p.text || "");
    if (p.kind === "step" && src?.sample?.trim()) {
      lines.push(STEP_SAMPLE_SEP);
      lines.push(src.sample.trim());
    }
    lines.push("[/BLOCK]");
    lines.push("");
  });

  if (connections.length) {
    lines.push("[CONNECTIONS]");
    connections.forEach(c => {
      const from = snap[c.fromId];
      const to   = snap[c.toId];
      if (!from || !to) return;
      const extras = (c.shape ? ` ## shape: ${c.shape}` : "") + (c.each ? " ## each" : "");
      lines.push(`${c.fromId} -> ${c.toId} :: ${c.label || 'Untitled Connection'}${extras}`);
    });
    lines.push("[/CONNECTIONS]");
    lines.push("");
  }

  const cases = window.DocuCases?.exportText() ?? "";
  if (cases) lines.push(cases);

  return lines.join("\n");
}

function exportPrompts() {
  const snap    = snapshotPrompts();
  const ordered = Object.keys(snap).sort((a, b) => {
    return snap[a].row !== snap[b].row
      ? snap[a].row - snap[b].row
      : snap[a].slot - snap[b].slot;
  });
  if (!ordered.length) return;

  const text = buildTextExport(snap, ordered);
  const projectTitle = document.getElementById("project-title")?.innerText.trim() || "Untitled Project";
  const safeTitle    = projectTitle.replace(/[^a-z0-9_\-\s]/gi, "").trim().replace(/\s+/g, "_") || "untitled_project";
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const url  = URL.createObjectURL(blob);
  const a    = document.createElement("a");
  a.href     = url;
  a.download = `${safeTitle}.txt`;
  a.click();
  URL.revokeObjectURL(url);
  showExportToast();
}

const CHECK_SVG = `<svg class="btn-check-icon" width="11" height="11" viewBox="0 0 12 12" fill="none">
  <polyline class="check-path" points="1.5,6 4.5,9.5 10.5,2.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
</svg>`;

function showExportToast() {
  flashButtonSuccess(el("export-btn"));
}

function flashButtonSuccess(btn) {
  if (!btn || btn._successActive) return;
  btn._successActive = true;

  // Save original inner HTML
  const originalHTML = btn.innerHTML;

  // Swap to checkmark
  btn.innerHTML = CHECK_SVG + `<span class="export-label">${btn.id === "export-btn" ? "Exported!" : "Imported!"}</span>`;
  btn.classList.add("btn-success");

  const resetTimer = setTimeout(() => {
    btn.classList.add("btn-success-exit");
    btn.addEventListener("transitionend", () => {
      btn.innerHTML = originalHTML;
      btn.classList.remove("btn-success", "btn-success-exit");
      btn._successActive = false;
    }, { once: true });
  }, 2200);

  btn._successTimer = resetTimer;
}

function parseTextImport(text) {
  const blocks = [];
  const importedConnections = [];

  const projectMatch = text.match(/^Project:\s*(.+)$/m);
  const projectTitle = projectMatch ? projectMatch[1].trim() : null;

  const blockRe = /\[BLOCK\]([\s\S]*?)\[\/BLOCK\]/g;
  let m;
  while ((m = blockRe.exec(text)) !== null) {
    const chunk = m[1];
    const idMatch    = chunk.match(/^id:\s*(.+)$/m);
    const titleMatch = chunk.match(/^title:\s*(.+)$/m);
    const rowMatch   = chunk.match(/^row:\s*(\d+)$/m);
    const slotMatch  = chunk.match(/^slot:\s*(\d+)$/m);
    const sepIdx     = chunk.indexOf("\n---\n");
    // Header fields only (before ---) so body text can't spoof them
    const head       = sepIdx !== -1 ? chunk.slice(0, sepIdx) : chunk;
    const kindMatch  = head.match(/^kind:\s*(\w+)$/m);
    const urlMatch   = head.match(/^url:\s*(.+)$/m);
    const fileMatch  = head.match(/^file:\s*(.+?)\s*\|\s*(text|image|pdf)\s*\|\s*(\d+)\s*\|\s*(.*)$/m);

    if (!idMatch || !titleMatch || !rowMatch || !slotMatch) continue;

    const kind    = KINDS[kindMatch?.[1]] ? kindMatch[1] : "prompt"; // pre-kind exports are prompts
    let bodyRaw   = sepIdx !== -1 ? chunk.slice(sepIdx + 5) : "";
    let sample;
    if (kind === "step") {
      const at = bodyRaw.indexOf(`\n${STEP_SAMPLE_SEP}\n`);
      if (at !== -1) { sample = bodyRaw.slice(at + STEP_SAMPLE_SEP.length + 2).trim(); bodyRaw = bodyRaw.slice(0, at); }
    }
    blocks.push({
      id:    idMatch[1].trim(),
      kind,
      title: titleMatch[1].trim(),
      row:   parseInt(rowMatch[1], 10),
      slot:  parseInt(slotMatch[1], 10),
      text:  bodyRaw.trim(),
      sample,
      url:   kind === "url" ? (urlMatch?.[1].trim() ?? "") : undefined,
      file:  kind === "file" && fileMatch
        ? { name: fileMatch[1], kind: fileMatch[2], size: +fileMatch[3], mime: fileMatch[4].trim(), loaded: false }
        : undefined,
      tools:       head.match(/^tools:\s*(.+)$/m)?.[1].split(",").map(t => t.trim()),
      requireTool: /^require_tool:\s*yes$/m.test(head),
      branch:      head.match(/^branch:\s*(\w+)$/m)?.[1],
      maxPasses:   head.match(/^passes:\s*(\d+)$/m)?.[1],
      checks:      [...head.matchAll(/^check:\s*(.+)$/gm)].map(c => c[1].trim()),
      reference:   /^reference:\s*yes$/m.test(head),
      useWhen:     head.match(/^use_when:\s*(.+)$/m)?.[1].trim() ?? "",   // older files: see olderDescriptions
    });
  }

  if (!blocks.length) return null;

  const connSection = text.match(/\[CONNECTIONS\]([\s\S]*?)\[\/CONNECTIONS\]/);
  if (connSection) {
    const connLines = connSection[1].trim().split("\n");
    connLines.forEach(line => {
      const parts = line.match(/^(\S+)\s*->\s*(\S+)(?:\s*::\s*(.+))?$/);
      if (!parts) return;
      // Optional contract after the label: " ## shape: {…}" and " ## each".
      const [label, ...extras] = (parts[3] || "").split(/\s+##\s+/);
      importedConnections.push({
        fromId: parts[1], toId: parts[2], label: label.trim() || 'Untitled Connection',
        shape:  extras.find(x => /^shape:/.test(x))?.replace(/^shape:\s*/, "").trim() ?? "",
        each:   extras.some(x => x.trim() === "each"),
      });
    });
  }

  // Older files kept "Use when" in a header line or on route arrows: it becomes
  // a Description chip at the top of the block it describes.
  const older = olderDescriptions(blocks, importedConnections);
  blocks.forEach(b => { if (older[b.id]) b.text = `§[${descriptionColor()}|${older[b.id]}]§\n${b.text}`; });
  importedConnections.forEach(c => { c.label = "Untitled Connection"; });

  return { blocks, connections: importedConnections, projectTitle, cases: window.DocuCases?.parseExport(text) ?? null };
}

// ─── Older files ──────────────────────────────────────────────────────────────
// Before the Description category, a block's "Use when" lived in a line above
// it (useWhen) and a route's on its arrow (label). Returns id → chip text, for
// blocks that don't already have a Description chip.
function descriptionColor() { return BLOCK_DATA?.description?.color ?? "#C8C8C8"; }

function olderDescriptions(blocks, conns) {
  const out = {};
  const sentence = (t) => {
    const s = t.replace(/\s+/g, " ").trim();
    const lower = /^[A-Z][a-z]/.test(s) ? s[0].toLowerCase() + s.slice(1) : s;
    return `Use when ${lower}${/[.!?]$/.test(lower) ? "" : "."}`;
  };
  const has = (b) => (b.text ?? b.html ?? "").includes(descriptionColor());
  blocks.forEach(b => { if (b.useWhen?.trim() && !has(b)) out[b.id] = sentence(b.useWhen); });
  conns.forEach(c => {
    const label = (c.label ?? "").trim();
    const to = blocks.find(b => b.id === c.toId);
    if (label && label !== "Untitled Connection" && to && !out[to.id] && !has(to)) out[to.id] = sentence(label);
  });
  return out;
}

function descriptionChipHtml(text) {
  return `\u200B<span class="block-phrase" style="--phrase-color: ${descriptionColor()}">\u200B${escHtml(text)}</span>\u200B<br>`;
}

// Fills a block's editor from exported text, turning §[#COLOR|text]§ back into chips.
function fillEncodedText(textEl, text) {
  textEl.innerHTML = "";
  const parts = text.split(/(§\[.*?\]§)/s);
  parts.forEach(part => {
    const m = part.match(/^§\[([^|]+)\|(.+)\]§$/s);
    if (m) {
      const span = document.createElement("span");
      span.className = "block-phrase";
      span.style.setProperty("--phrase-color", m[1]);
      span.textContent = m[2].replace(/\\\]§/g, "]§"); // unescape
      textEl.appendChild(span);
    } else if (part) {
      // Split on newlines — text nodes don't render \n, need <br> elements
      const lines = part.split("\n");
      lines.forEach((line, i) => {
        if (line) textEl.appendChild(document.createTextNode(line.replace(/\\\[\//g, "[/")));
        if (i < lines.length - 1) textEl.appendChild(document.createElement("br"));
      });
    }
  });
  // Restore padSpans so all 4 cursor positions work after import
  textEl.querySelectorAll(".block-phrase").forEach(span => {
    // Before: needs ​
    const prev = span.previousSibling;
    if (!prev || prev.nodeType !== Node.TEXT_NODE)
      span.parentNode.insertBefore(document.createTextNode("\u200B"), span);
    else if (prev.nodeValue.replace(/\u200B/g,"") === "" && prev.nodeValue.length < 2)
      prev.nodeValue = "\u200B\u200B"; // 2x between adjacent spans
    // After: needs ​
    const next = span.nextSibling;
    if (!next || next.nodeType !== Node.TEXT_NODE)
      span.parentNode.insertBefore(document.createTextNode("\u200B"), span.nextSibling || null);
    else if (next.nodeValue.replace(/\u200B/g,"") === "" && next.nodeValue.length < 2)
      next.nodeValue = "\u200B\u200B";
    // Inside: leading ​ for [↓chip] position
    const first = span.firstChild;
    if (first && first.nodeType === Node.TEXT_NODE && !first.nodeValue.startsWith("\u200B"))
      first.nodeValue = "\u200B" + first.nodeValue;
  });
  textEl.dispatchEvent(new Event("input", { bubbles: true }));
}

function applyImport(parsed) {
  window.DocuCases?.replace({
    ...(parsed.cases ?? { cases: [], active: null }),
    checks: Object.fromEntries(parsed.blocks.filter(b => b.checks?.length).map(b => [b.id, b.checks])),
  });
  recentreNext = true;
  prompts.length = 0;
  connections.length = 0;
  measuredRowH = {};

  if (parsed.projectTitle) {
    const projEl = document.getElementById("project-title");
    if (projEl) projEl.innerText = parsed.projectTitle;
  }

  parsed.blocks.forEach(b => {
    const p = { id: b.id, row: b.row, slot: b.slot, kind: b.kind ?? "prompt",
                tools: b.tools, requireTool: b.requireTool, branch: b.branch, maxPasses: b.maxPasses, sample: b.sample, reference: !!b.reference };
    if (b.url  !== undefined) p.url  = b.url;
    if (b.file !== undefined) p.file = b.file;
    prompts.push(withDefaults(p));
  });

  parsed.connections.forEach(c => {
    connections.push({ fromId: c.fromId, toId: c.toId, label: 'Untitled Connection',
                       shape: c.shape || "", each: !!c.each, isNew: false });
  });

  render();

  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      parsed.blocks.forEach(b => {
        const wrapper = document.querySelector(`.prompt-wrapper[data-id="${b.id}"]`);
        if (!wrapper) return;

        const titleEl = wrapper.querySelector(".prompt-title-text");
        if (titleEl) titleEl.innerText = b.title || "Untitled Prompt";

        const textEl = wrapper.querySelector(".prompt-text");
        if (textEl && b.text) fillEncodedText(textEl, b.text);
      });

      renderConnections();
    });
  });
}

function triggerImportFile() {
  el("import-file-input").value = "";
  el("import-file-input").click();
}
