// ─── DocuLLM: model adapters + settings ─────────────────────────────────────
// One interface over two providers so the run engine never cares which is on:
//   DocuLLM.runTurn({ system, messages, tools, signal, onEvent }) → { content, stopReason, usage, toolsUnsupported }
// Messages and returned content use the Anthropic block shapes (text, image,
// document, thinking, tool_use, tool_result); the local adapter translates.

import Anthropic, {
  APIUserAbortError, AuthenticationError, PermissionDeniedError, NotFoundError,
  RateLimitError, BadRequestError, APIConnectionError, APIError,
} from "./vendor/anthropic-sdk.mjs";

const STORAGE_KEY = "docublock.settings";

// What each model accepts. thinkingOff: the request shape that turns thinking
// off (null = this model always thinks). updates: can return progress notes
// between tool calls instead of full reasoning.
export const CLAUDE_MODELS = [
  { id: "claude-opus-5-5",   label: "Claude Opus 5.5",   inPerM: 4.00, outPerM: 20.00, fallbacks: true,
    thinkingOff: null,                        updates: true  },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5", inPerM: 2.00, outPerM: 10.00, fallbacks: true,
    thinkingOff: { type: "between_tools" },   updates: true  },
  { id: "claude-haiku-5-5",  label: "Claude Haiku 5.5",  inPerM: 0.10, outPerM: 0.50,  fallbacks: false,
    thinkingOff: { type: "disabled" },        updates: false },
];

export const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
// Turning thinking off is only accepted at these efforts.
export const EFFORTS_WITHOUT_THINKING = ["low", "medium", "high"];

const DEFAULTS = {
  provider:      "claude",
  claudeKey:     "",
  claudeModel:   "claude-opus-5-5",
  effort:        "medium",
  thinking:      "adaptive",     // "adaptive" | "off"
  display:       "summarized",   // "summarized" | "updates" | "omitted"
  maxTokens:     64000,
  localUrl:      "http://localhost:11434/v1",
  localModel:    "",
  localReasoning: "",            // "" (model default) | "off" | "low" | "medium" | "high"
  localTemperature: null,        // null = model default
  localMaxTokens:   null,
};

// ─── Settings ────────────────────────────────────────────────────────────────
let settings = loadSettings();
const listeners = new Set();

function loadSettings() {
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}") ?? {}; } catch { /* storage blocked */ }
  // Earlier versions had a single "show reasoning" checkbox.
  if (saved.display === undefined && saved.showThinking !== undefined) saved.display = saved.showThinking ? "summarized" : "omitted";
  delete saved.showThinking;
  return { ...DEFAULTS, ...saved };
}

// The thinking/effort/display combination actually sent, after applying what
// this model accepts. The Settings panel shows the same constraints.
export function effectiveClaudeConfig(s = settings) {
  const m = claudeModelInfo(s.claudeModel);
  const thinkingOff = s.thinking === "off" && !!m.thinkingOff;
  const effort = thinkingOff && !EFFORTS_WITHOUT_THINKING.includes(s.effort) ? "high" : s.effort;
  const display = s.display === "updates" && !m.updates ? "summarized" : s.display;
  return { model: m, thinkingOff, effort, display, maxTokens: clampTokens(s.maxTokens, 64000) };
}

function clampTokens(v, fallback) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(128000, Math.max(256, n)) : fallback;
}

export function getSettings() { return { ...settings }; }

export function saveSettings(patch) {
  settings = { ...settings, ...patch };
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(settings)); } catch { /* storage blocked: keep in memory */ }
  listeners.forEach(fn => fn(getSettings()));
  window.dispatchEvent(new Event("docullm-settings"));
}

export function onSettingsChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }

export function claudeModelInfo(id = settings.claudeModel) {
  return CLAUDE_MODELS.find(m => m.id === id) ?? CLAUDE_MODELS[0];
}

export function modelLabel(s = settings) {
  if (s.provider === "claude") return claudeModelInfo(s.claudeModel).label;
  return s.localModel ? `Local · ${s.localModel}` : "Local · no model";
}

// Returns a reason string when a run can't start, else null.
export function readinessProblem(s = settings) {
  if (s.provider === "claude" && !s.claudeKey.trim()) return "Add your Claude API key in Settings.";
  if (s.provider === "local" && !s.localModel.trim()) return "Choose a local model in Settings.";
  return null;
}

export function costFor(usage, s = settings) {
  if (s.provider !== "claude" || !usage) return 0;
  const m = claudeModelInfo(s.claudeModel);
  return (usage.input * m.inPerM + usage.output * m.outPerM) / 1e6;
}

// Plain-language error text for pills; never hides the underlying message.
export function describeError(err) {
  if (err instanceof APIUserAbortError || err?.name === "AbortError") return "Stopped.";
  if (err instanceof AuthenticationError)   return "Claude rejected the API key. Check it in Settings.";
  if (err instanceof PermissionDeniedError) return `This key can't use that model: ${err.message}`;
  if (err instanceof NotFoundError)         return `Model not found: ${err.message}`;
  if (err instanceof RateLimitError)        return "Rate limited by Claude. Wait a moment, then press Step or Run to retry.";
  if (err instanceof BadRequestError)       return `Claude rejected the request: ${err.message}`;
  if (err instanceof APIConnectionError)    return "Couldn't reach Claude. Check your connection.";
  if (err instanceof APIError)              return `Claude error ${err.status ?? ""}: ${err.message}`;
  return err?.message || String(err);
}

// ─── Connection test (no tokens spent) ───────────────────────────────────────
export async function testConnection(s = settings) {
  if (s.provider === "claude") {
    const client = claudeClient(s);
    await client.models.retrieve(s.claudeModel);
    return { ok: true, message: `Connected to ${claudeModelInfo(s.claudeModel).label}.` };
  }
  const models = await listLocalModels(s.localUrl);
  if (!models.length) return { ok: true, message: "Connected, but no models are installed.", models };
  return { ok: true, message: `Connected. ${models.length} model${models.length === 1 ? "" : "s"} found.`, models };
}

export async function listLocalModels(baseUrl = settings.localUrl) {
  let res;
  try {
    res = await fetch(`${trimSlash(baseUrl)}/models`);
  } catch {
    throw new Error(`Couldn't reach ${baseUrl}. Is the local server running? For Ollama, start it with OLLAMA_ORIGINS="*" so the browser is allowed to connect.`);
  }
  if (!res.ok) throw new Error(`Local server answered ${res.status} at ${baseUrl}/models.`);
  const data = await res.json();
  return (data.data ?? data.models ?? []).map(m => m.id ?? m.name).filter(Boolean);
}

// ─── Unified turn ────────────────────────────────────────────────────────────
// onEvent receives: {type:"thinking", text} | {type:"text", text} |
//                   {type:"tool_input", id, name} | {type:"server_tool", name, input} |
//                   {type:"server_tool_result", name, content} | {type:"fallback", from, to}
export function runTurn(opts) {
  return settings.provider === "claude" ? claudeTurn(opts) : localTurn(opts);
}

// ─── Claude ──────────────────────────────────────────────────────────────────
function claudeClient(s = settings) {
  return new Anthropic({ apiKey: s.claudeKey.trim(), dangerouslyAllowBrowser: true });
}

async function claudeTurn({ system, messages, tools = [], serverTools = [], signal, onEvent = () => {} }) {
  const s = settings;
  const cfg = effectiveClaudeConfig(s);
  const model = cfg.model;
  const params = {
    model: model.id,
    max_tokens: cfg.maxTokens,
    system,
    messages,
    thinking: cfg.thinkingOff ? model.thinkingOff : { type: "adaptive", display: cfg.display },
    output_config: { effort: cfg.effort },
  };
  const betas = [];
  if (!cfg.thinkingOff && cfg.display === "updates") betas.push("thinking-display-updates-2026-08-18");
  const allTools = [
    ...tools.map(t => ({ ...t, eager_input_streaming: true })),
    ...serverTools,
  ];
  if (allTools.length) params.tools = allTools;
  if (model.fallbacks) {
    betas.push("server-side-fallback-2026-07-01");
    params.fallbacks = "default";
  }
  if (betas.length) params.betas = betas;

  const client = claudeClient(s);
  const stream = client.beta.messages.stream(params, { signal });

  const blockTypes = {};
  for await (const ev of stream) {
    if (ev.type === "content_block_start") {
      const b = ev.content_block;
      blockTypes[ev.index] = b.type;
      if (b.type === "tool_use")        onEvent({ type: "tool_input", id: b.id, name: b.name });
      if (b.type === "server_tool_use") onEvent({ type: "server_tool", name: b.name, input: b.input });
      if (b.type === "web_fetch_tool_result") onEvent({ type: "server_tool_result", name: "web_fetch", content: b.content });
      if (b.type === "fallback")        onEvent({ type: "fallback", from: b.from?.model, to: b.to?.model });
    } else if (ev.type === "content_block_delta") {
      if (ev.delta.type === "thinking_delta") onEvent({ type: "thinking", text: ev.delta.thinking });
      if (ev.delta.type === "text_delta")     onEvent({ type: "text", text: ev.delta.text });
    }
  }

  const msg = await stream.finalMessage();
  return {
    content: msg.content,
    stopReason: msg.stop_reason,
    stopDetails: msg.stop_details ?? null,
    usage: { input: msg.usage.input_tokens + (msg.usage.cache_read_input_tokens ?? 0) + (msg.usage.cache_creation_input_tokens ?? 0),
             output: msg.usage.output_tokens },
    toolsUnsupported: false,
  };
}

// ─── Local (OpenAI-compatible: Ollama, LM Studio, llama.cpp) ─────────────────
async function localTurn({ system, messages, tools = [], signal, onEvent = () => {} }) {
  const s = settings;
  const body = {
    model: s.localModel,
    stream: true,
    stream_options: { include_usage: true },
    messages: toOpenAIMessages(system, messages),
  };
  // Only sent when set, so each model's own defaults apply otherwise.
  // "none" is how OpenAI-compatible servers (Ollama included) turn thinking off.
  if (s.localReasoning) body.reasoning_effort = s.localReasoning === "off" ? "none" : s.localReasoning;
  if (s.localTemperature !== null && s.localTemperature !== "" && Number.isFinite(+s.localTemperature)) body.temperature = +s.localTemperature;
  if (s.localMaxTokens) body.max_tokens = clampTokens(s.localMaxTokens, undefined);
  if (tools.length) {
    body.tools = tools.map(t => ({
      type: "function",
      function: { name: t.name, description: t.description, parameters: t.input_schema },
    }));
  }

  let res = await postLocal(s.localUrl, body, signal);
  let toolsUnsupported = false, reasoningUnsupported = false;
  // A server that rejects the reasoning setting: retry with the model's default and say so.
  if (!res.ok && res.status === 400 && body.reasoning_effort) {
    delete body.reasoning_effort;
    reasoningUnsupported = true;
    res = await postLocal(s.localUrl, body, signal);
  }
  // Many small local models reject tools outright; retry plainly and say so.
  if (!res.ok && res.status === 400 && body.tools) {
    delete body.tools;
    toolsUnsupported = true;
    res = await postLocal(s.localUrl, body, signal);
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    throw new Error(`Local model error ${res.status}: ${extractErrorText(detail)}`);
  }

  const out = { thinking: "", text: "", toolCalls: [], finish: null, usage: null };
  const think = thinkTagSplitter(
    t => { out.thinking += t; onEvent({ type: "thinking", text: t }); },
    t => { out.text += t;     onEvent({ type: "text", text: t }); },
  );

  for await (const chunk of sseJson(res.body)) {
    if (chunk.usage) out.usage = chunk.usage;
    const choice = chunk.choices?.[0];
    if (!choice) continue;
    const d = choice.delta ?? {};
    const reasoning = d.reasoning_content ?? d.reasoning;
    if (reasoning) { out.thinking += reasoning; onEvent({ type: "thinking", text: reasoning }); }
    if (d.content) think.push(d.content);
    for (const tc of d.tool_calls ?? []) {
      const slot = out.toolCalls[tc.index ?? 0] ??= { id: tc.id, name: "", args: "" };
      if (tc.id) slot.id = tc.id;
      if (tc.function?.name) {
        slot.name += tc.function.name;
        onEvent({ type: "tool_input", id: slot.id, name: slot.name });
      }
      if (tc.function?.arguments) slot.args += tc.function.arguments;
    }
    if (choice.finish_reason) out.finish = choice.finish_reason;
  }
  think.flush();

  const content = [];
  if (out.thinking) content.push({ type: "thinking", thinking: out.thinking });
  if (out.text)     content.push({ type: "text", text: out.text });
  out.toolCalls.filter(Boolean).forEach((tc, i) => {
    let input = {};
    try { input = tc.args ? JSON.parse(tc.args) : {}; } catch { input = { __invalid_json: tc.args }; }
    content.push({ type: "tool_use", id: tc.id || `call_${i}_${Date.now()}`, name: tc.name, input });
  });

  const hasTools = content.some(b => b.type === "tool_use");
  return {
    content,
    stopReason: hasTools ? "tool_use" : out.finish === "length" ? "max_tokens" : "end_turn",
    stopDetails: null,
    usage: { input: out.usage?.prompt_tokens ?? 0, output: out.usage?.completion_tokens ?? 0 },
    toolsUnsupported,
    reasoningUnsupported,
  };
}

function postLocal(baseUrl, body, signal) {
  return fetch(`${trimSlash(baseUrl)}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  }).catch(err => {
    if (err.name === "AbortError") throw err;
    throw new Error(`Couldn't reach the local model at ${baseUrl}. Is it running, and does it allow browser requests (Ollama: OLLAMA_ORIGINS="*")?`);
  });
}

function toOpenAIMessages(system, messages) {
  const out = [];
  if (system) out.push({ role: "system", content: system });
  for (const m of messages) {
    const blocks = typeof m.content === "string" ? [{ type: "text", text: m.content }] : m.content;
    if (m.role === "assistant") {
      const text = blocks.filter(b => b.type === "text").map(b => b.text).join("");
      const calls = blocks.filter(b => b.type === "tool_use").map(b => ({
        id: b.id, type: "function", function: { name: b.name, arguments: JSON.stringify(b.input) },
      }));
      out.push({ role: "assistant", content: text || null, ...(calls.length ? { tool_calls: calls } : {}) });
      continue;
    }
    const results = blocks.filter(b => b.type === "tool_result");
    for (const r of results) {
      out.push({ role: "tool", tool_call_id: r.tool_use_id, content: typeof r.content === "string" ? r.content : JSON.stringify(r.content) });
    }
    const parts = [];
    for (const b of blocks) {
      if (b.type === "text") parts.push({ type: "text", text: b.text });
      if (b.type === "image" && b.source?.type === "base64") {
        parts.push({ type: "image_url", image_url: { url: `data:${b.source.media_type};base64,${b.source.data}` } });
      }
    }
    if (parts.length) out.push({ role: "user", content: parts.every(p => p.type === "text") ? parts.map(p => p.text).join("\n\n") : parts });
  }
  return out;
}

// Splits streamed content on <think>…</think> (DeepSeek-R1, Qwen and others
// put reasoning inline). Holds back a partial tag across chunk boundaries.
function thinkTagSplitter(onThink, onText) {
  let buf = "", inThink = false;
  const emit = (t) => t && (inThink ? onThink(t) : onText(t));
  return {
    push(chunk) {
      buf += chunk;
      for (;;) {
        const tag = inThink ? "</think>" : "<think>";
        const i = buf.indexOf(tag);
        if (i !== -1) {
          emit(buf.slice(0, i));
          buf = buf.slice(i + tag.length);
          inThink = !inThink;
          continue;
        }
        let keep = 0;
        for (let k = Math.min(tag.length - 1, buf.length); k > 0; k--) {
          if (tag.startsWith(buf.slice(-k))) { keep = k; break; }
        }
        emit(buf.slice(0, buf.length - keep));
        buf = buf.slice(buf.length - keep);
        return;
      }
    },
    flush() { emit(buf); buf = ""; },
  };
}

async function* sseJson(body) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf("\n")) !== -1) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (data === "[DONE]") return;
      try { yield JSON.parse(data); } catch { /* skip keep-alives / partial junk */ }
    }
  }
}

function extractErrorText(raw) {
  try { const j = JSON.parse(raw); return j.error?.message ?? j.error ?? raw; } catch { return raw || "no details"; }
}

const trimSlash = (u) => u.replace(/\/+$/, "");

// Expose to the classic scripts (canvas/*.js) and announce readiness.
window.DocuLLM = {
  CLAUDE_MODELS, EFFORTS, EFFORTS_WITHOUT_THINKING, effectiveClaudeConfig, getSettings, saveSettings, onSettingsChange, claudeModelInfo, modelLabel,
  readinessProblem, costFor, describeError, testConnection, listLocalModels, runTurn,
};
window.dispatchEvent(new Event("docullm-ready"));
