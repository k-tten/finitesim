import { generateAccepted, toGrammar, toRegex } from "../automaton/analysis";
import {
    Automaton,
    EPSILON,
    Sim,
    SimStatus,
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

const mix = (k: number) =>
    `rgb(${ACTIVE_RGB.map((c, i) => Math.round(c + (ACCEPTED_RGB[i] - c) * k)).join(",")})`;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

const ease = (x: number) => x * x * (3 - 2 * x);

const sleep = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

export class TestingManager {
    static sim: Sim | null = null;

    static #playToken = 0;

    static #showToken = 0;

    static #animToken = 0;

    static #animFrame = 0;

    static #animDone: (() => void) | null = null;

    /** Stops an animation where it is; its pending promise resolves so callers can jump to the final state. */
    static #cancelAnim() {
        this.#animToken++;

        cancelAnimationFrame(this.#animFrame);

        SandboxManager.canvas.anim = null;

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

    /**
     * Animates one step: the previous circle drains towards the arrow, the arrow fills, and the next circle fills.
     * ε-edges get a second pass. If the run is accepted, accepting states then fade to green.
     */
    static #animateStep(a: Automaton, s: Sim, status: SimStatus): Promise<void> {
        const canvas = SandboxManager.canvas;
        const prev = s.history[s.pos - 1];
        const symbol = s.input[s.pos - 1];
        const moved = move(a, prev, symbol);
        const final = s.history[s.pos];
        const { symbolEdges, epsEdges } = stepEdges(a, prev, symbol, final);

        const minus = (x: Set<string>, y: Set<string>) => new Set([...x].filter((v) => !y.has(v)));

        type Stage = { ms: number; draw: (u: number) => void };

        const stages: Stage[] = [];

        const edgeStage = (edges: Set<string>, active: Set<string>, drain: Set<string>, fill: Set<string>): Stage => ({
            ms: PHASE_MS,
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
            stages.push(edgeStage(symbolEdges, prev, minus(prev, moved), minus(moved, prev)));
        }

        if (epsEdges.size > 0) stages.push(edgeStage(epsEdges, moved, new Set(), minus(final, moved)));

        if (status === "accepted") {
            stages.push({
                ms: ACCEPT_FADE_MS,
                draw: (u) => {
                    canvas.anim = null;
                    canvas.active = final;

                    const k = ease(u);

                    canvas.activeColor = (id) => (getState(a, id)?.accepting ? mix(k) : ACTIVE_CSS_COLOR);
                },
            });
        }

        if (stages.length === 0) return Promise.resolve();

        const token = ++this.#animToken;

        return new Promise((resolve) => {
            this.#animDone = resolve;

            let i = 0;
            let start = performance.now();

            const frame = (now: number) => {
                if (token !== this.#animToken) return;

                const u = clamp01((now - start) / stages[i].ms);

                stages[i].draw(u);

                canvas.render();

                if (u >= 1 && ++i >= stages.length) {
                    canvas.anim = null;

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
        const tape = $("tape");

        tape.replaceChildren();

        s.input.forEach((ch, i) => {
            const span = document.createElement("span");

            span.textContent = ch;
            span.className = i < s.pos ? "done" : i === s.pos ? "cur" : "";

            tape.appendChild(span);
        });

        if (s.input.length === 0) tape.textContent = "(empty string)";

        const result = $("result");

        if (animate && s.pos > 0) {
            result.textContent = "";
            result.className = "";

            await this.#animateStep(a, s, status);

            if (token !== this.#showToken || this.sim !== s) return;
        }

        canvas.active = s.history[s.pos];
        canvas.activeColor = this.color(a, status);

        result.textContent = status === "accepted" ? "Accepted ✓" : status === "rejected" ? "Not accepted ✗" : "";
        result.className = status === "accepted" ? "ok" : status === "rejected" ? "bad" : "";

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
                await sleep(STEP_DELAY_MS);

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
