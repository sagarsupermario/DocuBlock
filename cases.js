// ─── Test cases and checks ───────────────────────────────────────────────────
// A case is a named set of values for the input blocks. A check says what a
// good result from one prompt block looks like. After every finished run the
// active case's checks are scored, and each checked block shows one dot per
// case. "Run all cases" runs the pipeline once per case.
//
//   cases/store.js    cases, checks and results as data, saved and exported
//   cases/scoring.js  scoring checks against a finished run
//   cases/run-all.js  running every case in turn
//   cases/view.js     the case button, dots, menus and run-bar summary
//   cases/events.js   how they announce changes to each other
//
// This file wires them up and gives the rest of DocuBlock one interface,
// window.DocuCases, used by export and import, the Build brief, the starter
// code and the workspace.

import { describeCheck, parseCheck } from "./checks.js";
import { checkLines, cases, activeId, exportText, parseExport, replace, plainText } from "./cases/store.js";
import { paintAll } from "./cases/view.js";

window.DocuCases = {
  checkLines,
  list: () => cases().map(c => ({ name: c.name, inputs: { ...c.inputs }, active: c.id === activeId() })),
  describeCheck, parseCheck, plainText, exportText, parseExport, replace,
};

paintAll();
