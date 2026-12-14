// ─── Rules: what DocuBlock does around every step ────────────────────────────
// The text the engine adds to each step's message, the decision prompts and
// tool schemas for routing and review, and how "For each" splits and combines.
// Fixed and side-effect free, so the engine runs by them and the Build brief
// and starter code write them down without depending on the engine itself.

import { unfence, parseJson } from "./util.js";

export const MAX_TURNS = 12;
export const MAX_ITEMS = 25;   // "For each" runs at most this many items, to keep test runs affordable

// ─── What the engine adds around each block's own text ───────────────────────
// Kept in one place so the Build brief (brief.js) writes down exactly what runs.
export const xmlAttr = (s) => String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

export const RUNTIME = {
  maxTurns: MAX_TURNS,
  maxItems: MAX_ITEMS,
  requireToolNote: "Before giving your final answer, use at least one of your tools.",
  requireToolNudge: "Use at least one of your tools before giving your final answer.",
  finalPassNote: "This is the final pass. Output the final version now, and record anything still unresolved in it rather than sending it back.",
  emptyMessage: "Carry out your instructions.",
  input:    (source, text) => `<input source="${xmlAttr(source)}">\n${text}\n</input>`,
  item:     (source, n, total, text) => `<item source="${xmlAttr(source)}" n="${n}" of="${total}">\n${text}\n</item>`,
  document: (source, name, text) => `<document source="${xmlAttr(source)}" name="${xmlAttr(name)}">\n${text}\n</document>`,
  previous: (text) => `<previous_attempt>\n${text}\n</previous_attempt>`,
  feedback: (from, text) => `<reviewer_feedback source="${xmlAttr(from)}">\n${text}\n</reviewer_feedback>`,

  routerSystem: "You are the router in a multi-step pipeline. Read one step's output and choose the single next step that should handle it.",
  routerUser: (output, routes) => `<content>\n${output}\n</content>\n\n<routes>\n${routes.map(r => `<route name="${xmlAttr(r.name)}">${r.description}</route>`).join("\n")}\n</routes>\n\nChoose exactly one route. Call choose_route with its name and a one-sentence reason. If you can't call tools, reply with only JSON: {"route": "...", "reason": "..."}`,
  routeTool: (names) => ({
    name: "choose_route",
    description: "Choose which next step handles this content.",
    input_schema: {
      type: "object",
      properties: { route: { type: "string", enum: names }, reason: { type: "string" } },
      required: ["route", "reason"],
      additionalProperties: false,
    },
  }),

  // A skills library (no arrows between blocks): one call picks the skills a
  // request needs, in order, from each block's Description, the way Claude
  // picks skills by their descriptions.
  skillsSystem: "You are the agent in a workspace of skills. Read the request and the inputs, then choose the skills this request needs, in the order to use them. Choose only the skills that are needed.",
  skillsUser: (inputs, skills) => `${inputs}\n\n<skills>\n${skills.map(s => `<skill name="${xmlAttr(s.name)}">${s.description}</skill>`).join("\n")}\n</skills>\n\nChoose the skills this request needs, in order. Call choose_skills with their names and a one-sentence reason. If you can't call tools, reply with only JSON: {"skills": ["..."], "reason": "..."}`,
  skillsTool: (names) => ({
    name: "choose_skills",
    description: "Choose the skills to use for this request, in order.",
    input_schema: {
      type: "object",
      properties: { skills: { type: "array", items: { type: "string", enum: names }, minItems: 1 }, reason: { type: "string" } },
      required: ["skills", "reason"],
      additionalProperties: false,
    },
  }),

  reviewSystem: "You turn a reviewer's written review into a decision: approve the work, or send it back for revision with concrete feedback.",
  reviewUser: (reviewer, review, pass, max) => `<review source="${xmlAttr(reviewer)}">\n${review}\n</review>\n\nThis is pass ${pass} of at most ${max}. Based on the review, should the work be approved, or revised? Call review_decision. If revising, give specific, actionable feedback for the next attempt. If you can't call tools, reply with only JSON: {"verdict": "approve" | "revise", "feedback": "..."}`,
  reviewTool: {
    name: "review_decision",
    description: "Approve the work, or send it back with feedback.",
    input_schema: {
      type: "object",
      properties: { verdict: { type: "string", enum: ["approve", "revise"] }, feedback: { type: "string" } },
      required: ["verdict", "feedback"],
      additionalProperties: false,
    },
  },
};


// ─── For each ────────────────────────────────────────────────────────────────
// Items are a JSON list (or the first list inside a JSON object), <item> tags,
// or failing both, one item per non-empty line with any bullet removed.
export function splitItems(raw) {
  const text = unfence(raw);
  if (!text) return [];
  const json = parseJson(text);
  const list = Array.isArray(json) ? json : json && typeof json === "object" ? Object.values(json).find(Array.isArray) : null;
  if (list) return list.map(x => typeof x === "string" ? x : JSON.stringify(x, null, 2));
  const tagged = [...text.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/g)].map(m => m[1].trim()).filter(Boolean);
  if (tagged.length) return tagged;
  return text.split("\n").map(l => l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").trim()).filter(Boolean);
}

// Results from every item, combined: a JSON list when each one is JSON,
// otherwise numbered <result> tags the next block can tell apart.
export function combineOutputs(outputs) {
  const parsed = outputs.map(o => parseJson(unfence(o)));
  if (parsed.every(p => p !== undefined)) return JSON.stringify(parsed, null, 2);
  return outputs.map((o, i) => `<result item="${i + 1}">\n${o}\n</result>`).join("\n\n");
}
