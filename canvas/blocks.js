// ─── canvas/blocks.js ─── Each block's HTML and controls: prompt agent controls (tools, branching,
// loop passes), input blocks (file, URL, Reference) and the code-step sample.

// ─── Build wrapper DOM ────────────────────────────────────────────────────────
function buildWrapper(p, title, html, left, top) {
  const kind = kindOf(p);
  const w = document.createElement("div");
  w.className     = `prompt-wrapper prompt-wrapper--${p.kind}`;
  w.dataset.id    = p.id;
  w.dataset.kind  = p.kind;
  w.style.cssText = `left:${left}px;top:${top}px;width:${widthOf(p)}px;z-index:1;`;
  if (kind.color) w.style.setProperty("--kind-color", kind.color);

  const meta = p.kind === "prompt" || p.kind === "text"
    ? `<div class="character-count"><h6 class="char-count">0 characters</h6></div>`
    : `<div class="character-count"><h6 class="kind-label">${kind.label}</h6></div>`;

  let body;
  if (p.kind === "prompt") {
    body = `
        <div class="prompt-text" contenteditable="true"
             data-placeholder="Write your prompt here..."
             spellcheck="true">${html}</div>
        <div class="block-footer">
          <div class="branch-control" hidden>
            <div class="segmented segmented--mini" role="radiogroup" aria-label="How this block hands off to the next blocks">
              <button role="radio" data-branch="all" title="Every next block runs with this output"><span class="export-label">Send to all</span></button>
              <button role="radio" data-branch="choose" title="The model picks one next block, using each next block's Description"><span class="export-label">Model chooses</span></button>
            </div>
          </div>
          <div class="loop-control" hidden>
            <h6>Review loop · max</h6>
            <div class="stepper">
              <button data-step="-1" aria-label="Fewer passes">−</button>
              <span class="export-label loop-passes">${p.maxPasses}</span>
              <button data-step="1" aria-label="More passes">+</button>
            </div>
            <h6>passes</h6>
          </div>
        </div>`;
  } else if (p.kind === "step") {
    body = `
        <div class="prompt-text step-text" contenteditable="true"
             data-placeholder="What this code does: what it takes in, what it gives back, and when it fails..."
             spellcheck="true">${html}</div>
        <div class="step-sample-wrap">
          <h6 class="step-sample-label">Sample result · used in test runs</h6>
          <div class="step-sample" contenteditable="true" spellcheck="false"
               data-placeholder="Leave empty to pass the input straight on."></div>
        </div>`;
  } else if (p.kind === "text") {
    body = `
        <div class="prompt-text input-text" contenteditable="true"
             data-placeholder="Type the text this pipeline starts from..."
             spellcheck="true">${html}</div>`;
  } else if (p.kind === "file") {
    body = `
        <label class="file-drop">
          <input type="file" class="file-input" accept="${FILE_ACCEPT}" hidden>
          <span class="file-drop-empty">
            <h3>Drop a file or click to choose</h3>
            <h6>Text, code, images or PDF · up to 10 MB</h6>
          </span>
          <span class="file-drop-filled" hidden>
            <span class="file-preview"></span>
            <span class="file-meta">
              <h3 class="file-name"></h3>
              <h6 class="file-detail"></h6>
            </span>
          </span>
        </label>
        <h6 class="input-note"></h6>`;
  } else {
    body = `
        <input type="url" class="text-input url-field" placeholder="https://…" spellcheck="false"
               value="${escHtml(p.url ?? "").replace(/"/g, "&quot;")}">
        <h6 class="input-note"></h6>`;
  }

  w.innerHTML = `
    <div class="prompt">
      <div class="prompt-header">
        <div class="prompt-header-left">
          <div class="prompt-title">
            ${kind.color ? `<span class="kind-swatch"></span>` : ""}
            <h6 class="prompt-title-text">${escHtml(title)}</h6>
          </div>
          ${p.kind === "prompt" ? `<div class="tool-chips"></div>` : ""}
        </div>
        <div class="prompt-header-right">
          <h6 class="block-stage" hidden></h6>
          ${meta}
          ${p.kind === "prompt" ? `<button class="tools-btn" aria-haspopup="menu"><span class="export-label">Tools</span></button>` : ""}
          ${kind.isInput ? `<button class="ref-btn" aria-pressed="${!!p.reference}" title="Reference: the same every run and in every test case, like a style guide or a rubric. Off: it changes each run."><span class="export-label">Reference</span></button>` : ""}
          <div class="delete-btn" title="Delete block">
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
              <line x1="1" y1="1" x2="11" y2="11" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
              <line x1="11" y1="1" x2="1" y2="11" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>
            </svg>
          </div>
        </div>
      </div>
      <div class="prompt-block${kind.isInput ? " input-block" : ""}">
        ${kind.isInput ? "" : `<div class="edge-dot edge-dot--top" title="Drag to connect"></div>`}
        <div class="edge-dot edge-dot--bottom" title="Drag to connect"></div>
        ${body}
      </div>
    </div>`;

  w.querySelector(".delete-btn").addEventListener("click", () => deletePrompt(p.id));
  if (p.kind === "prompt") initAgentControls(w, p);
  if (p.kind === "step")   initStepSample(w, p);
  w.querySelector(".ref-btn")?.addEventListener("click", (e) => {
    p.reference = !p.reference;
    e.currentTarget.setAttribute("aria-pressed", String(p.reference));
    scheduleSave();   // where an input lives, not what a step receives: outputs stay current
    // Test cases keep only per-run inputs, so they need to know.
    window.dispatchEvent(new CustomEvent("docublock-reference", { detail: { id: p.id, reference: p.reference } }));
  });
  return w;
}

// The sample result is plain text (often JSON), so it's kept on the block
// itself rather than in the editor's HTML.
function initStepSample(w, p) {
  const sample = w.querySelector(".step-sample");
  sample.textContent = p.sample;
  sample.addEventListener("input", () => {
    p.sample = sample.innerText.replace(/\n$/, "");
    if (!p.sample.trim()) sample.innerHTML = "";
    markEdited(p.id);
  });
  sample.addEventListener("paste", (e) => {
    e.preventDefault();
    document.execCommand("insertText", false, (e.clipboardData || window.clipboardData).getData("text/plain") || "");
  });
}

// ─── Agent controls on prompt blocks: tools, branching, loop cap ──────────────
function initAgentControls(w, p) {
  const toolsBtn = w.querySelector(".tools-btn");
  toolsBtn.addEventListener("click", (e) => { e.stopPropagation(); openToolsMenu(toolsBtn, p); });

  w.querySelectorAll("[data-branch]").forEach(b => b.addEventListener("click", () => {
    p.branch = b.dataset.branch;
    renderAgentControls(w, p);
    renderConnections();          // arrows show "When: …" only in routing mode
    markEdited(p.id);
  }));

  w.querySelectorAll(".stepper [data-step]").forEach(b => b.addEventListener("click", () => {
    p.maxPasses = Math.min(10, Math.max(2, p.maxPasses + Number(b.dataset.step)));
    renderAgentControls(w, p);
    markEdited(p.id);
    renderConnections();          // the loop arrow's badge shows this limit
  }));

  renderAgentControls(w, p);
}

// Rows only flow downward, so an arrow into an earlier row is a loop back.
// Same-row arrows are never drawn (and no longer created), so they don't count.
function isForwardEdge(c) {
  const from = promptById(c.fromId), to = promptById(c.toId);
  return !!from && !!to && to.row > from.row;
}

function isBackEdge(c) {
  const from = promptById(c.fromId), to = promptById(c.toId);
  return !!from && !!to && to.row < from.row;
}

function forwardTargets(id) {
  return connections.filter(c => c.fromId === id && isForwardEdge(c)).map(c => c.toId);
}

function isRoutingEdge(c) {
  const from = promptById(c.fromId);
  return from?.kind === "prompt" && from.branch === "choose" && isForwardEdge(c) && forwardTargets(from.id).length > 1;
}

function renderAgentControls(w, p) {
  const chips = w.querySelector(".tool-chips");
  if (!chips) return;
  chips.innerHTML = p.tools.map(t =>
    `<span class="tool-chip" data-tool="${t}"><span class="tool-chip-dot"></span><h6>${TOOL_LABELS[t]}</h6></span>`).join("")
    + (p.requireTool && p.tools.length ? `<h6 class="tool-require">Must use a tool</h6>` : "");

  const btnLabel = w.querySelector(".tools-btn .export-label");
  btnLabel.textContent = p.tools.length ? `Tools · ${p.tools.length}` : "Tools";

  const branchCtl = w.querySelector(".branch-control");
  branchCtl.hidden = forwardTargets(p.id).length < 2;
  branchCtl.querySelectorAll("[data-branch]").forEach(b =>
    b.setAttribute("aria-checked", String(b.dataset.branch === p.branch)));

  const loopCtl = w.querySelector(".loop-control");
  loopCtl.hidden = !connections.some(c => c.fromId === p.id && isBackEdge(c));
  w.querySelector(".loop-passes").textContent = p.maxPasses;

  w.querySelector(".block-footer").classList.toggle("is-empty", branchCtl.hidden && loopCtl.hidden);
}

function refreshAgentControls() {
  getCanvas()?.querySelectorAll(".prompt-wrapper[data-kind='prompt']").forEach(w => {
    const p = promptById(w.dataset.id);
    if (p) renderAgentControls(w, p);
  });
}

const TOOL_HINTS = {
  calculator:   "Exact arithmetic",
  current_time: "Today's date and time",
  read_file:    "Open a file from a File input",
  web_fetch:    "Read a web page by its address",
};

function openToolsMenu(btn, p) {
  const wrapper = btn.closest(".prompt-wrapper");
  const changed = () => { renderAgentControls(wrapper, p); markEdited(p.id); };
  DocuMenu.open(btn, { className: "tools-menu", align: "right", build: (el) => {
    DocuMenu.heading(el, "The AI may use these when it decides they help.");
    TOOL_IDS.forEach(t => {
      const li = DocuMenu.item(el, { key: t, label: TOOL_LABELS[t], hint: TOOL_HINTS[t], checkbox: p.tools.includes(t), onClick: () => {
        p.tools = p.tools.includes(t) ? p.tools.filter(x => x !== t) : TOOL_IDS.filter(x => x === t || p.tools.includes(x));
        li.setAttribute("aria-checked", String(p.tools.includes(t)));
        changed();
      } });
    });
    DocuMenu.divider(el);
    const require = DocuMenu.item(el, { key: "require", label: "Must use a tool", hint: "The AI uses at least one before answering", checkbox: p.requireTool, onClick: () => {
      p.requireTool = !p.requireTool;
      require.setAttribute("aria-checked", String(p.requireTool));
      changed();
    } });
  } });
}

// ─── Input blocks: file + URL behaviour ───────────────────────────────────────
function providerSettings() {
  return window.DocuLLM?.getSettings() ?? { provider: "claude" };
}

function inputNote(p) {
  const local = providerSettings().provider === "local";
  if (p.kind === "url") {
    return local
      ? "Your browser fetches this page. Many sites block that; if so, the step will say."
      : "Claude fetches this page on Anthropic's servers.";
  }
  if (p.kind === "file" && p.file) {
    if (p.file.kind === "pdf"   && local) return "Local models can't read PDFs. Switch to Claude, or upload the text instead.";
    if (p.file.kind === "image" && local) return "Only vision-capable local models (e.g. llava, llama3.2-vision) can read images.";
    if (!p.file.loaded) return `Re-attach ${p.file.name}: files aren't kept after a reload.`;
  }
  return "";
}

function refreshInputNotes() {
  getCanvas()?.querySelectorAll(".prompt-wrapper[data-kind='file'], .prompt-wrapper[data-kind='url']").forEach(w => {
    const p = promptById(w.dataset.id);
    const note = w.querySelector(".input-note");
    if (!p || !note) return;
    const text = inputNote(p);
    note.textContent = text;
    note.hidden = !text;
    note.classList.toggle("is-warning", !!p.file && (p.file.kind !== "text" || !p.file.loaded) && !!text);
  });
}

function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function classifyFile(file) {
  if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) return "pdf";
  if (/^image\/(png|jpeg|gif|webp)$/.test(file.type)) return "image";
  if (file.type.startsWith("text/") || TEXT_FILE_RE.test(file.name) || file.type === "application/json") return "text";
  return null;
}

function readFileForBlock(file) {
  return new Promise((resolve, reject) => {
    const kind = classifyFile(file);
    if (!kind) return reject(new Error(`${file.name} isn't a supported type. Use text, code, an image or a PDF.`));
    if (file.size > MAX_FILE_BYTES) return reject(new Error(`${file.name} is ${formatBytes(file.size)}; the limit is 10 MB.`));
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`Couldn't read ${file.name}.`));
    reader.onload = () => {
      const base = { name: file.name, size: file.size, kind, mime: file.type || (kind === "pdf" ? "application/pdf" : "text/plain"), loaded: true };
      if (kind === "text") resolve({ ...base, text: reader.result });
      else resolve({ ...base, dataUrl: reader.result, base64: String(reader.result).split(",")[1] });
    };
    kind === "text" ? reader.readAsText(file) : reader.readAsDataURL(file);
  });
}

function showFile(wrapper, p) {
  const empty  = wrapper.querySelector(".file-drop-empty");
  const filled = wrapper.querySelector(".file-drop-filled");
  if (!p.file) { empty.hidden = false; filled.hidden = true; return; }
  empty.hidden = true; filled.hidden = false;
  wrapper.querySelector(".file-name").textContent = p.file.name;
  const what = { text: "Text", image: "Image", pdf: "PDF" }[p.file.kind];
  wrapper.querySelector(".file-detail").textContent =
    p.file.loaded ? `${what} · ${formatBytes(p.file.size)} · click to replace` : `${what} · not loaded · click to re-attach`;
  const preview = wrapper.querySelector(".file-preview");
  preview.innerHTML = "";
  if (p.file.kind === "image" && p.file.dataUrl) {
    const img = document.createElement("img");
    img.src = p.file.dataUrl;
    img.alt = "";
    preview.appendChild(img);
  } else if (p.file.kind === "text" && p.file.text) {
    const pre = document.createElement("pre");
    pre.textContent = p.file.text.slice(0, 600);
    preview.appendChild(pre);
  } else {
    preview.innerHTML = `<h6 class="file-badge">${p.file.kind.toUpperCase()}</h6>`;
  }
  preview.classList.toggle("is-text", p.file.kind === "text" && !!p.file.text);
}

function initInputBlock(wrapper, p) {
  if (p.kind === "url") {
    const field = wrapper.querySelector(".url-field");
    field.addEventListener("input", () => { p.url = field.value.trim(); markEdited(p.id); });
    field.addEventListener("mousedown", (e) => e.stopPropagation());
  }
  if (p.kind === "file") {
    const drop  = wrapper.querySelector(".file-drop");
    const input = wrapper.querySelector(".file-input");
    const note  = wrapper.querySelector(".input-note");
    const take  = async (file) => {
      if (!file) return;
      try {
        p.file = await readFileForBlock(file);
        showFile(wrapper, p);
        refreshInputNotes();
        markEdited(p.id);
        repositionRows();
      } catch (err) {
        note.textContent = err.message;
        note.hidden = false;
        note.classList.add("is-warning");
      }
    };
    input.addEventListener("change", () => take(input.files[0]));
    drop.addEventListener("dragover", (e) => {
      if (!e.dataTransfer.types.includes("Files")) return;
      e.preventDefault();
      drop.classList.add("is-dragover");
    });
    drop.addEventListener("dragleave", () => drop.classList.remove("is-dragover"));
    drop.addEventListener("drop", (e) => {
      if (!e.dataTransfer.files.length) return;
      e.preventDefault();
      drop.classList.remove("is-dragover");
      take(e.dataTransfer.files[0]);
    });
    showFile(wrapper, p);
  }
  if (p.kind === "file" || p.kind === "url") {
    const note = wrapper.querySelector(".input-note");
    const text = inputNote(p);
    note.textContent = text;
    note.hidden = !text;
    note.classList.toggle("is-warning", p.kind === "file" && !!text);
  }
}

window.addEventListener("docullm-settings", refreshInputNotes);
window.addEventListener("docullm-ready", refreshInputNotes);
