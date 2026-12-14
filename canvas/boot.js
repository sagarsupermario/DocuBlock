// ─── canvas/boot.js ─── Startup: loads the library and the saved project, draws the canvas, and
// wires the toolbar.

// ─── Boot ─────────────────────────────────────────────────────────────────────
document.addEventListener("DOMContentLoaded", async () => {
  await loadBlockData();
  loadProject();
  render();
  el("main").addEventListener("scroll", closeAddMenu);
  initPinchZoom();

  el("zoom-in").addEventListener("click",  () => zoom(+1));
  el("zoom-out").addEventListener("click", () => zoom(-1));
  el("export-btn").addEventListener("click", (e) => {
    e.stopPropagation();
    const exporters = { pipeline: exportPrompts, brief: () => window.DocuBrief?.download(),
                        skeleton: () => window.DocuSkeleton?.download(), workspace: () => window.DocuWorkspace?.download(),
                        skills: () => window.DocuSkills?.download() };
    openAddMenu(e.currentTarget, (key) => exporters[key]?.(), [
      { key: "pipeline", label: "Pipeline (.txt)",       hint: "The whole pipeline, to import again later" },
      { key: "brief",    label: "Build brief (.md)",     hint: "A written plan a developer or AI agent can build from" },
      { key: "skeleton", label: "Starter code (.zip)",   hint: "A project a developer can run and build on" },
      // A skills library ships as Agent Skills; a pipeline as a workspace.
      isLibrary()
        ? { key: "skills",    label: "Skills (.zip)",        hint: "A SKILL.md folder per skill, for Claude to choose from" }
        : { key: "workspace", label: "Workspace (.zip)",     hint: "Folders an AI agent works through, step by step" },
    ]);
  });
  el("import-btn").addEventListener("click", triggerImportFile);

  // ── Project title inline editing ──────────────────────────────────────────
  const projTitle = el("project-title");
  const projWrap  = el("project-title-wrap");
  const MAX_PROJ  = 40;

  const startProjEdit = () => {
    projTitle.contentEditable = "true";
    projWrap.classList.add("editing");
    projTitle.focus();
    cursorToEnd(projTitle);
  };
  const finishProjEdit = () => {
    projTitle.contentEditable = "false";
    projWrap.classList.remove("editing");
    if (!projTitle.innerText.trim()) projTitle.innerText = "Untitled Project";
    scheduleSave();
  };
  const clampProj = () => {
    if (projTitle.innerText.length > MAX_PROJ) {
      projTitle.innerText = projTitle.innerText.slice(0, MAX_PROJ);
      cursorToEnd(projTitle);
    }
  };

  const NAV_KEYS_PROJ = ["Backspace", "Delete", "ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Tab"];

  projTitle.addEventListener("dblclick", startProjEdit);
  projTitle.addEventListener("blur",  () => { clampProj(); finishProjEdit(); });
  projTitle.addEventListener("input", clampProj);
  projTitle.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); clampProj(); finishProjEdit(); return; }
    if (projTitle.innerText.length >= MAX_PROJ && !NAV_KEYS_PROJ.includes(e.key) && !e.ctrlKey && !e.metaKey)
      e.preventDefault();
  });
  // ─────────────────────────────────────────────────────────────────────────

  el("import-file-input").addEventListener("change", (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const text = ev.target.result;
      const parsed = parseTextImport(text);
      if (!parsed || !parsed.blocks.length) {
        alert("Could not read this file. Make sure it is a DocuBlock export.");
        return;
      }
      applyImport(parsed);
      flashButtonSuccess(el("import-btn"));
    };
    reader.readAsText(file);
  });

  const list = el("sidebar-dropdown-list");
  Object.keys(BLOCK_DATA).forEach(key => {
    const li = document.createElement("li");
    li.textContent = BLOCK_DATA[key].title;
    li.dataset.key = key;
    list.appendChild(li);
  });

  const firstKey = Object.keys(BLOCK_DATA)[0];
  renderSidebarPhrases(firstKey);
  list.querySelector(`[data-key="${firstKey}"]`)?.setAttribute("aria-selected", "true");

  const closeDropdown = () => {
    el("sidebar-dropdown-wrap").classList.remove("is-open");
    list.classList.remove("is-open");
  };

  const ICON_OPEN  = `<polyline points="3,2 7,5 3,8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>`;
  const ICON_CLOSE = `<polyline points="7,2 3,5 7,8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>`;

  el("sidebar-toggle").addEventListener("click", () => {
    const sidebar = el("sidebar");
    const isOpen  = sidebar.classList.contains("is-open");

    if (isOpen) {
      // Closing: fade content first, then collapse
      sidebar.classList.add("is-closing");
      closeDropdown();
      setTimeout(() => {
        sidebar.classList.remove("is-open");
        sidebar.classList.remove("is-closing");
        el("sidebar-arrow").innerHTML = ICON_OPEN;
        requestAnimationFrame(() => updateSpacerSize(true));
      }, 150);
    } else {
      // Opening: just add is-open, CSS handles the delayed fade-in
      sidebar.classList.add("is-open");
      el("sidebar-arrow").innerHTML = ICON_CLOSE;
      closeDropdown();
      requestAnimationFrame(() => updateSpacerSize(true));
    }
  });

  el("sidebar-dropdown-btn").addEventListener("click", (e) => {
    e.stopPropagation();
    const opening = !list.classList.contains("is-open");
    el("sidebar-dropdown-wrap").classList.toggle("is-open", opening);
    list.classList.toggle("is-open", opening);
  });

  list.addEventListener("click", (e) => {
    const item = e.target.closest("li[data-key]");
    if (!item) return;
    e.stopPropagation();
    list.querySelectorAll("li").forEach(li => li.removeAttribute("aria-selected"));
    item.setAttribute("aria-selected", "true");
    renderSidebarPhrases(item.dataset.key);
    closeDropdown();
  });

  document.addEventListener("click", closeDropdown);
});
