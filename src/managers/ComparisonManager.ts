import { compareLanguages } from "../automaton/compare";
import { classify, epsilonClosure, runInstant, stepEdges, type Automaton, type Sim, type SimStatus } from "../automaton/model";
import type { Caption } from "../canvas/FsmCanvas";
import { ACCEPTED_CSS_COLOR, ACTIVE_CSS_COLOR, REJECTED_CSS_COLOR } from "../constants";
import { $ } from "../dom";
import { SandboxManager } from "./SandboxManager";

interface ComparedRun {
    automaton: Automaton;
    sim: Sim;
    status: SimStatus;
}

interface ComparisonSession {
    left: ComparedRun | null;
    right: ComparedRun | null;
    witness: string | null;
    symbols: string[];
    step: number;
}

export class ComparisonManager {
    static #session: ComparisonSession | null = null;

    static listen() {
        $("compare-automata").addEventListener("click", () => this.#open());
        $("compare-run").addEventListener("click", () => this.#compare());
        $("compare-close").addEventListener("click", () => ($("compare-dialog") as HTMLDialogElement).close());
        $("compare-prev").addEventListener("click", () => {
            if (this.#session) this.#showStep(this.#session.step - 1);
        });
        $("compare-next").addEventListener("click", () => {
            if (this.#session) this.#showStep(this.#session.step + 1);
        });
    }

    static #open() {
        const otherTabs = SandboxManager.tabs.filter((tab) => tab.id !== SandboxManager.current.id);
        const select = $("compare-tab") as HTMLSelectElement;
        select.replaceChildren();

        for (const tab of otherTabs) {
            const option = document.createElement("option");
            option.value = tab.id;
            option.textContent = tab.name;
            select.appendChild(option);
        }

        this.#session = null;
        $("compare-dialog").classList.remove("has-results");
        $("compare-result").textContent = "";
        $("compare-runs").hidden = true;
        $("compare-steps").hidden = true;
        ($("compare-dialog") as HTMLDialogElement).showModal();
    }

    static #compare() {
        const left = SandboxManager.current;
        const right = SandboxManager.tabs.find((tab) => tab.id === ($("compare-tab") as HTMLSelectElement).value);
        const result = $("compare-result");

        if (!right) {
            result.textContent = "Select another open automaton to compare.";
            return;
        }

        const comparison = compareLanguages(left, right);
        const leftRun =
            comparison.counterexample === null
                ? null
                : { automaton: left, ...runInstant(left, comparison.counterexample) };
        const rightRun =
            comparison.counterexample === null
                ? null
                : { automaton: right, ...runInstant(right, comparison.counterexample) };

        if (
            comparison.counterexample !== null &&
            leftRun !== null &&
            rightRun !== null &&
            leftRun.status === rightRun.status
        ) {
            result.textContent = "Could not replay the counterexample consistently. Please compare the automata again.";
            this.#session = null;
            $("compare-runs").hidden = true;
            $("compare-steps").hidden = true;
            return;
        }

        $("compare-dialog").classList.add("has-results");
        this.#session = {
            left: leftRun,
            right: rightRun,
            witness: comparison.counterexample,
            symbols: comparison.counterexample === null ? [] : Array.from(comparison.counterexample),
            step: comparison.counterexample === null ? 0 : Array.from(comparison.counterexample).length,
        };

        if (comparison.counterexample === null) {
            result.textContent = "Equivalent: no counterexample exists; both automata accept the same language.";
            $("compare-steps").hidden = true;
        } else {
            const leftAccepts = leftRun!.status === "accepted";
            result.textContent =
                `Different languages. Shortest counterexample: ${JSON.stringify(comparison.counterexample)}. ` +
                `${leftAccepts ? left.name : right.name} accepts it; ${leftAccepts ? right.name : left.name} rejects it.`;
            $("compare-steps").hidden = false;
        }

        $("compare-left-title").textContent = left.name;
        $("compare-right-title").textContent = right.name;
        $("compare-runs").hidden = false;
        this.#showStep(this.#session.step);
    }

    static #showStep(step: number) {
        const session = this.#session;
        if (!session) return;

        session.step = Math.max(0, Math.min(step, session.symbols.length));
        if (session.witness === null) {
            this.#showInitial(session, "Equivalent automata");
            return;
        }

        const input = session.symbols;
        this.#showRun("left", session.left!, input, session.step);
        this.#showRun("right", session.right!, input, session.step);
        $("compare-step-label").textContent = `Step ${session.step} of ${input.length}`;
        ($("compare-prev") as HTMLButtonElement).disabled = session.step === 0;
        ($("compare-next") as HTMLButtonElement).disabled = session.step === input.length;
    }

    static #showInitial(session: ComparisonSession, caption: string) {
        const left = SandboxManager.current;
        const right =
            session.right?.automaton ??
            SandboxManager.tabs.find((tab) => tab.id === ($("compare-tab") as HTMLSelectElement).value);
        if (!right) return;

        for (const [side, automaton] of [["left", left], ["right", right]] as const) {
            const active = automaton.start ? epsilonClosure(automaton, [automaton.start]) : new Set<string>();
            const image = SandboxManager.canvas.snapshotAutomaton(
                automaton,
                active,
                ACTIVE_CSS_COLOR,
                { chars: [], pos: 0, info: caption },
            );
            $(`compare-${side}-canvas`).replaceChildren(image);
            $(`compare-${side}-summary`).textContent =
                `Initial active states: ${this.#stateLabel(active)}.`;
        }
    }

    static #showRun(side: "left" | "right", run: ComparedRun, input: string[], step: number) {
        const { automaton, sim, status } = run;
        let position = Math.min(step, sim.pos);
        let active = sim.history[position];
        let edges = new Set<string>();
        let color: string | ((id: string) => string) = ACTIVE_CSS_COLOR;
        let message = `After ${position} of ${input.length} symbols. Active states: ${this.#stateLabel(active)}.`;
        let captionPosition = position;

        if (!automaton.start) {
            message = "No start state; this automaton rejects every string.";
            color = REJECTED_CSS_COLOR;
            position = 0;
            active = sim.history[0];
            captionPosition = 0;
        } else if (sim.pos > 0 && sim.history[sim.pos].size === 0 && step >= sim.pos) {
            const failedIndex = sim.pos - 1;
            active = sim.history[failedIndex];
            captionPosition = failedIndex;
            const states = this.#stateLabel(active);
            message = classify(automaton).deterministic
                ? `No transition on '${input[failedIndex]}' from ${states}.`
                : `No transition on '${input[failedIndex]}' from ${states}; all NFA branches died.`;
            color = REJECTED_CSS_COLOR;
        } else if (step === input.length && status === "accepted") {
            message = `Accepted. Final active states: ${this.#stateLabel(active)}.`;
            color = (id) =>
                automaton.states.find((state) => state.id === id)?.accepting ? ACCEPTED_CSS_COLOR : ACTIVE_CSS_COLOR;
        } else if (step === input.length && status === "rejected") {
            message = `Input consumed, but none of the active states ${this.#stateLabel(active)} is accepting.`;
            color = REJECTED_CSS_COLOR;
        }

        const failed = sim.pos > 0 && sim.history[sim.pos].size === 0 && step >= sim.pos;
        if (failed && position > 1) {
            const lastIndex = position - 2;
            const traversed = stepEdges(automaton, sim.history[lastIndex], input[lastIndex], sim.history[lastIndex + 1]);
            edges = new Set([...traversed.symbolEdges, ...traversed.epsEdges]);
        } else if (position > 0 && !failed) {
            const traversed = stepEdges(automaton, sim.history[position - 1], input[position - 1], sim.history[position]);
            edges = new Set([...traversed.symbolEdges, ...traversed.epsEdges]);
        }
        for (const transition of automaton.transitions) {
            if (
                transition.symbol === "" &&
                sim.history[0].has(transition.from) &&
                sim.history[0].has(transition.to)
            ) {
                edges.add(`${transition.from}\u0000${transition.to}`);
            }
        }

        const caption: Caption = { chars: input, pos: captionPosition, info: `Step ${step} of ${input.length}` };
        const image = SandboxManager.canvas.snapshotAutomaton(automaton, active, color, caption, undefined, edges);
        $(`compare-${side}-canvas`).replaceChildren(image);
        $(`compare-${side}-summary`).textContent = message;
    }

    static #stateLabel(states: Set<string>) {
        return states.size ? `{${[...states].sort().join(", ")}}` : "∅";
    }
}
