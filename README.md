![fis](banner.png)

# finitesim

A browser app for building and simulating finite automata (DFAs and NFAs), with basic PDA editing. Written in TypeScript, bundled with esbuild, no runtime dependencies.

## Features

- **Tabs** for multiple automata, reorderable by dragging and saved in the browser (localStorage).
- **Canvas** with zoom and pan (with limits), draggable states, and arrows that follow.
- **Custom alphabet** (defaults to `0,1`).
- **Right-click menus**: add a state, toggle accepting, add a transition (click the target state, then enter the symbol; leave empty for ε), delete.
- **Live tags**: DFA / NFA and Complete / Incomplete.
- **Organize**: force-directed layout plus horizontal leveling.
- **Canvas settings**: highlight reachable dead states, list missing DFA symbols above each state, and annotate/outline NFA ε-closures.
- **Testing area**:
    - run a string step by step (animated) or instantly
    - pause, resume, and rewind animated runs
    - run newline-separated batch tests without animation and highlight untested states/transitions until reset (`Insert ε` enters an empty-string case)
    - generate random accepted strings
    - show the regular grammar and a regex for the language
- **Transition table**: add states, edit/paste tab-separated transitions, mark accepting states with `*` in a sequential state column, and right-click state labels to toggle accepting; empty DFA cells highlight missing transitions.
- **Pushdown automata**: set separate input and stack alphabets and optionally an initial stack symbol; edit transitions that read an input symbol, optionally pop a stack symbol, and push a string. ε is supported in all three positions. PDA edges show `input, pop → push`; the badge identifies deterministic and nondeterministic PDAs. PDA simulation is not included.
- **Compare automata**: compare languages across tabs and step through both runs of a shortest counterexample.
- **Transformations**: animate NFA-to-DFA subset construction with optional detailed steps, make complete (trap state), minimize DFA.
- **Create from** a regular expression or a regular grammar (non-regular grammars are rejected with an explanation).
- **Import/Export**: save images as PNG or optionally SVG (including per-step and all-step exports), export/import/copy/paste JSON.

## Layout

```
index.html, style.css   page and styles
src/index.ts, app.ts    entry point and manager setup
src/constants.ts        shared constants
src/dom.ts              DOM helpers
src/automaton/          model (classification, simulation, complete/minimize), compare (language equivalence),
                        convert (regex/grammar to automaton), analysis (regex/grammar out, random strings),
                        layout, serialize (JSON)
src/canvas/             FsmCanvas (pointer/view controller), geometry (edge layout), CanvasRenderer (canvas drawing),
                        SvgRenderer (vector export), types (shared canvas/render contracts)
src/contextmenu/        right-click menu contents
src/keybinds/           keyboard shortcuts (history, view)
src/managers/           Sandbox (state, tabs, transformations), Comparison (language comparison and traces),
                        History (undo/redo), Testing (simulation), IO (import/export/images), Storage, Modal,
                        Menu, Keybinds, Tabs
```

## Syntax

**Regex**: `|` `*` `+` `?` `( )` `[a-z]` `.` `{n,m}` `ε` `∅`, `\` escapes. The alphabet is inferred from the literals.

**Grammar**: one rule per line using `->`, `→`, `::=` or `=`, alternatives separated by `|`. Uppercase letter plus digits is a nonterminal; `ε`, `λ`, `eps` or `epsilon` is empty. An optional `Start: X` line sets the start symbol. Right-linear or left-linear grammars are accepted, but not mixed.

