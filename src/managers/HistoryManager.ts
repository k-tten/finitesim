import { Automaton } from "../automaton/model";
import { HISTORY_LIMIT } from "../constants";
import { $ } from "../dom";
import { SandboxManager } from "./SandboxManager";

interface History {
    stack: string[];
    index: number;
}

export class HistoryManager {
    static #histories = new Map<string, History>();

    static get #history() {
        const a = SandboxManager.current;

        let history = this.#histories.get(a.id);

        if (!history) {
            history = { stack: [this.#snapshot(a)], index: 0 };

            this.#histories.set(a.id, history);
        }

        return history;
    }

    /** Snapshot of the editable content (view pan/zoom is intentionally excluded). */
    static #snapshot(a: Automaton) {
        return JSON.stringify({
            alphabet: a.alphabet,
            states: a.states,
            transitions: a.transitions,
            pda: a.pda,
            start: a.start,
        });
    }

    /** Pushes the current content as a new history entry if it differs from the latest one. */
    static record() {
        const history = this.#history;
        const snapshot = this.#snapshot(SandboxManager.current);

        if (snapshot === history.stack[history.index]) return;

        history.stack.length = history.index + 1;

        history.stack.push(snapshot);

        if (history.stack.length > HISTORY_LIMIT) history.stack.shift();

        history.index = history.stack.length - 1;

        this.refresh();
    }

    static clearCurrent() {
        const automaton = SandboxManager.current;
        this.#histories.set(automaton.id, {
            stack: [this.#snapshot(automaton)],
            index: 0,
        });
        this.refresh();
    }

    static refresh() {
        const history = this.#history;

        ($("undo") as HTMLButtonElement).disabled = history.index === 0;
        ($("redo") as HTMLButtonElement).disabled = history.index >= history.stack.length - 1;
    }

    static #step(delta: number) {
        const history = this.#history;
        const next = history.index + delta;

        if (next < 0 || next >= history.stack.length) return;

        SandboxManager.layoutToken++;

        SandboxManager.cancelLink();

        history.index = next;

        Object.assign(SandboxManager.current, JSON.parse(history.stack[next]));

        SandboxManager.changed(false);
    }

    static undo() {
        this.#step(-1);
    }

    static redo() {
        this.#step(1);
    }

    static listen() {
        $("undo").addEventListener("click", () => this.undo());
        $("redo").addEventListener("click", () => this.redo());

        return this;
    }
}
