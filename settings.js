// ─── Settings panel ──────────────────────────────────────────────────────────
import {
  CLAUDE_MODELS, EFFORTS_WITHOUT_THINKING, effectiveClaudeConfig, claudeModelInfo,
  getSettings, saveSettings, onSettingsChange, modelLabel,
  readinessProblem, testConnection, describeError,
} from "./llm.js";

const $ = (id) => document.getElementById(id);

const overlay   = $("settings-overlay");
const openBtn   = $("settings-btn");
const closeBtn  = $("settings-close");
const testBtn   = $("settings-test");
const statusEl  = $("settings-test-status");
const keyEl     = $("set-claude-key");
const modelEl   = $("set-claude-model");
const maxTokEl  = $("set-max-tokens");
const tempEl    = $("set-local-temperature");
const localMaxEl = $("set-local-max-tokens");
const urlEl     = $("set-local-url");
const localEl   = $("set-local-model");
const modelList = $("local-model-list");

modelEl.innerHTML = CLAUDE_MODELS
  .map(m => `<option value="${m.id}">${m.label}</option>`)
  .join("");

function fillForm(s) {
  keyEl.value     = s.claudeKey;
  modelEl.value   = s.claudeModel;
  maxTokEl.value  = s.maxTokens;
  urlEl.value     = s.localUrl;
  localEl.value   = s.localModel;
  tempEl.value    = s.localTemperature ?? "";
  localMaxEl.value = s.localMaxTokens ?? "";
  showProvider(s.provider);
  renderModelControls(s);
}

// ─── Thinking, effort, display: show what this model accepts ─────────────────
// Options a model rejects are disabled with a note saying why, and the value
// actually sent (effectiveClaudeConfig) is what's shown as selected.
function renderModelControls(s = getSettings()) {
  const m   = claudeModelInfo(s.claudeModel);
  const cfg = effectiveClaudeConfig(s);
  // With thinking off there's no reasoning to show, so no display option is selected.
  const shown = { thinking: cfg.thinkingOff ? "off" : "adaptive", effort: cfg.effort,
                  display: cfg.thinkingOff ? null : cfg.display, localReasoning: s.localReasoning };

  overlay.querySelectorAll("[data-setting]").forEach(b => {
    const key = b.dataset.setting, val = b.dataset.value;
    let disabled = false, why = "";
    if (key === "thinking" && val === "off" && !m.thinkingOff) { disabled = true; why = `${m.label} always thinks.`; }
    if (key === "effort" && cfg.thinkingOff && !EFFORTS_WITHOUT_THINKING.includes(val)) { disabled = true; why = "Needs thinking on."; }
    if (key === "display" && (cfg.thinkingOff || (val === "updates" && !m.updates))) {
      disabled = true;
      why = cfg.thinkingOff ? "Thinking is off." : `${m.label} doesn't send progress notes.`;
    }
    b.disabled = disabled;
    b.title = why;
    b.setAttribute("aria-checked", String(shown[key] === val));
  });

  $("note-thinking").textContent = !m.thinkingOff
    ? `${m.label} always thinks before answering; it decides how much. Use Effort to make it think less.`
    : cfg.thinkingOff
      ? "The model answers without reasoning first. Faster and cheaper, weaker on hard steps."
      : "The model decides when and how much to reason before answering.";
  $("note-effort").textContent = {
    low:    "Fewest tokens: short reasoning, fewer tool calls. Good for simple steps.",
    medium: "Balanced. The default for Opus 5.5 and Haiku 5.5.",
    high:   "More thorough reasoning and tool use. Sonnet 5.5's default.",
    xhigh:  "For hard, multi-step work. Slower and costs more.",
    max:    "The most thorough the model can be. Use only when correctness matters more than cost.",
  }[cfg.effort] + (cfg.thinkingOff ? " Extra high and Max need thinking on." : "");
  $("note-local-reasoning").textContent = {
    "":     "Uses the model's own setting. Thinking models (qwen3, gpt-oss, deepseek-r1…) reason before answering.",
    off:    "The model answers straight away without reasoning: much faster, weaker on hard steps.",
    low:    "Short reasoning. Note: reasoning counts toward Max output tokens.",
    medium: "Moderate reasoning. Note: reasoning counts toward Max output tokens.",
    high:   "Longest reasoning. Slowest; reasoning counts toward Max output tokens.",
  }[s.localReasoning ?? ""] + " Models that don't think ignore this; a server that rejects it is retried without it.";
  $("note-display").textContent = cfg.thinkingOff
    ? "Nothing to show while thinking is off."
    : {
        summarized: "Each step's pill shows a readable summary of the model's reasoning.",
        updates:    "Reasoning stays hidden; you see the short notes the model writes between tool calls.",
        omitted:    "Reasoning happens and is billed, but isn't shown. Steps show only “Thought for Xs”.",
      }[cfg.display];
}

function showProvider(provider) {
  overlay.querySelectorAll("[data-provider]").forEach(b =>
    b.setAttribute("aria-checked", String(b.dataset.provider === provider)));
  overlay.querySelectorAll(".provider-fields").forEach(f =>
    f.hidden = f.dataset.for !== provider);
}

function renderHeader(s) {
  const problem = readinessProblem(s);
  $("settings-model-label").textContent = problem ? "Settings" : modelLabel(s);
  $("settings-status-dot").classList.toggle("is-ready", !problem);
  openBtn.title = problem ?? `Running on ${modelLabel(s)}. Click to change.`;
}

function setStatus(text, kind = "") {
  statusEl.textContent = text;
  statusEl.dataset.kind = kind;
}

// ─── Open / close ────────────────────────────────────────────────────────────
let lastFocus = null;

export function openSettings(message) {
  lastFocus = document.activeElement;
  fillForm(getSettings());
  setStatus(message ?? "", message ? "error" : "");
  overlay.hidden = false;
  overlay.classList.remove("is-closing");
  const s = getSettings();
  (s.provider === "claude" && !s.claudeKey ? keyEl : overlay.querySelector('[aria-checked="true"]')).focus();
}

function closeSettings() {
  if (overlay.hidden) return;
  overlay.classList.add("is-closing");
  overlay.addEventListener("animationend", () => {
    overlay.hidden = true;
    overlay.classList.remove("is-closing");
    lastFocus?.focus?.();
  }, { once: true });
}

openBtn.addEventListener("click", () => openSettings());
closeBtn.addEventListener("click", closeSettings);
overlay.addEventListener("click", (e) => { if (e.target === overlay) closeSettings(); });
document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !overlay.hidden) closeSettings(); });

// ─── Edits save immediately ──────────────────────────────────────────────────
overlay.querySelectorAll("[data-provider]").forEach(b => b.addEventListener("click", () => {
  saveSettings({ provider: b.dataset.provider });
  showProvider(b.dataset.provider);
  setStatus("");
}));
keyEl.addEventListener("input",     () => saveSettings({ claudeKey: keyEl.value.trim() }));
modelEl.addEventListener("change",  () => saveSettings({ claudeModel: modelEl.value }));
overlay.querySelectorAll("[data-setting]").forEach(b => b.addEventListener("click", () => {
  if (b.disabled) return;
  saveSettings({ [b.dataset.setting]: b.dataset.value });
}));
maxTokEl.addEventListener("change", () => {
  const n = Math.min(128000, Math.max(256, parseInt(maxTokEl.value, 10) || 64000));
  maxTokEl.value = n;
  saveSettings({ maxTokens: n });
});
tempEl.addEventListener("change", () => {
  const v = tempEl.value.trim();
  const n = v === "" ? null : Math.min(2, Math.max(0, parseFloat(v)));
  tempEl.value = n ?? "";
  saveSettings({ localTemperature: Number.isFinite(n) ? n : null });
});
localMaxEl.addEventListener("change", () => {
  const v = localMaxEl.value.trim();
  const n = v === "" ? null : Math.min(128000, Math.max(256, parseInt(v, 10) || 0));
  localMaxEl.value = n ?? "";
  saveSettings({ localMaxTokens: n });
});
urlEl.addEventListener("change",    () => saveSettings({ localUrl: urlEl.value.trim() || "http://localhost:11434/v1" }));
localEl.addEventListener("input",   () => saveSettings({ localModel: localEl.value.trim() }));

testBtn.addEventListener("click", async () => {
  const s = getSettings();
  if (s.provider === "claude" && !s.claudeKey) { setStatus("Paste an API key first.", "error"); keyEl.focus(); return; }
  setStatus("Testing…");
  testBtn.disabled = true;
  try {
    const result = await testConnection(s);
    if (result.models) {
      modelList.innerHTML = result.models.map(m => `<option value="${m}"></option>`).join("");
      if (!s.localModel && result.models.length) {
        localEl.value = result.models[0];
        saveSettings({ localModel: result.models[0] });
      }
    }
    setStatus(result.message, "ok");
  } catch (err) {
    setStatus(describeError(err), "error");
  } finally {
    testBtn.disabled = false;
  }
});

onSettingsChange(renderHeader);
onSettingsChange(renderModelControls);
renderHeader(getSettings());

window.DocuSettings = { open: openSettings };
