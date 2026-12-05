import { addState, classify, EPSILON, getState, type Automaton, type State } from "../automaton/model";
import { $ } from "../dom";
import { MenuManager } from "./MenuManager";
import { PdaTransitionEditor } from "./PdaTransitionEditor";
import { SandboxManager } from "./SandboxManager";

type ParsedTargets = { targets: string[] } | { error: string };
type TransitionEdit = { from: string; symbol: string; targets: string[] };
type PastedEdits = { edits: TransitionEdit[]; acceptingStates?: State[]; createdStates?: State[] } | { error: string };

const STATE_ID_PATTERN = /\b[a-z][0-9]+\b/;

export class TransitionTableManager {
    static #failure: { states: Set<string>; symbol: string | null } | null = null;

    static highlightEdges(edges: Set<string>, symbol: string) {
        this.clearHighlight();

        const panel = $("table-panel");
        if (panel.hidden || edges.size === 0) return;

        const sources = new Set([...edges].map((edge) => edge.split("\u0000")[0]));
        const inputs = panel.querySelectorAll<HTMLInputElement>(".transition-table input[data-from]");
        inputs.forEach((input) => {
            if (sources.has(input.dataset.from ?? "") && input.dataset.symbol === symbol) {
                input.parentElement?.classList.add("active-transition");
            }
        });
    }

    static highlightFailure(states: Set<string>, symbol: string | null) {
        this.clearHighlight();
        this.#failure = { states: new Set(states), symbol };
        this.#applyFailureHighlight();
    }

    static clearHighlight() {
        $("transition-table-container")
            .querySelectorAll(".active-transition, .failed-transition, .failed-state")
            .forEach((element) => {
                element.classList.remove("active-transition", "failed-transition", "failed-state");
            });
        this.#failure = null;
    }

    static #clearActiveTransition() {
        $("transition-table-container")
            .querySelectorAll(".active-transition")
            .forEach((cell) => cell.classList.remove("active-transition"));
    }

    static #applyFailureHighlight() {
        const panel = $("table-panel");
        if (panel.hidden || !this.#failure) return;

        const { states, symbol } = this.#failure;
        const inputs = panel.querySelectorAll<HTMLInputElement>(".transition-table input[data-from]");
        inputs.forEach((input) => {
            if (!states.has(input.dataset.from ?? "")) return;
            if (symbol === null) input.closest("tr")?.classList.add("failed-state");
            else if (input.dataset.symbol === symbol) input.parentElement?.classList.add("failed-transition");
        });
    }

    static #parseTargets(automaton: Automaton, raw: string): ParsedTargets {
        const value = raw.trim();
        const names = value ? value.split(",").map((target) => target.trim()) : [];
        if (names.some((target) => !target)) {
            return { error: "Separate target state IDs with commas; remove extra commas." };
        }

        const resolved = names.map((name) => this.#resolveState(automaton, name));
        const unknown = names.filter((_, index) => !resolved[index]);
        if (unknown.length) {
            return { error: `Unknown target state${unknown.length > 1 ? "s" : ""}: ${unknown.join(", ")}` };
        }

        return { targets: [...new Set(resolved.map((state) => state!.id))] };
    }

    static #stateOrdinal(raw: string): number | null {
        const value = raw
            .replace(/^\uFEFF/, "")
            .replace(/`/g, "")
            .replace(/^\*+|\*+$/g, "")
            .trim();
        const parenthesized = /\(\s*(\d+)\s*\)\s*$/.exec(value);
        if (parenthesized) return Number(parenthesized[1]);
        if (/^\d+$/.test(value)) return Number(value);

        const stateId = STATE_ID_PATTERN.exec(value.toLowerCase())?.[0];
        const ordinal = stateId ? /\d+$/.exec(stateId)?.[0] : undefined;
        return ordinal === undefined ? null : Number(ordinal);
    }

    static #hasAcceptingMarker(raw: string): boolean {
        const value = raw
            .replace(/^\uFEFF/, "")
            .replace(/`/g, "")
            .trim()
            .replace(/^(?:→|->)\s*/, "")
            .trim()
            .toLowerCase();
        const leadingMarker = /^\*(?!\*)\s*/.exec(value)?.[0];
        const label = leadingMarker ? value.slice(leadingMarker.length) : value;
        const match = STATE_ID_PATTERN.exec(label);
        if (!match) return false;

        if (leadingMarker && match.index === 0) {
            const suffix = label.slice(match[0].length).trim();
            return suffix === "" || /^\(\s*\d+\s*\)$/.test(suffix);
        }

        const suffix = label.slice(match.index + match[0].length).trim();
        return suffix === "*" || /^\(\s*\d+\s*\)\s*\*$/.test(suffix) || /^\*\s*\(\s*\d+\s*\)$/.test(suffix);
    }

    static #resolveState(automaton: Automaton, raw: string): State | undefined {
        const clean = raw
            .replace(/^\uFEFF/, "")
            .replace(/`/g, "")
            .replace(/^\*+|\*+$/g, "")
            .trim()
            .replace(/^→\s*/, "")
            .replace(/\s+\*+$/, "")
            .trim();
        const withoutOrdinal = clean.replace(/\s*\(\s*\d+\s*\)\s*$/, "").trim();
        for (const candidate of [raw.trim(), clean, withoutOrdinal]) {
            const exact = getState(automaton, candidate);
            if (exact) return exact;
        }

        const identifier = /^(?:[A-Za-z][A-Za-z0-9_-]*|\d+)$/.exec(withoutOrdinal)?.[0];
        const named = identifier ? getState(automaton, identifier) : undefined;
        if (named) return named;

        const embeddedStateId = STATE_ID_PATTERN.exec(withoutOrdinal.toLowerCase())?.[0];
        const embeddedState = embeddedStateId
            ? automaton.states.find((state) => state.id.toLowerCase() === embeddedStateId)
            : undefined;
        if (embeddedState) return embeddedState;

        const ordinal = this.#stateOrdinal(clean);
        return ordinal === null ? undefined : automaton.states[ordinal];
    }

    static #parseEmptyAutomatonPaste(automaton: Automaton, cells: string[][]): PastedEdits {
        if (cells.length === 0) return { error: "No table rows found to create states." };

        const header = ["state", "states"].includes(cells[0][0]?.trim().toLowerCase() ?? "");
        const rows = header ? cells.slice(1) : cells;
        if (rows.length === 0) return { error: "No state rows found to create states." };

        const ids = rows.map((_, index) => `s${index}`);

        const candidate = JSON.parse(JSON.stringify(automaton)) as Automaton;
        for (let index = 0; index < ids.length; index++) addState(candidate, index * 120, 0);
        candidate.states.forEach((state, index) => {
            state.id = ids[index];
        });
        candidate.start = candidate.states[0].id;

        const input = document.createElement("input");
        input.dataset.from = candidate.start;
        input.dataset.symbol = candidate.alphabet[0] ?? "";
        const parsed = this.#parsePastedCells(candidate, input, cells);
        if ("error" in parsed) return parsed;
        return { ...parsed, createdStates: candidate.states };
    }

    static #parsePastedCells(
        automaton: Automaton,
        input: HTMLInputElement | undefined,
        cells: string[][],
    ): PastedEdits {
        if (automaton.states.length === 0) return this.#parseEmptyAutomatonPaste(automaton, cells);
        if (cells.length === 0) return { error: "No table rows found to paste." };

        const symbols = [...automaton.alphabet, ""];
        const edits: TransitionEdit[] = [];
        const header = cells[0][0]?.trim().toLowerCase();

        if (header === "state" || header === "states") {
            const columnSymbols: string[] = [];
            for (const rawSymbol of cells[0].slice(1)) {
                const label = rawSymbol.trim();
                const symbol = !label || label === EPSILON || label.toLowerCase() === "epsilon" ? "" : label;
                if (!symbols.includes(symbol)) return { error: `Unknown symbol column: ${label || EPSILON}.` };
                if (columnSymbols.includes(symbol)) return { error: `Duplicate symbol column: ${label || EPSILON}.` };
                columnSymbols.push(symbol);
            }

            for (let row = 1; row < cells.length; row++) {
                const stateLabel = cells[row][0];
                const state = this.#resolveState(automaton, stateLabel);
                if (!state) return { error: `Unknown state on pasted row ${row + 1}: ${stateLabel || "(blank)"}.` };

                for (let column = 0; column < columnSymbols.length; column++) {
                    if (column + 1 >= cells[row].length) continue;
                    const parsed = this.#parseTargets(automaton, cells[row][column + 1]);
                    if ("error" in parsed) {
                        return { error: `Paste stopped at row ${row + 1}, column ${column + 2}: ${parsed.error}` };
                    }
                    edits.push({ from: state.id, symbol: columnSymbols[column], targets: parsed.targets });
                }
            }

            return { edits };
        }

        const from = input?.dataset.from;
        const startRow = automaton.states.findIndex((state) => state.id === from);
        const startColumn = symbols.indexOf(input?.dataset.symbol ?? "");
        if (startRow < 0 || startColumn < 0) return { error: "Select a transition cell before pasting." };

        const ordinals = cells.map((row) => this.#stateOrdinal(row[0] ?? ""));
        const hasStateColumn =
            ordinals.length > 0 &&
            ordinals[0] !== null &&
            ordinals.every((ordinal, index) => ordinal === ordinals[0]! + index);
        const columnOffset = hasStateColumn ? 1 : 0;
        const isFullTable = startRow === 0 && cells.length === automaton.states.length;
        const transitionColumn = hasStateColumn || isFullTable ? 0 : startColumn;
        const columnCount = Math.max(...cells.map((row) => Math.max(0, row.length - columnOffset)));
        if ((!hasStateColumn && startRow + cells.length > automaton.states.length) || transitionColumn + columnCount > symbols.length) {
            return { error: "Pasted table extends beyond the available states or symbol columns." };
        }

        const acceptingStates: State[] = [];
        for (let row = 0; row < cells.length; row++) {
            const rowState = hasStateColumn
                ? (this.#resolveState(automaton, cells[row][0]) ?? automaton.states[startRow + row])
                : automaton.states[startRow + row];
            if (!rowState) return { error: `No matching state for pasted row ${row + 1}.` };
            if (hasStateColumn && this.#hasAcceptingMarker(cells[row][0] ?? "")) acceptingStates.push(rowState);

            for (let column = columnOffset; column < cells[row].length; column++) {
                const parsed = this.#parseTargets(automaton, cells[row][column]);
                if ("error" in parsed) {
                    return { error: `Paste stopped at row ${row + 1}, column ${column - columnOffset + 1}: ${parsed.error}` };
                }
                edits.push({
                    from: rowState.id,
                    symbol: symbols[transitionColumn + column - columnOffset],
                    targets: parsed.targets,
                });
            }
        }

        return { edits, acceptingStates };
    }

    static #setPasteStatus(message: string) {
        $("table-paste-status").textContent = message;
    }

    static render() {
        const automaton = SandboxManager.current;
        const tableContainer = $("transition-table-container");
        const pdaContainer = $("pda-transition-editor");
        const toggle = $("table-toggle") as HTMLButtonElement;
        const heading = $("table-panel").querySelector("h2")!;
        if (automaton.type === "pushdown") {
            tableContainer.hidden = true;
            pdaContainer.hidden = false;
            $("transition-table-help").hidden = true;
            $("pda-transition-help").hidden = false;
            heading.textContent = "PDA transitions";
            toggle.textContent = "PDA transitions";
            PdaTransitionEditor.render();
            return;
        }

        tableContainer.hidden = false;
        pdaContainer.hidden = true;
        $("transition-table-help").hidden = false;
        $("pda-transition-help").hidden = true;
        heading.textContent = "Transition table";
        toggle.textContent = "Transition table";
        const container = $("transition-table-container");
        container.tabIndex = automaton.states.length === 0 ? 0 : -1;
        container.setAttribute(
            "aria-label",
            automaton.states.length === 0 ? "Paste a transition table to create states" : "Transition table",
        );
        const table = document.createElement("table");
        table.className = "transition-table";

        const head = document.createElement("thead");
        const headerRow = document.createElement("tr");
        const stateHeader = document.createElement("th");
        stateHeader.scope = "col";
        stateHeader.textContent = "State";
        headerRow.appendChild(stateHeader);

        const symbols = [...automaton.alphabet, ""];
        for (const symbol of symbols) {
            const th = document.createElement("th");
            th.scope = "col";
            th.textContent = symbol || EPSILON;
            headerRow.appendChild(th);
        }
        head.appendChild(headerRow);
        table.appendChild(head);

        const body = document.createElement("tbody");
        const destinations = new Map<string, string[]>();
        for (const transition of automaton.transitions) {
            const key = `${transition.from}\u0000${transition.symbol}`;
            const targets = destinations.get(key) ?? [];
            if (!targets.includes(transition.to)) targets.push(transition.to);
            destinations.set(key, targets);
        }

        const isDfa = classify(automaton).deterministic;
        for (const state of automaton.states) {
            const row = document.createElement("tr");
            const stateCell = document.createElement("th");
            stateCell.scope = "row";
            stateCell.dataset.stateId = state.id;
            stateCell.title = "Right-click to toggle accepting";
            stateCell.textContent = `${state.id === automaton.start ? "→ " : ""}${state.id}${state.accepting ? " *" : ""}`;
            row.appendChild(stateCell);

            for (const symbol of symbols) {
                const cell = document.createElement("td");
                const input = document.createElement("input");
                const targets = destinations.get(`${state.id}\u0000${symbol}`) ?? [];
                input.type = "text";
                input.value = targets.join(", ");
                input.placeholder = "—";
                input.autocomplete = "off";
                input.spellcheck = false;
                input.dataset.from = state.id;
                input.dataset.symbol = symbol;
                input.setAttribute(
                    "aria-label",
                    `Transition from ${state.id} on ${symbol || EPSILON}; target state IDs separated by commas`,
                );
                if (isDfa && symbol !== "" && targets.length === 0) {
                    cell.className = "missing";
                    cell.title = "Missing transition";
                }
                cell.appendChild(input);
                row.appendChild(cell);
            }
            body.appendChild(row);
        }
        table.appendChild(body);

        const caption = document.createElement("caption");
        caption.textContent = automaton.states.length === 0
            ? "Paste a tab-separated table here to create states."
            : "→ marks the start state; * marks accepting states. Right-click a state label to toggle accepting.";
        table.insertBefore(caption, head);
        container.replaceChildren(table);
        this.#applyFailureHighlight();
    }

    static #commit(input: HTMLInputElement) {
        const automaton = SandboxManager.current;
        const from = input.dataset.from;
        const symbol = input.dataset.symbol;
        if (!from || symbol === undefined) return;

        const parsed = this.#parseTargets(automaton, input.value);
        if ("error" in parsed) {
            SandboxManager.setHint(parsed.error);
            this.render();
            return;
        }

        automaton.transitions = automaton.transitions.filter((transition) => transition.from !== from || transition.symbol !== symbol);
        for (const to of parsed.targets) automaton.transitions.push({ from, to, symbol });

        SandboxManager.changed();
    }

    static #paste(event: ClipboardEvent, input?: HTMLInputElement) {
        const clipboard = event.clipboardData;
        const text = clipboard?.getData("text/plain") || clipboard?.getData("text") || "";
        if (!text || (!text.includes("\t") && !/[\r\n]/.test(text))) return;

        event.preventDefault();
        const automaton = SandboxManager.current;
        if (!input && automaton.states.length > 0) return;
        const rows = text
            .replace(/\r\n?/g, "\n")
            .split("\n")
            .filter((row) => row.trim() !== "");
        const cells: string[][] = [];
        for (let row = 0; row < rows.length; row++) {
            const current = rows[row].split("\t");
            const next = rows[row + 1]?.split("\t");
            const isStateLabel = automaton.states.length
                ? !!this.#resolveState(automaton, current[0])
                : this.#stateOrdinal(current[0]) !== null;
            if (current.length === 1 && isStateLabel && next && next.length > 1) {
                cells.push([current[0].trim(), ...(next[0].trim() ? next : next.slice(1))]);
                row++;
            } else {
                cells.push(current);
            }
        }
        const parsed = this.#parsePastedCells(automaton, input, cells);
        if ("error" in parsed) {
            this.#setPasteStatus(parsed.error);
            return;
        }

        const edits = parsed.edits;
        const acceptingStates = parsed.acceptingStates ?? [];
        const createdStates = parsed.createdStates;
        if (edits.length === 0) {
            this.#setPasteStatus("No transition cells found in the pasted table.");
            return;
        }

        const key = (source: string, inputSymbol: string) => `${source}\u0000${inputSymbol}`;
        const editKeys = new Set(edits.map((edit) => key(edit.from, edit.symbol)));
        const unchanged = !createdStates && edits.every((edit) => {
            const existing = automaton.transitions
                .filter((transition) => transition.from === edit.from && transition.symbol === edit.symbol)
                .map((transition) => transition.to);
            return existing.length === edit.targets.length && existing.every((target, index) => target === edit.targets[index]);
        });
        const acceptingChanged = acceptingStates.some((state) => !state.accepting);
        if (unchanged && !acceptingChanged) {
            this.#setPasteStatus("Pasted transition values are unchanged.");
            return;
        }

        if (createdStates) {
            automaton.states = createdStates;
            automaton.start = createdStates[0]?.id ?? null;
        }
        automaton.transitions = automaton.transitions.filter(
            (transition) => !editKeys.has(key(transition.from, transition.symbol)),
        );
        for (const edit of edits) {
            for (const to of edit.targets) automaton.transitions.push({ from: edit.from, to, symbol: edit.symbol });
        }
        for (const state of acceptingStates) state.accepting = true;

        SandboxManager.organizeNow();
        SandboxManager.changed();
        this.#setPasteStatus(
            createdStates
                ? `Created ${createdStates.length} states and pasted ${edits.length} transition cells.`
                : `Pasted ${edits.length} transition cells.`,
        );
    }

    static listen() {
        const toggle = $("table-toggle") as HTMLButtonElement;
        const panel = $("table-panel");
        $("table-add-state").addEventListener("click", () => {
            const automaton = SandboxManager.current;
            const x = automaton.states.length ? Math.max(...automaton.states.map((state) => state.x)) + 120 : 0;
            const y = automaton.states.length
                ? automaton.states.reduce((total, state) => total + state.y, 0) / automaton.states.length
                : 0;

            addState(automaton, x, y);
            SandboxManager.changed();
        });

        toggle.addEventListener("click", () => {
            panel.hidden = !panel.hidden;
            toggle.setAttribute("aria-expanded", String(!panel.hidden));
            if (!panel.hidden) {
                this.render();
                if (SandboxManager.current.states.length === 0 && SandboxManager.current.type !== "pushdown")
                    $("transition-table-container").focus();
            }
            else this.#clearActiveTransition();
        });

        $("transition-table-container").addEventListener("change", (event) => {
            const input = event.target;
            if (input instanceof HTMLInputElement && input.dataset.from !== undefined) this.#commit(input);
        });
        $("transition-table-container").addEventListener("paste", (event) => {
            const target = event.target;
            const input = target instanceof HTMLInputElement && target.dataset.from !== undefined ? target : undefined;
            if (input || SandboxManager.current.states.length === 0) {
                this.#paste(event as ClipboardEvent, input);
            }
        });
        $("transition-table-container").addEventListener("contextmenu", (event) => {
            const target = event.target;
            if (!(target instanceof Element)) return;
            const stateCell = target.closest<HTMLTableCellElement>("th[data-state-id]");
            if (!stateCell) return;

            event.preventDefault();
            const state = getState(SandboxManager.current, stateCell.dataset.stateId ?? "");
            if (!state) return;

            MenuManager.show(event.clientX, event.clientY, [
                {
                    label: state.accepting ? "Make non-accepting" : "Make accepting",
                    action: () => {
                        state.accepting = !state.accepting;
                        SandboxManager.changed();
                    },
                },
            ]);
        });
        PdaTransitionEditor.listen();
    }
}
