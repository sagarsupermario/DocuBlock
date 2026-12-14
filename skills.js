// ─── Skills: a skills library as Agent Skills ────────────────────────────────
// Export → Skills (.zip), for a canvas that's a skills library. Each skill
// becomes a folder an agent such as Claude Code loads by itself:
//
//   <name>/SKILL.md                name + description (frontmatter), then the instructions
//   <name>/references/<file>.md    its files: inputs linked to it, and shared Reference inputs
//
// The agent reads every skill's description, chooses the skills a request
// needs, then opens a SKILL.md and only the files it points to. That's the
// same choice DocuBlock's engine makes (rules.js → skillsSystem), so what was
// tested is what ships. https://docs.claude.com/en/docs/agents-and-tools/agent-skills
//
// Built from the same reading of the canvas as the Build brief.

import { briefContext } from "./brief.js";
import { zip } from "./zip.js";
import { slug, projectTitle, download as save } from "./util.js";

const MAX_NAME = 64;            // Agent Skills limits
const MAX_DESCRIPTION = 1024;

export function buildSkills() {
  const ctx = briefContext();
  const names = skillNames(ctx.steps);
  const files = [{ path: "README.md", text: readme(ctx, names) }];
  for (const b of ctx.steps) {
    const refs = referencesFor(b, ctx);
    files.push({ path: `${names[b.id]}/SKILL.md`, text: skillMd(b, names[b.id], refs, ctx) });
    refs.forEach(r => files.push({ path: `${names[b.id]}/${r.path}`, text: r.text }));
  }
  return files;
}

export function download() {
  const folder = slug(projectTitle()) || "skills";
  save(zip(buildSkills().map(f => ({ path: `${folder}/${f.path}`, text: f.text }))), `${folder}-skills.zip`);
}

// Lowercase letters, numbers and hyphens, unique.
function skillNames(steps) {
  const out = {}, used = new Set();
  for (const b of steps) {
    const base = slug(b.title).slice(0, MAX_NAME - 3) || "skill";
    let name = base, n = 2;
    while (used.has(name)) name = `${base}-${n++}`;
    used.add(name);
    out[b.id] = name;
  }
  return out;
}

// A skill's files: the inputs linked to it by an arrow, then the Reference
// inputs linked to no skill, which every skill gets. Per-run inputs that aren't
// linked (the request itself) come from the conversation, not from files.
function referencesFor(b, { inputs, forward }) {
  const linked = (x) => forward.some(e => e.from === x.id);
  const own = inputs.filter(x => forward.some(e => e.from === x.id && e.to === b.id));
  const shared = inputs.filter(x => x.reference && !linked(x));
  const used = new Set();
  return [...own, ...shared].map(x => {
    const base = slug(x.kind === "file" && x.file?.name ? x.file.name.replace(/\.[^.]+$/, "") : x.title) || x.kind;
    let name = base, n = 2;
    while (used.has(name)) name = `${base}-${n++}`;
    used.add(name);
    return { title: x.title, path: `references/${name}.md`, text: value(x) };
  });
}

function value(x) {
  if (x.kind === "url")  return x.url ? `Read this web page: ${x.url}\n` : "TODO: the URL to read.\n";
  if (x.kind === "file") return x.file?.text ? x.file.text : `TODO: the text of ${x.file?.name ?? "the file"}.\n`;
  return x.text ? `${x.text}\n` : "TODO: this input is empty.\n";
}

function skillMd(b, name, refs, { checks }) {
  // Descriptions are plain text in frontmatter: no XML tags, at most 1024 characters.
  const description = (b.description || `TODO: say what ${b.title} does and when to use it.`)
    .replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim().slice(0, MAX_DESCRIPTION);
  const parts = ["---", `name: ${name}`, `description: ${JSON.stringify(description)}`, "---", "", `# ${b.title}`, ""];
  if (b.kind === "step") {
    parts.push("Do this with code, not by writing an answer:", "",
      b.contract || "TODO: describe what this step takes in, what it gives back, and when it fails.");
  } else {
    parts.push(b.system || "TODO: this skill has no instructions yet.");
    if (b.tools?.length) parts.push("", `Tools it may use: ${b.tools.join(", ")}${b.requireTool ? ". Use at least one before answering." : "."}`);
  }
  if (refs.length) parts.push("", "## Files", "Read these when you need them:",
    ...refs.map(r => `- [${r.title}](${r.path})`));
  const list = checks[b.id] ?? [];
  const describe = window.DocuCases?.describeCheck ?? (l => l);
  if (list.length) parts.push("", "## Before you finish", "Check that your result meets every one of these:",
    ...list.map(l => `- ${describe(l)}`));
  return parts.join("\n") + "\n";
}

function readme({ steps }, names) {
  return [
    `# ${projectTitle()}`, "",
    `${steps.length} Agent Skills exported from DocuBlock. Each folder is one skill: its \`SKILL.md\` holds a name and description, then the instructions, and \`references/\` holds its files.`, "",
    "## Install",
    "Copy the skill folders into `.claude/skills/` in a project, or `~/.claude/skills/` for every project. Claude reads each description and uses the skills a request needs.", "",
    "## Skills",
    ...steps.map(b => `- \`${names[b.id]}/\`: ${b.title}`), "",
  ].join("\n");
}

window.DocuSkills = { build: buildSkills, download };
