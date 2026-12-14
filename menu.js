// ─── Menus: one dark dropdown for every button that opens one ────────────────
// The Add menu (+), Export, Tools, Checks and Cases all use this, so they
// place, scroll, close and handle the keyboard the same way.
//
//   DocuMenu.open(btn, { className, align, build(el, redraw), onClose })
//     build fills the <ul> with heading / divider / item / fieldItem;
//     redraw empties it and builds again (after a choice changes it);
//     onClose runs however the menu closes.
//   A second click on the same button closes it. So do Escape, a click
//   outside, scrolling the canvas and resizing the window.
(() => {
  let current = null;   // { el, btn, place, onClose }

  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const typing = (t) => /^(INPUT|TEXTAREA|SELECT)$/.test(t?.tagName) || t?.isContentEditable;

  // within: only close a menu whose button is inside this element (so a
  // canvas redraw closes block menus, not the run bar's or the toolbar's).
  // A menu whose button was redrawn away closes too: there's nothing left to anchor it.
  function close(within) {
    if (!current) return;
    if (within && current.btn.isConnected && !within.contains(current.btn)) return;
    const { el, btn, onClose } = current;
    current = null;
    el.remove();
    btn.classList.remove("is-active");
    onClose?.();
  }

  function open(btn, { className = "", align = "left", build, onClose }) {
    const reopening = current?.btn === btn;
    close();
    if (reopening) return null;

    const el = document.createElement("ul");
    el.className = `add-menu ${className}`.trim();
    el.setAttribute("role", "menu");
    document.body.appendChild(el);
    btn.classList.add("is-active");

    // Kept on screen: below the button if it fits, else above, else wherever
    // it fits; a tall menu scrolls inside itself.
    const place = () => {
      el.style.maxHeight = `${window.innerHeight - 16}px`;
      const r = btn.getBoundingClientRect();
      const w = el.offsetWidth, h = el.offsetHeight;
      const left = align === "center" ? r.left + r.width / 2 - w / 2 : align === "right" ? r.right - w : r.left;
      el.style.left = Math.max(8, Math.min(left, window.innerWidth - w - 8)) + "px";
      const below = r.bottom + 6, above = r.top - h - 6;
      el.style.top = (below + h <= window.innerHeight - 8 ? below : above >= 8 ? above : Math.max(8, window.innerHeight - h - 8)) + "px";
    };
    current = { el, btn, place, onClose };

    const redraw = () => { el.innerHTML = ""; build(el, redraw); place(); };
    el.addEventListener("click", (e) => e.stopPropagation());
    el.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.preventDefault(); close(); btn.focus(); return; }
      if (typing(e.target)) return;
      const items = [...el.querySelectorAll("li[tabindex]:not(.is-disabled)")];
      const i = items.indexOf(document.activeElement);
      if (e.key === "ArrowDown") { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
      if (e.key === "ArrowUp")   { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
      if ((e.key === "Enter" || e.key === " ") && i >= 0) { e.preventDefault(); items[i].click(); }
    });
    redraw();
    el.querySelector("li[tabindex]:not(.is-disabled)")?.focus({ preventScroll: true });
    return el;
  }

  document.addEventListener("click", (e) => {
    if (current && !current.el.contains(e.target) && !current.btn.contains(e.target)) close();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && current && !current.el.contains(e.target)) { const b = current.btn; close(); b.focus(); }
  });
  window.addEventListener("resize", close);

  // ─── Building blocks ──────────────────────────────────────────────────────
  function heading(el, text) {
    el.insertAdjacentHTML("beforeend", `<li class="menu-heading" role="presentation"><span class="add-menu-hint">${esc(text)}</span></li>`);
  }

  function divider(el) {
    el.insertAdjacentHTML("beforeend", `<li class="menu-divider" role="separator"></li>`);
  }

  const REMOVE_SVG = `<svg width="8" height="8" viewBox="0 0 10 10" fill="none"><line x1="1.5" y1="1.5" x2="8.5" y2="8.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><line x1="8.5" y1="1.5" x2="1.5" y2="8.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`;

  // One row. checked: a radio row (one of several); checkbox: an on/off row;
  // swatch: a colour square ("prompt" for the plain white one); remove: an ×.
  function item(el, { key, label, hint = "", checked, checkbox, swatch, remove, onClick, disabled }) {
    const li = document.createElement("li");
    const toggle = checked !== undefined || checkbox !== undefined;
    li.setAttribute("role", checkbox !== undefined ? "menuitemcheckbox" : checked !== undefined ? "menuitemradio" : "menuitem");
    li.tabIndex = -1;
    if (key !== undefined) li.dataset.key = key;
    if (toggle) li.setAttribute("aria-checked", String(!!(checkbox ?? checked)));
    if (disabled) li.classList.add("is-disabled");
    const sw = !swatch ? "" : swatch === "prompt"
      ? `<span class="add-menu-swatch is-prompt"></span>`
      : `<span class="add-menu-swatch" style="--kind-color:${esc(swatch)}"></span>`;
    li.innerHTML = `${toggle ? `<span class="menu-check"></span>` : sw}
      <span class="add-menu-text"><span class="add-menu-label">${esc(label)}</span>${hint ? `<span class="add-menu-hint">${esc(hint)}</span>` : ""}</span>
      ${remove ? `<button class="menu-remove" aria-label="Remove">${REMOVE_SVG}</button>` : ""}`;
    if (remove) li.querySelector(".menu-remove").addEventListener("click", (e) => { e.stopPropagation(); remove(); });
    if (onClick && !disabled) li.addEventListener("click", onClick);
    el.appendChild(li);
    return li;
  }

  // A row that turns into a text field when clicked; Enter submits.
  function fieldItem(el, { label, hint, placeholder, onSubmit }) {
    const li = item(el, { label, hint, onClick: () => {
      if (li.querySelector("input")) return;
      const input = document.createElement("input");
      input.className = "menu-field";
      input.type = "text";
      input.placeholder = placeholder;
      li.querySelector(".add-menu-text").appendChild(input);
      place();
      input.focus();
      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && input.value.trim()) { e.preventDefault(); onSubmit(input.value.trim()); }
      });
    } });
    return li;
  }

  // Place the open menu again, after its content has grown.
  const place = () => current?.place();

  window.DocuMenu = { open, close, place, heading, divider, item, fieldItem, esc, isOpen: () => !!current };
})();
