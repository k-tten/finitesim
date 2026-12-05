import { EPSILON, ensurePda } from "../automaton/model";
import { $ } from "../dom";
import { SandboxManager } from "./SandboxManager";

export class PdaTransitionEditor {
    static render(): void {
        const automaton = SandboxManager.current;
        const pda = ensurePda(automaton);
        const container = $("pda-transition-editor");
        const table = document.createElement("table");
        table.className = "transition-table pda-transition-table";

        const head = document.createElement("thead");
        const header = document.createElement("tr");
        for (const label of ["From", "Input", "Pop", "Push", "To", ""]) {
            const cell = document.createElement("th");
            cell.scope = "col";
            cell.textContent = label;
            header.appendChild(cell);
        }
        head.appendChild(header);
        table.appendChild(head);

        const body = document.createElement("tbody");
        pda.transitions.forEach((transition, index) => {
            const row = document.createElement("tr");
            row.dataset.index = `${index}`;
            row.append(
                this.#stateSelect(automaton.states.map((state) => state.id), transition.from, "from"),
                this.#inputSelect(pda.inputAlphabet, transition.inputSymbol),
                this.#popInput(transition.popSymbol),
                this.#pushInput(transition.pushString),
                this.#stateSelect(automaton.states.map((state) => state.id), transition.to, "to"),
            );
            const action = document.createElement("td");
            const remove = document.createElement("button");
            remove.type = "button";
            remove.className = "pda-transition-remove";
            remove.dataset.action = "remove";
            remove.textContent = "×";
            remove.title = "Delete transition";
            remove.setAttribute("aria-label", "Delete transition");
            action.appendChild(remove);
            row.appendChild(action);
            body.appendChild(row);
        });
        table.appendChild(body);

        const actions = document.createElement("div");
        actions.className = "pda-transition-actions";
        const add = document.createElement("button");
        add.type = "button";
        add.dataset.action = "add";
        add.textContent = "Add transition";
        add.disabled = automaton.states.length === 0;
        actions.appendChild(add);
        container.replaceChildren(table, actions);
    }

    static listen(): void {
        const container = $("pda-transition-editor");
        container.addEventListener("change", (event) => {
            const target = event.target;
            if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)) return;
            const row = target.closest<HTMLTableRowElement>("tr[data-index]");
            if (!row) return;

            const automaton = SandboxManager.current;
            const pda = ensurePda(automaton);
            const index = Number(row.dataset.index);
            const transition = pda.transitions[index];
            if (!transition) return;

            const field = target.dataset.field;
            if (field === "pushString") {
                const value = target.value.trim();
                const pushString =
                    value === EPSILON || value.toLowerCase() === "epsilon" ? "" : value;
                if (Array.from(pushString).some((symbol) => !pda.stackAlphabet.includes(symbol))) {
                    SandboxManager.setHint("The pushed string must use only stack alphabet symbols.");
                    this.render();
                    return;
                }
                transition.pushString = pushString;
            } else if (field === "inputSymbol") {
                transition.inputSymbol = target.value;
            } else if (field === "popSymbol") {
                const value = target.value.trim();
                const popSymbol = value === EPSILON || value.toLowerCase() === "epsilon" ? "" : value;
                if (popSymbol && (Array.from(popSymbol).length !== 1 || !pda.stackAlphabet.includes(popSymbol))) {
                    SandboxManager.setHint("The popped symbol must be in the stack alphabet, or ε for no pop.");
                    this.render();
                    return;
                }
                transition.popSymbol = popSymbol;
            } else if (field === "from" || field === "to") {
                if (!automaton.states.some((state) => state.id === target.value)) return;
                transition[field] = target.value;
            }
            SandboxManager.changed();
        });

        container.addEventListener("click", (event) => {
            const target = event.target;
            if (!(target instanceof Element)) return;
            const button = target.closest<HTMLButtonElement>("button[data-action]");
            if (!button) return;

            const automaton = SandboxManager.current;
            const pda = ensurePda(automaton);
            if (button.dataset.action === "add") {
                if (automaton.states.length === 0) return;
                const state = automaton.start ?? automaton.states[0].id;
                const popSymbol = pda.initialStackSymbol ?? "";
                pda.transitions.push({
                    from: state,
                    to: state,
                    inputSymbol: pda.inputAlphabet[0] ?? "",
                    popSymbol,
                    pushString: popSymbol,
                });
            } else if (button.dataset.action === "remove") {
                const row = button.closest<HTMLTableRowElement>("tr[data-index]");
                const index = Number(row?.dataset.index);
                if (!Number.isInteger(index) || index < 0 || index >= pda.transitions.length) return;
                pda.transitions.splice(index, 1);
            } else {
                return;
            }
            SandboxManager.changed();
        });
    }

    static #stateSelect(states: string[], selected: string, field: "from" | "to"): HTMLTableCellElement {
        const cell = document.createElement("td");
        const select = document.createElement("select");
        select.dataset.field = field;
        select.setAttribute("aria-label", field === "from" ? "Source state" : "Destination state");
        for (const state of states) {
            const option = document.createElement("option");
            option.value = state;
            option.textContent = state;
            option.selected = state === selected;
            select.appendChild(option);
        }
        select.disabled = states.length === 0;
        cell.appendChild(select);
        return cell;
    }

    static #inputSelect(alphabet: string[], selected: string): HTMLTableCellElement {
        const cell = document.createElement("td");
        const select = document.createElement("select");
        select.dataset.field = "inputSymbol";
        select.setAttribute("aria-label", "Input symbol");
        for (const [value, label] of [["", EPSILON], ...alphabet.map((symbol) => [symbol, symbol])]) {
            const option = document.createElement("option");
            option.value = value;
            option.textContent = label;
            option.selected = value === selected;
            select.appendChild(option);
        }
        cell.appendChild(select);
        return cell;
    }

    static #popInput(value: string): HTMLTableCellElement {
        const cell = document.createElement("td");
        const input = document.createElement("input");
        input.type = "text";
        input.dataset.field = "popSymbol";
        input.value = value;
        input.placeholder = EPSILON;
        input.autocomplete = "off";
        input.spellcheck = false;
        input.setAttribute("aria-label", "Stack symbol to pop (ε for no pop)");
        cell.appendChild(input);
        return cell;
    }

    static #pushInput(value: string): HTMLTableCellElement {
        const cell = document.createElement("td");
        const input = document.createElement("input");
        input.type = "text";
        input.dataset.field = "pushString";
        input.value = value;
        input.placeholder = EPSILON;
        input.autocomplete = "off";
        input.spellcheck = false;
        input.setAttribute("aria-label", "String to push (empty for no replacement)");
        cell.appendChild(input);
        return cell;
    }
}
