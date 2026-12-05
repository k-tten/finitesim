import { classify, EPSILON } from "../automaton/model";
import { $ } from "../dom";
import { SandboxManager } from "./SandboxManager";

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

    static render() {
        const automaton = SandboxManager.current;
        const container = $("transition-table-container");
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
        caption.textContent = "→ marks the start state; * marks an accepting state.";
        table.insertBefore(caption, head);
        container.replaceChildren(table);
        this.#applyFailureHighlight();
    }

    static #commit(input: HTMLInputElement) {
        const automaton = SandboxManager.current;
        const from = input.dataset.from;
        const symbol = input.dataset.symbol;
        if (!from || symbol === undefined) return;

        const raw = input.value.trim();
        const targets = raw ? raw.split(",").map((target) => target.trim()) : [];
        if (targets.some((target) => !target)) {
            SandboxManager.setHint("Separate target state IDs with commas; remove extra commas.");
            this.render();
            return;
        }

        const uniqueTargets = [...new Set(targets)];
        const unknown = uniqueTargets.filter((target) => !automaton.states.some((state) => state.id === target));
        if (unknown.length) {
            SandboxManager.setHint(`Unknown target state${unknown.length > 1 ? "s" : ""}: ${unknown.join(", ")}`);
            this.render();
            return;
        }

        automaton.transitions = automaton.transitions.filter((transition) => transition.from !== from || transition.symbol !== symbol);
        for (const to of uniqueTargets) automaton.transitions.push({ from, to, symbol });

        SandboxManager.changed();
    }

    static listen() {
        const toggle = $("table-toggle") as HTMLButtonElement;
        const panel = $("table-panel");
        toggle.addEventListener("click", () => {
            panel.hidden = !panel.hidden;
            toggle.setAttribute("aria-expanded", String(!panel.hidden));
            if (!panel.hidden) this.render();
            else this.#clearActiveTransition();
        });

        $("transition-table-container").addEventListener("change", (event) => {
            const input = event.target;
            if (input instanceof HTMLInputElement && input.dataset.from !== undefined) this.#commit(input);
        });
    }
}
