// ─── cases/events.js ─── How the parts of test cases tell each other about
// changes without depending on each other: the store, scoring and run-all
// announce; the view listens and repaints.
//
//   "cases"    the list of cases, the active case or the checks changed
//   "results"  check results changed (scored, or out of date)
//   "progress" Run all cases moved on to another case
//   "status"   a line for the run bar: { text, replace }

const listeners = {};

export function on(type, fn) {
  (listeners[type] ??= new Set()).add(fn);
}

export function emit(type, detail) {
  listeners[type]?.forEach(fn => fn(detail));
}
