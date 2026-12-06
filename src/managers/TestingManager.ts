import { generateAccepted, toGrammar, toRegex } from "../automaton/analysis";
import {
    Automaton,
    EPSILON,
    Sim,
    SimStatus,
    classify,
    getState,
    move,
    runInstant,
    simStatus,
    startSim,
    stepEdges,
    stepSim,
} from "../automaton/model";
import { StateColor } from "../canvas/FsmCanvas";
import {
    ACCEPTED_CSS_COLOR,
    ACCEPTED_RGB,
    ACCEPT_FADE_MS,
    ACTIVE_CSS_COLOR,
    ACTIVE_RGB,
    MAX_GENERATED,
    PHASE_MS,
    REJECTED_CSS_COLOR,
    STEP_DELAY_MS,
} from "../constants";
import { $ } from "../dom";
import { SandboxManager } from "./SandboxManager";
import { TransitionTableManager } from "./TransitionTableManager";

const mix = (k: number) =>
    `rgb(${ACTIVE_RGB.map((c, i) => Math.round(c + (ACCEPTED_RGB[i] - c) * k)).join(",")})`;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

const ease = (x: number) => x * x * (3 - 2 * x);

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

type RejectionDetails = {
    message: string;
    states: Set<string>;
    symbol: string | null;
    index: number | null;
};

interface TabTestState {
    input: string;
    sim: Sim | null;
    stepMode: boolean;
    animationSpeed: string;
    batchInputs: string[];
    batchSummary: string;
    batchResults: { text: string; className: string }[];
    highlightUntested: boolean;
    untestedStates: string[];
    untestedTransitions: string[];
}

export class TestingManager {
    static sim: Sim | null = null;

    static #tabStates = new Map<string, TabTestState>();

    static #playToken = 0;

    static #showToken = 0;

    static #animToken = 0;

    static #animFrame = 0;

    static #animDone: (() => void) | null = null;
    static #animating = false;
    static #paused = false;
    static #resume: (() => void) | null = null;
    static #flightToken = 0;
    static #flightFrame = 0;

    static #animationSpeed() {
        return Number(($("stepspeed") as HTMLSelectElement)?.value ?? "1");
    }

    /** Stops an animation where it is; its pending promise resolves so callers can jump to the final state. */
    static #cancelAnim() {
        this.#animToken++;
        this.#flightToken++;
        cancelAnimationFrame(this.#flightFrame);
        document.querySelectorAll(".input-flight").forEach((element) => element.remove());

        cancelAnimationFrame(this.#animFrame);

        SandboxManager.canvas.anim = null;
        TransitionTableManager.clearHighlight();

        this.#animDone?.();

        this.#animDone = null;
        this.#animating = false;
    }

    static stopPlayer() {
        this.#playToken++;

        this.#cancelAnim();
        this.#setPaused(false);
    }

    static reset() {
        this.stopPlayer();

        this.sim = null;

        SandboxManager.canvas.active = new Set();
        SandboxManager.canvas.highlightUntested = false;
        SandboxManager.canvas.untestedStates.clear();
        SandboxManager.canvas.untestedTransitions.clear();

        $("tape").replaceChildren();
        $("pda-stack-view").hidden = true;
        $("pda-stacks").textContent = "";
        $("batch-results").replaceChildren();
        $("batch-summary").textContent = "";

        const result = $("result");

        result.textContent = "";
        result.className = "";

        SandboxManager.canvas.render();
        this.#updateControls();
        this.saveCurrentTab();
    }

    static saveCurrentTab() {
        this.#tabStates.set(SandboxManager.activeId, {
            input: ($("input") as HTMLInputElement).value,
            sim: this.sim,
            stepMode: ($("stepmode") as HTMLInputElement).checked,
            animationSpeed: ($("stepspeed") as HTMLSelectElement).value,
            batchInputs: Array.from($("batch-cases").querySelectorAll<HTMLInputElement>(".batch-case-input"))
                .map((input) => input.value)
                .filter((input) => input.trim().length > 0),
            batchSummary: $("batch-summary").textContent ?? "",
            batchResults: Array.from($("batch-results").querySelectorAll("li"), (item) => ({
                text: item.textContent ?? "",
                className: item.className,
            })),
            highlightUntested: SandboxManager.canvas.highlightUntested,
            untestedStates: [...SandboxManager.canvas.untestedStates],
            untestedTransitions: [...SandboxManager.canvas.untestedTransitions],
        });
    }

    static restoreCurrentTab() {
        const state = this.#tabStates.get(SandboxManager.activeId) ?? {
            input: "",
            sim: null,
            stepMode: true,
            animationSpeed: "1",
            batchInputs: [],
            batchSummary: "",
            batchResults: [],
            highlightUntested: false,
            untestedStates: [],
            untestedTransitions: [],
        };
        this.sim = state.sim;
        ($("input") as HTMLInputElement).value = state.input;
        ($("stepmode") as HTMLInputElement).checked = state.stepMode;
        ($("stepspeed") as HTMLSelectElement).value = state.animationSpeed;
        this.#renderBatchInputs(state.batchInputs);
        $("batch-summary").textContent = state.batchSummary;
        const results = $("batch-results");
        results.replaceChildren();
        for (const result of state.batchResults) {
            const item = document.createElement("li");
            item.textContent = result.text;
            item.className = result.className;
            results.appendChild(item);
        }
        SandboxManager.canvas.highlightUntested = state.highlightUntested;
        SandboxManager.canvas.untestedStates = new Set(state.untestedStates);
        SandboxManager.canvas.untestedTransitions = new Set(state.untestedTransitions);

        if (this.sim) {
            void this.show();
        } else {
            $("tape").replaceChildren();
            $("pda-stack-view").hidden = true;
            $("pda-stacks").textContent = "";
            $("result").textContent = "";
            $("result").className = "";
            SandboxManager.canvas.active = new Set();
            SandboxManager.canvas.activeColor = ACTIVE_CSS_COLOR;
            SandboxManager.canvas.render();
            this.#updateControls();
        }
    }

    static removeTab(id: string) {
        if (id === SandboxManager.activeId) {
            this.stopPlayer();
            this.sim = null;
        }
        this.#tabStates.delete(id);
    }

    static #setPaused(paused: boolean) {
        this.#paused = paused;
        if (!paused) {
            this.#resume?.();
            this.#resume = null;
        }
        this.#updateControls();
    }

    static #updateControls() {
        const pause = $("pause") as HTMLButtonElement;
        const rewind = $("rewind") as HTMLButtonElement;
        const canControl = !!this.sim && ($("stepmode") as HTMLInputElement).checked;
        pause.textContent = this.#paused ? "Resume" : "Pause";
        pause.setAttribute("aria-pressed", String(this.#paused));
        pause.disabled = !canControl || (!this.#animating && simStatus(SandboxManager.current, this.sim!) !== "running");
        rewind.disabled = !this.sim || this.sim.pos === 0;
    }

    static #waitWhilePaused(token: number): Promise<boolean> {
        const wait = async () => {
            while (this.#paused && token === this.#playToken) {
                await new Promise<void>((resolve) => {
                    this.#resume = resolve;
                });
            }
            return token === this.#playToken;
        };
        return wait();
    }

    /** Accepted: only accepting active states turn green; other live branches stay blue. */
    static color(a: Automaton, status: SimStatus): StateColor {
        if (status === "rejected") return REJECTED_CSS_COLOR;
        if (status === "limit") return "#d97706";

        if (status === "running") return ACTIVE_CSS_COLOR;

        return (id) => (getState(a, id)?.accepting ? ACCEPTED_CSS_COLOR : ACTIVE_CSS_COLOR);
    }

    static #rejectionDetails(a: Automaton, sim: Sim): RejectionDetails {
        const active = sim.history[sim.pos];

        if (a.type === "pushdown") {
            return {
                message:
                    active.size === 0
                        ? "No PDA configurations remain; this input is rejected."
                        : "Input consumed, but no active PDA configuration is accepting.",
                states: new Set(active),
                symbol: null,
                index: null,
            };
        }

        if (active.size === 0 && sim.pos > 0) {
            const index = sim.pos - 1;
            const symbol = sim.input[index];
            const sources = sim.history[index];
            const sourceLabel = sources.size === 1 ? [...sources][0] : `{${[...sources].join(", ")}}`;
            const message = classify(a).deterministic
                ? `Rejected at position ${index + 1} on '${symbol}': state ${sourceLabel} has no transition.`
                : `Rejected at position ${index + 1} on '${symbol}': no transition from ${sourceLabel}; all NFA branches died.`;

            return { message, states: new Set(sources), symbol, index };
        }

        const activeLabel = active.size ? `{${[...active].join(", ")}}` : "∅";
        return {
            message: `Input consumed, but none of the active states ${activeLabel} is accepting.`,
            states: new Set(active),
            symbol: null,
            index: null,
        };
    }

    static #flyInputToken(symbol: string, edges: Set<string>, source: DOMRect | null) {
        if (!source || edges.size === 0) return;

        document.querySelectorAll(".input-flight").forEach((element) => element.remove());

        const targets = [...edges]
            .map((key) => {
                const [from, to] = key.split("\u0000");
                return { from, to };
            })
            .filter(({ from, to }) => SandboxManager.canvas.edgeLabelScreenPosition(from, to, symbol) !== null);

        if (targets.length === 0) return;

        const startX = source.left + source.width / 2;
        const startY = source.top + source.height / 2;
        const flightToken = ++this.#flightToken;
        const flights: HTMLElement[] = [];

        for (const { from, to } of targets) {
            const flight = document.createElement("span");
            flight.className = "input-flight";
            flight.textContent = symbol;
            flight.style.left = `${startX}px`;
            flight.style.top = `${startY}px`;
            document.body.appendChild(flight);
            flights.push(flight);
        }

        const speed = this.#animationSpeed();
        const duration = speed > 0 ? (PHASE_MS * 0.75) / speed : 0;
        let elapsed = 0;
        let lastTime: number | null = null;

        const frame = (now: number) => {
            if (flightToken !== this.#flightToken) return;
            if (this.#paused) {
                lastTime = null;
                this.#flightFrame = requestAnimationFrame(frame);
                return;
            }
            if (lastTime === null) lastTime = now;
            else {
                elapsed += now - lastTime;
                lastTime = now;
            }

            const u = ease(clamp01(elapsed / duration));
            let i = 0;

            for (const { from, to } of targets) {
                const target = SandboxManager.canvas.edgeLabelScreenPosition(from, to, symbol);
                const flight = flights[i++];
                if (!target) continue;

                flight.style.left = `${startX + (target.x - startX) * u}px`;
                // Canvas text with a middle baseline is about 0.12em above a DOM
                // line-box centre under system-ui. Keep this correction zoom-scaled.
                flight.style.top = `${startY + (target.y - target.fontSize * 0.12 - startY) * u}px`;
                flight.style.fontSize = `${16 + (target.fontSize - 16) * u}px`;

                const red = Math.round(234 + (185 - 234) * u);
                const green = Math.round(179 + (28 - 179) * u);
                const blue = Math.round(8 + (28 - 8) * u);
                flight.style.color = `rgb(${red}, ${green}, ${blue})`;
            }

            if (u < 1) {
                this.#flightFrame = requestAnimationFrame(frame);
            } else {
                flights.forEach((flight) => flight.remove());
            }
        };

        this.#flightFrame = requestAnimationFrame(frame);
    }

    /**
     * Animates one step: the previous circle drains towards the arrow, the arrow fills, and the next circle fills.
     * ε-edges get a second pass. If the run is accepted, accepting states then fade to green.
     */
    static #animateStep(a: Automaton, s: Sim, status: SimStatus, source: DOMRect | null): Promise<void> {
        if (a.type === "pushdown") return this.#animatePdaStep(s, status);

        const canvas = SandboxManager.canvas;
        const speed = this.#animationSpeed();
        if (speed === 0) return Promise.resolve();

        const prev = s.history[s.pos - 1];
        const symbol = s.input[s.pos - 1];
        const moved = move(a, prev, symbol);
        const final = s.history[s.pos];
        const { symbolEdges, epsEdges } = stepEdges(a, prev, symbol, final);

        const minus = (x: Set<string>, y: Set<string>) => new Set([...x].filter((v) => !y.has(v)));

        type Stage = { ms: number; start: () => void; draw: (u: number) => void };

        const stages: Stage[] = [];

        const edgeStage = (
            edges: Set<string>,
            symbol: string,
            active: Set<string>,
            drain: Set<string>,
            fill: Set<string>,
        ): Stage => ({
            ms: PHASE_MS / speed,
            start: () => TransitionTableManager.highlightEdges(edges, symbol),
            draw: (u) => {
                canvas.active = active;
                canvas.activeColor = ACTIVE_CSS_COLOR;
                canvas.anim = {
                    edges,
                    t: ease(clamp01((u - 0.15) / 0.45)),
                    r: ease(clamp01((u - 0.6) / 0.4)),
                    drain,
                    d: ease(clamp01(u / 0.4)),
                    fill,
                    f: ease(clamp01((u - 0.6) / 0.4)),
                };
            },
        });

        if (symbolEdges.size > 0 || prev.size > 0) {
            stages.push(edgeStage(symbolEdges, symbol, prev, minus(prev, moved), minus(moved, prev)));
        }

        if (epsEdges.size > 0) stages.push(edgeStage(epsEdges, "", moved, new Set(), minus(final, moved)));

        if (status === "accepted") {
            stages.push({
                ms: ACCEPT_FADE_MS / speed,
                start: () => TransitionTableManager.clearHighlight(),
                draw: (u) => {
                    canvas.anim = null;
                    canvas.active = final;

                    const k = ease(u);

                    canvas.activeColor = (id) => (getState(a, id)?.accepting ? mix(k) : ACTIVE_CSS_COLOR);
                },
            });
        }

        if (stages.length === 0) return Promise.resolve();

        this.#flyInputToken(symbol, symbolEdges, source);

        const token = ++this.#animToken;
        this.#animating = true;
        this.#updateControls();

        return new Promise((resolve) => {
            this.#animDone = resolve;

            let i = 0;
            let started = -1;
            let elapsed = 0;
            let lastTime: number | null = null;

            const frame = (now: number) => {
                if (token !== this.#animToken) return;
                if (this.#paused) {
                    lastTime = null;
                    this.#animFrame = requestAnimationFrame(frame);
                    return;
                }
                if (lastTime === null) lastTime = now;
                else {
                    elapsed += now - lastTime;
                    lastTime = now;
                }

                if (started !== i) {
                    stages[i].start();
                    started = i;
                }

                const u = clamp01(elapsed / stages[i].ms);

                stages[i].draw(u);

                canvas.render();

                if (u >= 1 && ++i >= stages.length) {
                    canvas.anim = null;
                    TransitionTableManager.clearHighlight();

                    this.#animDone = null;
                    this.#animating = false;
                    this.#updateControls();

                    resolve();

                    return;
                }

                if (u >= 1) {
                    elapsed = 0;
                    lastTime = now;
                }

                this.#animFrame = requestAnimationFrame(frame);
            };

            this.#animFrame = requestAnimationFrame(frame);
        });
    }

    static #animatePdaStep(s: Sim, status: SimStatus): Promise<void> {
        const canvas = SandboxManager.canvas;
        const step = s.pos > 0 ? s.pdaStepEdges?.[s.pos - 1] : undefined;
        const animateInitialEpsilon = !!s.pdaInitialEpsilonPending && (s.pdaInitialEdges?.size ?? 0) > 0;
        if ((!step && !animateInitialEpsilon) || this.#animationSpeed() === 0) return Promise.resolve();

        const previous = s.pos > 0 ? s.history[s.pos - 1] : new Set<string>();
        const afterInput = step?.afterInput ?? new Set<string>();
        const current = s.history[s.pos];
        const minus = (x: Set<string>, y: Set<string>) => new Set([...x].filter((v) => !y.has(v)));
        type Stage = { ms: number; start: () => void; draw: (u: number) => void };
        const stages: Stage[] = [];

        const edgeStage = (
            edges: Set<string>,
            active: Set<string>,
            drain: Set<string>,
            fill: Set<string>,
            fade = new Set<string>(),
        ): Stage => ({
            ms: PHASE_MS / this.#animationSpeed(),
            start: () => TransitionTableManager.clearHighlight(),
            draw: (u) => {
                canvas.active = active;
                canvas.activeColor = ACTIVE_CSS_COLOR;
                canvas.anim = {
                    edges,
                    t: ease(clamp01((u - 0.15) / 0.45)),
                    r: ease(clamp01((u - 0.6) / 0.4)),
                    drain,
                    d: ease(clamp01(u / 0.4)),
                    fill,
                    f: ease(clamp01((u - 0.6) / 0.4)),
                    fade,
                    fadeAmount: ease(clamp01(u / 0.4)),
                };
            },
        });

        if (animateInitialEpsilon) {
            const initialStates = s.pdaInitialStates ?? new Set<string>();
            const initialEdges = s.pdaInitialEdges ?? new Set<string>();
            stages.push(
                edgeStage(
                    initialEdges,
                    initialStates,
                    new Set(),
                    minus(s.history[0], initialStates),
                ),
            );
        }

        if (step) {
            const inputSources = new Set([...step.input].map((edge) => edge.split("\u0000")[0]));
            const deadStates = minus(previous, afterInput);
            const drained = new Set([...deadStates].filter((state) => inputSources.has(state)));
            const faded = new Set([...deadStates].filter((state) => !inputSources.has(state)));
            if (step.input.size > 0 || previous.size > 0) {
                stages.push(edgeStage(step.input, previous, drained, minus(afterInput, previous), faded));
            }
            if (step.epsilon.size > 0) {
                stages.push(edgeStage(step.epsilon, afterInput, new Set(), minus(current, afterInput)));
            }
        }

        if (status === "accepted") {
            stages.push({
                ms: ACCEPT_FADE_MS / this.#animationSpeed(),
                start: () => TransitionTableManager.clearHighlight(),
                draw: (u) => {
                    canvas.anim = null;
                    canvas.active = current;
                    const k = ease(u);
                    canvas.activeColor = (id) =>
                        getState(SandboxManager.current, id)?.accepting ? mix(k) : ACTIVE_CSS_COLOR;
                },
            });
        }
        if (stages.length === 0) return Promise.resolve();

        const token = ++this.#animToken;
        this.#animating = true;
        this.#updateControls();

        return new Promise((resolve) => {
            this.#animDone = resolve;
            let i = 0;
            let started = -1;
            let elapsed = 0;
            let lastTime: number | null = null;

            const frame = (now: number) => {
                if (token !== this.#animToken) return;
                if (this.#paused) {
                    lastTime = null;
                    this.#animFrame = requestAnimationFrame(frame);
                    return;
                }
                if (lastTime === null) lastTime = now;
                else {
                    elapsed += now - lastTime;
                    lastTime = now;
                }

                if (started !== i) {
                    stages[i].start();
                    started = i;
                }

                const progress = clamp01(elapsed / stages[i].ms);
                stages[i].draw(progress);
                canvas.render();

                if (progress >= 1 && ++i >= stages.length) {
                    canvas.anim = null;
                    TransitionTableManager.clearHighlight();
                    if (animateInitialEpsilon) s.pdaInitialEpsilonPending = false;
                    this.#animDone = null;
                    this.#animating = false;
                    this.#updateControls();
                    resolve();
                    return;
                }
                if (progress >= 1) {
                    elapsed = 0;
                    lastTime = now;
                }
                this.#animFrame = requestAnimationFrame(frame);
            };

            this.#animFrame = requestAnimationFrame(frame);
        });
    }

    static #renderPdaStacks(a: Automaton, sim: Sim) {
        const view = $("pda-stack-view");
        const stacks = $("pda-stacks");
        view.hidden = a.type !== "pushdown";
        stacks.replaceChildren();
        if (a.type !== "pushdown") return;

        const configurations = sim.pdaHistory?.[sim.pos] ?? [];
        if (configurations.length === 0) {
            stacks.textContent = "No active configurations";
            return;
        }

        const lines = configurations.slice(0, 12).map((configuration) => {
            const contents = Array.from(configuration.stack).join(" ") || EPSILON;
            return `${configuration.state}: ${contents}`;
        });
        if (configurations.length > lines.length) lines.push(`… and ${configurations.length - lines.length} more`);
        stacks.textContent = lines.join("\n");
    }

    static async show(animate = false) {
        if (!this.sim) return;

        const canvas = SandboxManager.canvas;
        const s = this.sim;
        const a = SandboxManager.current;
        const token = ++this.#showToken;
        const status = simStatus(a, s);
        const rejection = status === "rejected" ? this.#rejectionDetails(a, s) : null;
        const tape = $("tape");
        const source =
            animate && s.pos > 0
                ? (tape.children[s.pos - 1] as HTMLElement | undefined)?.getBoundingClientRect() ?? null
                : null;

        tape.replaceChildren();

        s.input.forEach((ch, i) => {
            const span = document.createElement("span");

            span.textContent = ch;
            const classes = [];
            if (i < s.pos) classes.push("done");
            else if (i === s.pos) classes.push("cur");
            if (rejection?.index === i) classes.push("failed");
            span.className = classes.join(" ");

            tape.appendChild(span);
        });

        if (s.input.length === 0) tape.textContent = "(empty string)";

        const result = $("result");

        const animateInitialPdaEpsilon =
            a.type === "pushdown" && s.pos === 0 && !!s.pdaInitialEpsilonPending;
        if (animate && (s.pos > 0 || animateInitialPdaEpsilon)) {
            result.textContent = "";
            result.className = "";

            await this.#animateStep(a, s, status, source);

            if (token !== this.#showToken || this.sim !== s) return;
        }

        this.#renderPdaStacks(a, s);
        canvas.active = rejection?.states ?? s.history[s.pos];
        canvas.activeColor = this.color(a, status);

        result.textContent =
            status === "accepted"
                ? "Accepted ✓"
                : status === "limit"
                  ? "PDA simulation reached its stack or configuration limit; result is inconclusive."
                  : rejection?.message ?? "";
        result.className =
            status === "accepted" ? "ok" : status === "rejected" ? "bad" : status === "limit" ? "inconclusive" : "";
        if (rejection) TransitionTableManager.highlightFailure(rejection.states, rejection.symbol);
        else TransitionTableManager.clearHighlight();

        canvas.render();
        this.#updateControls();
    }

    static readInput(): string | null {
        const a = SandboxManager.current;
        const text = ($("input") as HTMLInputElement).value;
        const result = $("result");

        if (!a.start) {
            result.textContent = "Add a state first (the first state is the start state).";
            result.className = "bad";

            return null;
        }

        const alphabet = a.type === "pushdown" ? (a.pda?.inputAlphabet ?? a.alphabet) : a.alphabet;
        const bad = Array.from(text).filter((c) => !alphabet.includes(c));

        if (bad.length) {
            result.textContent = `Not in alphabet: ${[...new Set(bad)].join(", ")}`;
            result.className = "bad";

            return null;
        }

        return text;
    }

    static async run() {
        const text = this.readInput();

        if (text === null) return;

        this.stopPlayer();

        const a = SandboxManager.current;

        if (($("stepmode") as HTMLInputElement).checked) {
            const token = ++this.#playToken;
            const s = startSim(a, text);

            this.sim = s;
            this.#updateControls();

            await this.show(a.type === "pushdown");

            while (token === this.#playToken && this.sim === s) {
                const speed = this.#animationSpeed();
                await sleep(speed > 0 ? STEP_DELAY_MS / speed : 0);

                if (!(await this.#waitWhilePaused(token)) || this.sim !== s || !stepSim(a, s)) break;

                this.#updateControls();
                await this.show(true);
            }
            if (token === this.#playToken) this.#updateControls();
        } else {
            this.sim = runInstant(a, text).sim;

            void this.show();
        }
    }

    static step() {
        const a = SandboxManager.current;

        this.stopPlayer();

        if (!this.sim) {
            const text = this.readInput();

            if (text === null) return;

            this.sim = startSim(a, text);
            this.#updateControls();

            void this.show(a.type === "pushdown");

            return;
        }

        const moved = stepSim(a, this.sim);

        this.#updateControls();
        void this.show(moved);
    }

    static rewind() {
        if (!this.sim || this.sim.pos === 0) return;

        this.stopPlayer();
        this.sim.pos--;
        this.sim.history.length = this.sim.pos + 1;
        if (this.sim.pdaHistory) this.sim.pdaHistory.length = this.sim.pos + 1;
        if (this.sim.pdaStepEdges) this.sim.pdaStepEdges.length = this.sim.pos;
        if (this.sim.pdaLimitHistory) {
            this.sim.pdaLimitHistory.length = this.sim.pos + 1;
            this.sim.pdaLimitReached = this.sim.pdaLimitHistory[this.sim.pos] ?? false;
        }
        if (this.sim.pos === 0 && this.sim.pdaInitialEdges?.size) this.sim.pdaInitialEpsilonPending = true;
        this.#updateControls();
        void this.show();
    }

    static runBatch() {
        const a = SandboxManager.current;
        const lines = Array.from($("batch-cases").querySelectorAll<HTMLInputElement>(".batch-case-input"))
            .map((input) => input.value)
            .filter((line) => line.trim().length > 0);
        const summary = $("batch-summary");
        const results = $("batch-results");
        results.replaceChildren();

        if (lines.length === 0) {
            summary.textContent = "Enter one or more test strings, one per line. Use ε for the empty string.";
            return;
        }
        if (!a.start) {
            summary.textContent = "Add a state before running batch tests.";
            return;
        }

        this.reset();
        let accepted = 0;
        let rejected = 0;
        let invalid = 0;
        const testedStates = new Set<string>();
        const testedTransitions = new Set<string>();

        const addEpsilonEdges = (active: Set<string>) => {
            for (const transition of a.transitions) {
                if (transition.symbol === "" && active.has(transition.from) && active.has(transition.to)) {
                    testedTransitions.add(`${transition.from}\u0000${transition.to}\u0000`);
                }
            }
        };

        for (const line of lines) {
            const value = line.trim();
            const input = value === EPSILON ? "" : value;
            const bad = [...new Set(Array.from(input).filter((symbol) => !a.alphabet.includes(symbol)))];
            const item = document.createElement("li");
            const label = input === "" ? EPSILON : input;

            if (bad.length) {
                invalid++;
                item.className = "batch-invalid";
                item.textContent = `${label}: Invalid (not in alphabet: ${bad.join(", ")})`;
                results.appendChild(item);
                continue;
            }

            const sim = runInstant(a, input).sim;
            const status = simStatus(a, sim);
            if (status === "accepted") accepted++;
            else rejected++;
            item.className = status === "accepted" ? "batch-accepted" : "batch-rejected";
            item.textContent = `${label}: ${status === "accepted" ? "Accepted" : "Rejected"}`;
            results.appendChild(item);

            for (const active of sim.history) for (const state of active) testedStates.add(state);
            addEpsilonEdges(sim.history[0]);
            for (let i = 0; i < sim.input.length; i++) {
                const { symbolEdges, epsEdges } = stepEdges(a, sim.history[i], sim.input[i], sim.history[i + 1]);
                for (const transition of a.transitions) {
                    const edge = `${transition.from}\u0000${transition.to}`;
                    if (
                        (transition.symbol === sim.input[i] && symbolEdges.has(edge)) ||
                        (transition.symbol === "" && epsEdges.has(edge))
                    ) {
                        testedTransitions.add(`${edge}\u0000${transition.symbol}`);
                    }
                }
            }
        }

        const allTransitions = new Set(
            a.transitions.map((transition) => `${transition.from}\u0000${transition.to}\u0000${transition.symbol}`),
        );
        SandboxManager.canvas.highlightUntested = true;
        SandboxManager.canvas.untestedStates = new Set(
            a.states.filter((state) => !testedStates.has(state.id)).map((state) => state.id),
        );
        SandboxManager.canvas.untestedTransitions = new Set(
            [...allTransitions].filter((transition) => !testedTransitions.has(transition)),
        );
        SandboxManager.canvas.active = new Set();
        SandboxManager.canvas.render();
        summary.textContent = `${accepted} accepted, ${rejected} rejected, ${invalid} invalid. Untested states and transitions are highlighted.`;
    }

    static generate() {
        const a = SandboxManager.current;
        const n = Math.max(1, Math.min(MAX_GENERATED, Number(($("gencount") as HTMLInputElement).value) || 10));
        const list = $("genlist");

        list.replaceChildren();

        const maxLen = a.type === "pushdown" ? Math.max(10, n * 2) : 10;
        const strings = generateAccepted(a, n, maxLen);

        if (strings.length === 0) {
            list.textContent =
                a.type === "pushdown"
                    ? "No accepted strings found within the generation bounds."
                    : "No accepted strings (language is empty).";

            return;
        }

        for (const s of strings) {
            const li = document.createElement("li");

            li.textContent = s === "" ? EPSILON : s;
            li.title = "Click to test";
            li.addEventListener("click", () => {
                ($("input") as HTMLInputElement).value = s;

                $("run").click();
            });

            list.appendChild(li);
        }
    }

    static language() {
        const a = SandboxManager.current;

        $("grammar").textContent = toGrammar(a);
        $("regex").textContent = toRegex(a);
    }

    static #appendBatchInput(value = "") {
        const row = document.createElement("div");
        row.className = "batch-case";

        const input = document.createElement("input");
        input.className = "batch-case-input";
        input.type = "text";
        input.spellcheck = false;
        input.autocomplete = "off";
        input.placeholder = "Input (ε for empty string)";
        input.setAttribute("aria-label", "Test input");
        input.value = value;
        input.addEventListener("input", () => {
            const isEmpty = input.value.trim().length === 0;
            const nextInput =
                input.closest(".batch-case")?.nextElementSibling?.querySelector<HTMLInputElement>(".batch-case-input") ??
                null;
            this.#normalizeBatchInputs();
            if (isEmpty && !input.isConnected) {
                if (nextInput?.isConnected) nextInput.focus();
                else this.#focusLastBatchInput();
            }
            this.#clearBatchResults();
        });
        input.addEventListener("keydown", (event) => {
            if (event.key !== " ") return;
            event.preventDefault();
            this.#focusLastBatchInput();
        });

        const test = document.createElement("button");
        test.type = "button";
        test.textContent = "Test";
        test.addEventListener("click", () => {
            const value = input.value.trim();
            if (!value) return;
            ($("input") as HTMLInputElement).value = value === EPSILON ? "" : value;
            void this.run();
        });

        const remove = document.createElement("button");
        remove.type = "button";
        remove.textContent = "×";
        remove.title = "Delete test case";
        remove.setAttribute("aria-label", "Delete test case");
        remove.addEventListener("click", () => {
            row.remove();
            this.#normalizeBatchInputs();
            this.#clearBatchResults();
        });

        row.append(input, test, remove);
        $("batch-cases").appendChild(row);
        return input;
    }

    static #renderBatchInputs(values: string[]) {
        $("batch-cases").replaceChildren();
        for (const value of values) {
            if (value.trim()) this.#appendBatchInput(value);
        }
        this.#normalizeBatchInputs();
    }

    static #normalizeBatchInputs() {
        const inputs = Array.from($("batch-cases").querySelectorAll<HTMLInputElement>(".batch-case-input"));
        let trailingEmpty: HTMLInputElement | null = null;
        for (let i = 0; i < inputs.length; i++) {
            if (inputs[i].value.trim()) continue;
            if (i === inputs.length - 1) trailingEmpty = inputs[i];
            else inputs[i].closest(".batch-case")?.remove();
        }
        if (!trailingEmpty) this.#appendBatchInput();
    }

    static #focusLastBatchInput() {
        this.#normalizeBatchInputs();
        const inputs = $("batch-cases").querySelectorAll<HTMLInputElement>(".batch-case-input");
        inputs[inputs.length - 1]?.focus();
    }

    static #clearBatchResults() {
        $("batch-summary").textContent = "";
        $("batch-results").replaceChildren();
    }

    static listen() {
        $("run").addEventListener("click", () => void this.run());
        $("step").addEventListener("click", () => this.step());
        $("reset").addEventListener("click", () => this.reset());
        $("pause").addEventListener("click", () => this.#setPaused(!this.#paused));
        $("rewind").addEventListener("click", () => this.rewind());
        $("batch-epsilon").addEventListener("click", () => {
            this.#normalizeBatchInputs();
            const inputs = $("batch-cases").querySelectorAll<HTMLInputElement>(".batch-case-input");
            const last = inputs[inputs.length - 1];
            last.value = EPSILON;
            last.dispatchEvent(new Event("input", { bubbles: true }));
            this.#focusLastBatchInput();
        });
        $("batch-run").addEventListener("click", () => this.runBatch());
        $("stepmode").addEventListener("change", () => this.#updateControls());
        $("gen").addEventListener("click", () => this.generate());
        $("lang").addEventListener("click", () => this.language());

        return this;
    }
}
