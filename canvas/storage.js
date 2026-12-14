// ─── canvas/storage.js ─── Autosave: the project in this browser's storage, restored on load.

// ─── Autosave ─────────────────────────────────────────────────────────────────
// The graph and block contents survive reloads; uploaded file contents don't
// (too large for localStorage), so file blocks come back asking to re-attach.
let saveTimer = null;

function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveProject, 400);
}

// A block's content changed. Later steps also mark downstream output stale here.
function markEdited(id) {
  scheduleSave();
  // The run engine dims this block's output, and everything downstream, as out of date.
  window.dispatchEvent(new CustomEvent("docublock-edited", { detail: { id } }));
}

function saveProject() {
  if (!getCanvas()) return;
  const blocks = readCanvas().map(({ p, title, textEl }) => {
    return {
      id: p.id, row: p.row, slot: p.slot, kind: p.kind ?? "prompt",
      title,
      html:  textEl?.innerHTML ?? "",
      url:   p.url,
      file:  fileInfo(p.file) ?? undefined,
      tools: p.tools, requireTool: p.requireTool, branch: p.branch, maxPasses: p.maxPasses,
      sample: p.sample, reference: p.reference || undefined,
    };
  });
  const data = {
    v: 1,
    projectTitle: el("project-title")?.innerText.trim() || "Untitled Project",
    blocks,
    connections: connections.map(({ fromId, toId, label, shape, each }) => ({ fromId, toId, label, shape, each })),
  };
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(data)); } catch { /* storage full or blocked */ }
}

function loadProject() {
  let data;
  try { data = JSON.parse(localStorage.getItem(SAVE_KEY) || "null"); } catch { return; }
  if (data?.projectTitle) el("project-title").innerText = data.projectTitle;
  if (!data?.blocks?.length) return;

  prompts.length = 0;
  connections.length = 0;
  const clean = (html) => window.DOMPurify ? DOMPurify.sanitize(html) : escHtml(html);
  const older = olderDescriptions(data.blocks, data.connections ?? []);
  data.blocks.forEach(b => {
    const p = { id: b.id, row: b.row, slot: b.slot, kind: KINDS[b.kind] ? b.kind : "prompt",
                tools: b.tools, requireTool: b.requireTool, branch: b.branch, maxPasses: b.maxPasses, sample: b.sample, reference: !!b.reference };
    if (older[b.id]) b.html = descriptionChipHtml(older[b.id]) + (b.html || "");
    if (b.url  !== undefined) p.url  = b.url;
    if (b.file !== undefined) p.file = { ...b.file, loaded: false };
    prompts.push(withDefaults(p));
    pendingRestore[b.id] = { title: b.title, html: clean(b.html || "") };
  });
  (data.connections ?? []).forEach(c => {
    if (promptById(c.fromId) && promptById(c.toId))
      connections.push({ fromId: c.fromId, toId: c.toId, label: "Untitled Connection",
                         shape: c.shape || "", each: !!c.each, isNew: false });
  });
  if (data.projectTitle) el("project-title").innerText = data.projectTitle;
}
