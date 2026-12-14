# DocuBlock

A visual tool for designing AI features as connected blocks of instructions, testing them, and handing them on to whoever builds them. Plain HTML, CSS and JavaScript with no build step and no backend.

Run it locally from this folder with any static server, for example `python3 -m http.server 8000`, then open http://127.0.0.1:8000.

## Where things live

Each file does one job. The comment at the top of each file says what that job is.

**The canvas** (`canvas/`, plain scripts loaded in this order)

| File | Job |
| --- | --- |
| `setup.js` | Block kinds, shared canvas state, small DOM helpers |
| `layout.js` | Where rows and blocks sit; the + buttons and + menu |
| `render.js` | Drawing the canvas and fitting it to the window |
| `blocks.js` | Each block's HTML and controls: tools, inputs, Reference, code-step sample |
| `editing.js` | Typing in blocks, dropping phrase chips, renaming |
| `arrows.js` | Drawing arrows: paths and lanes |
| `contracts.js` | Each arrow's black label, and the panel for changing how it passes information on |
| `connecting.js` | Hovering, selecting, deleting and dragging arrows |
| `zoom.js` | Zoom and pinch |
| `library.js` | The phrase library sidebar |
| `graph.js` | `DocuGraph`: the canvas as data for everything else |
| `storage.js` | Autosave in the browser |
| `exchange.js` | Export menu, and the Pipeline (.txt) export and import |
| `boot.js` | Startup wiring |

**Running a pipeline**

| File | Job |
| --- | --- |
| `engine.js` | Runs the pipeline: order, agent loops, routing, review loops, For each |
| `rules.js` | The fixed text and tool schemas the engine adds around each step, and the For each rules. Shared with the brief and starter code so they can't drift |
| `llm.js` | Calls Claude or a local model, and holds the model settings |
| `tools.js` | Tools the AI can use (calculator, current time, read file, web fetch) |
| `run-controls.js`, `trace.js`, `settings.js` | The run bar, the step-by-step pills under blocks, the Settings panel |

**Test cases and checks**

| File | Job |
| --- | --- |
| `checks.js` | Every check type: its sentence, its blanks, how it's scored, and the sealed-off runner for "Write your own" |
| `cases.js` | Wires up `cases/` and exposes `DocuCases` |
| `cases/store.js` | Cases, checks and results as data |
| `cases/scoring.js` | Scoring checks after a run |
| `cases/run-all.js` | Run all cases |
| `cases/view.js` | Case button, check dots, menus, run-bar summary |
| `cases/events.js` | How those parts announce changes to each other |

**Handing it on**

| File | Job |
| --- | --- |
| `brief.js` | Export → Build brief, plus the open questions |
| `skeleton.js`, `skeleton/` | Export → Starter code: one file per generated file, plus shared helpers |
| `workspace.js` | Export → Workspace (ICM folders), for pipelines |
| `skills.js` | Export → Skills: a skills library as Agent Skills (a `SKILL.md` folder per skill) |
| `zip.js` | Writes .zip files |

**Shared**

| File | Job |
| --- | --- |
| `menu.js` | `DocuMenu`: every dropdown menu |
| `blanks.js` | Highlights phrase blanks that haven't been filled in |
| `util.js` | File names, code fences, reading JSON, downloads |
| `prompt_blocks.json` | The phrase library |
| `styles.css` | All styles. One typeface (Helvetica Neue) |

## How the parts talk

Parts reach each other through a few small interfaces, so one can change without breaking the others:

- **`window.DocuGraph`** (canvas/graph.js): read the blocks and arrows, set input values, show a block's progress.
- **`window.DocuEngine`** and **`docurun` events** (engine.js): start or stop a run, and hear what happens during it.
- **`window.DocuCases`** (cases.js): checks, cases, and their export and import.
- **`window.DocuMenu`** (menu.js): open a menu and fill it with items.
- **`docublock-edited`** and **`docublock-rendered`** events: a block changed, or the canvas was redrawn.

## Common changes

| To… | Edit |
| --- | --- |
| Add or reword a phrase | `prompt_blocks.json` (the docs page lists the counts per category) |
| Add a check type | `checks.js` (sentence, blanks, scoring) and `skeleton/checks-ts.js` (the same check as a test) |
| Change what the engine adds around a step | `rules.js` (the brief and starter code follow automatically) |
| Add a block kind | `KINDS` in `canvas/setup.js`, its body in `canvas/blocks.js`, and how it runs in `engine.js` |
| Change a menu's look or behaviour | `menu.js` (all menus) or the menu's own builder |
| Change a generated starter-code file | the matching file in `skeleton/` |

## Examples

`examples/` holds pipelines to import:

- **Email reader** reads an inbox and writes a digest, with six test cases.
- **Demo video maker** is a skills library (no arrows), modelled on the product-demo-film skill: silent feature films with smooth camera motion and zoom.

Blocks with no arrows between them, at least one starting with a **Description** phrase, are a **skills library**, built like Claude's Agent Skills. A Description says what a block does and when to use it; it's never sent to the block itself (`compileBlockText` in `canvas/graph.js` sets it aside). The engine first chooses the skills a request needs from their Descriptions, in order (`rules.js` → `skillsSystem`), then runs them one at a time. Inputs with no arrows are shared; an arrow from an input to one skill makes it that skill's own file. Export → Skills turns each skill into a `SKILL.md` folder. Routes use the same phrase: the router reads each next block's Description. The test for a library is `isLibrary()` in `canvas/graph.js`.
