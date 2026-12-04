# finitesim

A browser app for building and simulating finite automata (DFAs and NFAs). Written in TypeScript, bundled with esbuild, no runtime dependencies.

## Features

- **Tabs** for multiple automata, all saved in the browser (localStorage).
- **Canvas** with zoom and pan (with limits), draggable states, and arrows that follow.
- **Custom alphabet** (defaults to `0,1`).
- **Right-click menus**: add a state, toggle accepting, add a transition (click the target state, then enter the symbol; leave empty for ε), delete.
- **Live tags**: DFA / NFA and Complete / Incomplete.
- **Organize**: force-directed layout plus horizontal leveling.
- **Testing area**:
    - run a string step by step (animated) or instantly
    - generate random accepted strings
    - show the regular grammar and a regex for the language
- **Transformations**: convert NFA to DFA, make complete (trap state), minimize DFA.
- **Create from** a regular expression or a regular grammar (non-regular grammars are rejected with an explanation).
- **Import/Export**: save image (also per step), export/import/copy/paste JSON.

## Layout

```
index.html, style.css   page and styles
src/app.ts              UI wiring (tabs, menus, simulation, import/export)
src/canvas.ts           canvas rendering and pointer handling
src/model.ts            automaton model, classification, simulation, complete/minimize
src/convert.ts          regex and grammar to automaton
src/analysis.ts         automaton to regex/grammar, random accepted strings
src/layout.ts           force-directed layout
src/serialize.ts        JSON schema and import
src/storage.ts          localStorage persistence
src/ui.ts               menu and dialog helpers
```

## Syntax

**Regex**: `|` `*` `+` `?` `( )` `[a-z]` `.` `{n,m}` `ε` `∅`, `\` escapes. The alphabet is inferred from the literals.

**Grammar**: one rule per line using `->`, `→`, `::=` or `=`, alternatives separated by `|`. Uppercase letter plus digits is a nonterminal; `ε`, `λ`, `eps` or `epsilon` is empty. An optional `Start: X` line sets the start symbol. Right-linear or left-linear grammars are accepted, but not mixed.

