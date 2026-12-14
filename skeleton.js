// ─── Starter code: the pipeline as a runnable TypeScript project ─────────────
// Export → Starter code (.zip). The project runs the pipeline with the
// Anthropic SDK exactly as DocuBlock does: same prompts, same message tags,
// same routing and review calls, same "for each". Code steps become stub
// functions to fill in; test cases and checks become tests.
//
// Everything DocuBlock's engine adds around a step is taken from RUNTIME
// (rules.js), so the generated code can't drift from
// what was tested on the canvas.

import { buildBrief } from "./brief.js";
import { zip } from "./zip.js";
import { slug, projectTitle, download as save } from "./util.js";
import { uniqueIdents } from "./skeleton/helpers.js";
import { pipelineTs, promptsTs, shapesTs, codeStepTs } from "./skeleton/pipeline-ts.js";
import { runtimeTs } from "./skeleton/runtime-ts.js";
import { toolsTs } from "./skeleton/tools-ts.js";
import { casesTs, checksTs, codeChecksTs } from "./skeleton/checks-ts.js";
import { readme, packageJson, TSCONFIG, MAIN_TS, TEST_TS } from "./skeleton/project-files.js";

export function buildSkeleton() {
  const graph   = window.DocuGraph.snapshot();
  const blocks  = [...graph.blocks].sort((a, b) => a.row - b.row || a.slot - b.slot);
  const byId    = Object.fromEntries(blocks.map(b => [b.id, b]));
  const arrows  = graph.edges.filter(e => !e.back && byId[e.from] && byId[e.to]);
  const loops   = graph.edges.filter(e => e.back && byId[e.from] && byId[e.to]);
  const project = projectTitle();
  const names   = uniqueIdents(blocks);
  const ctx     = { blocks, byId, arrows, loops, names, project, library: !!graph.library };

  const codeSteps = blocks.filter(b => b.kind === "step");
  return [
    { path: "README.md",        text: readme(ctx) },
    { path: "BUILD_BRIEF.md",   text: buildBrief() },
    { path: "package.json",     text: packageJson(project) },
    { path: "tsconfig.json",    text: TSCONFIG },
    { path: ".gitignore",       text: "node_modules/\n.env\n" },
    { path: "pipeline.ts",      text: pipelineTs(ctx) },
    { path: "prompts.ts",       text: promptsTs(ctx) },
    { path: "shapes.ts",        text: shapesTs(ctx) },
    ...codeSteps.map(b => ({ path: `steps/${slug(b.title) || names[b.id]}.ts`, text: codeStepTs(b, ctx) })),
    { path: "runtime.ts",       text: runtimeTs() },
    { path: "tools.ts",         text: toolsTs(ctx) },
    { path: "cases.ts",         text: casesTs(ctx) },
    { path: "checks.ts",        text: checksTs(ctx) },
    { path: "code-checks.ts",   text: codeChecksTs(ctx) },
    { path: "main.ts",          text: MAIN_TS },
    { path: "pipeline.test.ts", text: TEST_TS },
  ];
}

export function download() {
  const folder = slug(projectTitle()) || "pipeline";
  save(zip(buildSkeleton().map(f => ({ path: `${folder}/${f.path}`, text: f.text }))), `${folder}.zip`);
}

window.DocuSkeleton = { build: buildSkeleton, download };
