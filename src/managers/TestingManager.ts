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

export class TestingManager {
    static sim: Sim | null = null;

    static #playToken = 0;

    static #showToken = 0;

    static #animToken = 0;

    static #animFrame = 0;

    static #animDone: (() => void) | null = null;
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
    }

    static stopPlayer() {
        this.#playToken++;

        this.#cancelAnim();
    }

    static reset() {
        this.stopPlayer();

        this.sim = null;

        SandboxManager.canvas.active = new Set();

        $("tape").replaceChildren();

        const result = $("result");

        result.textContent = "";
        result.className = "";

        SandboxManager.canvas.render();
    }

    /** Accepted: only accepting active states turn green; other live branches stay blue. */
    static color(a: Automaton, status: SimStatus): StateColor {
        if (status === "rejected") return REJECTED_CSS_COLOR;

        if (status === "running") return ACTIVE_CSS_COLOR;

        return (id) => (getState(a, id)?.accepting ? ACCEPTED_CSS_COLOR : ACTIVE_CSS_COLOR);
    }

    static #rejectionDetails(a: Automaton, sim: Sim): RejectionDetails {
        const active = sim.history[sim.pos];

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

        const start = performance.now();
        const speed = this.#animationSpeed();
        const duration = speed > 0 ? (PHASE_MS * 0.75) / speed : 0;

        const frame = (now: number) => {
            if (flightToken !== this.#flightToken) return;

            const u = ease(clamp01((now - start) / duration));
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

        return new Promise((resolve) => {
            this.#animDone = resolve;

            let i = 0;
            let started = -1;
            let start = performance.now();

            const frame = (now: number) => {
                if (token !== this.#animToken) return;

                if (started !== i) {
                    stages[i].start();
                    started = i;
                }

                const u = clamp01((now - start) / stages[i].ms);

                stages[i].draw(u);

                canvas.render();

                if (u >= 1 && ++i >= stages.length) {
                    canvas.anim = null;
                    TransitionTableManager.clearHighlight();

                    this.#animDone = null;

                    resolve();

                    return;
                }

                if (u >= 1) start = now;

                this.#animFrame = requestAnimationFrame(frame);
            };

            this.#animFrame = requestAnimationFrame(frame);
        });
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

        if (animate && s.pos > 0) {
            result.textContent = "";
            result.className = "";

            await this.#animateStep(a, s, status, source);

            if (token !== this.#showToken || this.sim !== s) return;
        }

        canvas.active = rejection?.states ?? s.history[s.pos];
        canvas.activeColor = this.color(a, status);

        result.textContent = status === "accepted" ? "Accepted ✓" : rejection?.message ?? "";
        result.className = status === "accepted" ? "ok" : status === "rejected" ? "bad" : "";
        if (rejection) TransitionTableManager.highlightFailure(rejection.states, rejection.symbol);
        else TransitionTableManager.clearHighlight();

        canvas.render();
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

        const bad = Array.from(text).filter((c) => !a.alphabet.includes(c));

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

            await this.show();

            while (token === this.#playToken && this.sim === s) {
                const speed = this.#animationSpeed();
                await sleep(speed > 0 ? STEP_DELAY_MS / speed : 0);

                if (token !== this.#playToken || this.sim !== s || !stepSim(a, s)) break;

                await this.show(true);
            }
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

            void this.show();

            return;
        }

        const moved = stepSim(a, this.sim);

        void this.show(moved);
    }

    static generate() {
        const a = SandboxManager.current;
        const n = Math.max(1, Math.min(MAX_GENERATED, Number(($("gencount") as HTMLInputElement).value) || 10));
        const list = $("genlist");

        list.replaceChildren();

        const strings = generateAccepted(a, n);

        if (strings.length === 0) {
            list.textContent = "No accepted strings (language is empty).";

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

    static listen() {
        $("run").addEventListener("click", () => void this.run());
        $("step").addEventListener("click", () => this.step());
        $("reset").addEventListener("click", () => this.reset());
        $("gen").addEventListener("click", () => this.generate());
        $("lang").addEventListener("click", () => this.language());

        return this;
    }
}
