import {
    Automaton,
    EPSILON,
    addTransition,
    classify,
    completeness,
    createAutomaton,
    makeComplete,
    minimizeDfa,
    parseAlphabet,
    toDfaWithSteps,
} from "../automaton/model";
import { breakCollinearSymmetry, layoutStep, levelLayout } from "../automaton/layout";
import { importJson, sharedJson } from "../automaton/serialize";
import { FsmCanvas } from "../canvas/FsmCanvas";
import { ACTIVE_CSS_COLOR, DEFAULT_HINT, MAX_NAME_LENGTH } from "../constants";
import { menu } from "../contextmenu/menu";
import { $ } from "../dom";
import { HistoryManager } from "./HistoryManager";
import { ModalManager } from "./ModalManager";
import { StorageManager } from "./StorageManager";
import { TabsManager } from "./TabsManager";
import { TestingManager } from "./TestingManager";
import { TransitionTableManager } from "./TransitionTableManager";

import type { DfaConstructionStep } from "../automaton/model";

export class SandboxManager {
    static tabs: Automaton[] = [];

    static activeId = "";

    static loopsAlwaysUpright = false;

    /** Bumped to cancel any running layout animation. */
    static layoutToken = 0;

    static canvas: FsmCanvas;

    static get current() {
        return this.tabs.find((t) => t.id === this.activeId)!;
    }

    static setup() {
        const saved = StorageManager.load();

        this.tabs = saved?.tabs ?? [createAutomaton("Automaton 1")];
        this.activeId = saved && this.tabs.some((t) => t.id === saved.active) ? saved.active : this.tabs[0].id;
        this.loopsAlwaysUpright = saved?.settings?.loopsAlwaysUpright ?? false;

        this.canvas = new FsmCanvas($("canvas") as HTMLCanvasElement, {
            onChange: () => {
                HistoryManager.record();

                this.persist();
            },
            onContext: (x, y, hit, world) => menu(x, y, hit, world),
            onLinkTarget: (id) => void this.finishLink(id),
        });
        this.canvas.loopsAlwaysUpright = this.loopsAlwaysUpright;
        ($("loops-always-upright") as HTMLInputElement).checked = this.loopsAlwaysUpright;

        TabsManager.render();

        this.canvas.setAutomaton(this.current);

        if (!saved) this.canvas.fit();

        this.refreshToolbar();

        TransitionTableManager.render();

        this.listen();

        this.openShared();

        return this;
    }

    static persist() {
        StorageManager.save({
            tabs: this.tabs,
            active: this.activeId,
            settings: { loopsAlwaysUpright: this.loopsAlwaysUpright },
        });
    }

    /** Called after any structural change to the automaton. */
    static changed(addHistory = true) {
        if (addHistory) HistoryManager.record();

        HistoryManager.refresh();

        TestingManager.reset();

        TransitionTableManager.render();

        this.refreshToolbar();

        this.canvas.render();

        this.persist();
    }

    static refreshToolbar() {
        const a = this.current;
        const alphabet = $("alphabet") as HTMLInputElement;

        if (document.activeElement !== alphabet) alphabet.value = a.alphabet.join(", ");

        const badge = $("badge");
        const full = $("badge2");
        const c = classify(a);

        $("todfa").hidden = a.states.length === 0 || c.deterministic;
        $("minimize").hidden = a.states.length === 0 || !c.deterministic;
        $("complete").hidden = a.states.length === 0 || completeness(a).complete;
        $("compare-automata").hidden = this.tabs.length < 2;

        full.hidden = a.states.length === 0;

        if (a.states.length === 0) {
            badge.className = "";
            badge.textContent = "Empty";
            badge.title = "";

            return;
        }

        const comp = completeness(a);

        full.className = comp.complete ? "complete" : "incomplete";
        full.textContent = comp.complete ? "Complete" : "Incomplete";
        full.title = comp.complete
            ? "Every state has a transition on every symbol"
            : "Missing: " + comp.missing.slice(0, 12).join(", ") + (comp.missing.length > 12 ? ", …" : "");

        badge.className = c.deterministic ? "dfa" : "nfa";
        badge.textContent = c.deterministic ? "Deterministic (DFA)" : "Nondeterministic (NFA)";
        badge.title = c.deterministic ? "No ε-transitions and no branching" : c.reasons.join("\n");
    }

    static setHint(text: string, link = false) {
        const hint = $("hint");

        hint.textContent = text;
        hint.className = link ? "link" : "";
    }

    static cancelLink() {
        this.canvas.linkFrom = null;

        this.setHint(DEFAULT_HINT);

        this.canvas.render();
    }

    static startLink(from: string) {
        this.canvas.linkFrom = from;

        this.setHint(`Click the target state for the transition from ${from} (Esc to cancel)`, true);
    }

    // ---------- tabs ----------

    static selectTab(id: string) {
        this.layoutToken++;

        this.cancelLink();

        this.activeId = id;

        TabsManager.render();

        this.canvas.setAutomaton(this.current);

        if (this.current.states.length === 0) this.canvas.fit();

        $("genlist").replaceChildren();
        $("grammar").textContent = "";
        $("regex").textContent = "";

        this.changed();
    }

    static closeTab(id: string) {
        const i = this.tabs.findIndex((t) => t.id === id);

        this.tabs.splice(i, 1);

        if (id === this.activeId) {
            this.selectTab(this.tabs[Math.max(0, i - 1)].id);
        } else {
            TabsManager.render();

            this.refreshToolbar();
            this.persist();
        }
    }

    static openAutomaton(automaton: Automaton, needsLayout: boolean) {
        this.tabs.push(automaton);

        this.selectTab(automaton.id);

        if (needsLayout) this.organize();
        else this.canvas.fit();
    }

    /** Adds a deserialized automaton as a new tab; shared by file import (and future AI generation). */
    static openImported(text: string) {
        const { automaton, needsLayout } = importJson(text);

        this.openAutomaton(automaton, needsLayout);
    }

    // ---------- editing ----------

    static async finishLink(toId: string) {
        const from = this.canvas.linkFrom;

        if (!from) return;

        this.cancelLink();

        const a = this.current;

        const parse = (v: string) =>
            v
                .split(",")
                .map((p) => p.trim())
                .filter((p) => p.length > 0);

        const raw = await ModalManager.askText(
            `Transition ${from} → ${toId}\nSymbols from {${a.alphabet.join(", ")}}, comma-separated. Leave empty for an ε-transition.`,
            "",
            (v) => {
                const bad = parse(v).filter((p) => p !== EPSILON && !a.alphabet.includes(p));

                return bad.length ? `Not in alphabet: ${bad.join(", ")}` : null;
            },
        );

        if (raw === null) return;

        const symbols = parse(raw).map((p) => (p === EPSILON ? "" : p));

        for (const sym of symbols.length ? symbols : [""]) addTransition(a, from, toId, sym);

        this.changed();
    }

    static setAlphabet(input: HTMLInputElement) {
        const a = this.current;
        const next = parseAlphabet(input.value);

        if (next.length) {
            a.alphabet = next;

            const before = a.transitions.length;

            a.transitions = a.transitions.filter((t) => t.symbol === "" || next.includes(t.symbol));

            if (a.transitions.length < before) this.setHint("Removed transitions that used symbols outside the alphabet.");
        }

        input.value = a.alphabet.join(", ");

        this.changed();
    }

    // ---------- layout & transformations ----------

    static organize() {
        const a = this.current;
        const token = ++this.layoutToken;
        const total = 300;
        breakCollinearSymmetry(a);

        const startedAt = performance.now();
        let i = 0;
        const finish = () => {
            for (; i < total; i++) layoutStep(a, 60 * (1 - i / total) + 1);
            levelLayout(a);
            this.canvas.fit();
        };

        const frame = () => {
            if (token !== this.layoutToken) return;
            if (performance.now() - startedAt >= 5000) {
                finish();
                return;
            }

            for (let k = 0; k < 4 && i < total; k++, i++) layoutStep(a, 60 * (1 - i / total) + 1);

            if (performance.now() - startedAt >= 5000) {
                finish();
                return;
            }

            this.canvas.render();

            if (i < total) {
                requestAnimationFrame(frame);
            } else {
                finish();
            }
        };

        frame();
    }

    /** Organizes and fits without intermediate renders, for edits that must appear in their final layout. */
    static organizeNow() {
        const a = this.current;
        ++this.layoutToken;
        const total = 300;
        breakCollinearSymmetry(a);
        for (let i = 0; i < total; i++) layoutStep(a, 60 * (1 - i / total) + 1);
        levelLayout(a);
        this.canvas.fitView();
    }

    static async convertToDfa() {
        const showSteps = await ModalManager.choose(
            "Would you like to see the subset-construction steps before converting?",
            "Yes, show steps",
            "No, convert",
        );
        if (showSteps === null) return;

        const { automaton, steps } = toDfaWithSteps(this.current);
        if (showSteps && !(await ModalManager.showDfaSteps(steps))) return;

        await this.#animateDfaConversion(automaton, steps);
    }

    static #pause(ms: number, onFrame: () => void): Promise<void> {
        return new Promise((resolve) => {
            const start = performance.now();
            const frame = (now: number) => {
                onFrame();
                if (now - start < ms) requestAnimationFrame(frame);
                else resolve();
            };
            requestAnimationFrame(frame);
        });
    }

    static #animateEdges(edges: Set<string>, duration: number, onProgress: (progress: number) => void): Promise<void> {
        return new Promise((resolve) => {
            const start = performance.now();
            this.canvas.anim = {
                edges,
                t: 0,
                r: 0,
                drain: new Set(),
                d: 0,
                fill: new Set(),
                f: 0,
                reveal: true,
            };
            this.canvas.render();

            const frame = (now: number) => {
                const progress = Math.min(1, (now - start) / duration);
                const t = progress * progress * (3 - 2 * progress);
                this.canvas.anim = {
                    edges,
                    t,
                    r: 0,
                    drain: new Set(),
                    d: 0,
                    fill: new Set(),
                    f: 0,
                    reveal: true,
                };
                onProgress(progress);
                this.canvas.render();

                if (progress < 1) {
                    requestAnimationFrame(frame);
                } else {
                    this.canvas.anim = null;
                    this.canvas.render();
                    resolve();
                }
            };
            requestAnimationFrame(frame);
        });
    }

    static async #animateDfaConversion(dfa: Automaton, steps: DfaConstructionStep[]) {
        if (steps.length === 0) {
            this.openAutomaton(dfa, false);
            return;
        }

        const sourceId = this.activeId;
        const tablePanel = $("table-panel");
        const tableWasVisible = !tablePanel.hidden;
        const progress = ModalManager.startDfaConversionProgress();

        try {
            const states = new Map(dfa.states.map((state) => [state.id, { ...state }]));
            const subsets = new Map(steps.map((step) => [step.state, step.subset]));
            this.openAutomaton(dfa, false);

            if (tableWasVisible) {
                tablePanel.hidden = true;
                $("table-toggle").setAttribute("aria-expanded", "false");
            }

            dfa.states = [];
            dfa.transitions = [];
            dfa.start = null;
            this.canvas.active = new Set();
            this.canvas.anim = null;
            this.canvas.render();

            const added = new Set<string>();
            const totalPhases = states.size + steps.length * 2;
            const phaseDuration = Math.min(280, 6000 / totalPhases);
            let completedPhases = 0;
            let layoutTemperature = 24;
            const constructionProgress = (value: number) => (value * 0.9) / totalPhases;
            const updateLayout = () => {
                if (dfa.states.length > 1) {
                    layoutStep(dfa, layoutTemperature);
                    layoutTemperature = Math.max(1, layoutTemperature - 0.04);
                }
                this.canvas.render();
            };

            const ensureState = async (id: string) => {
                if (added.has(id)) return;

                const state = states.get(id);
                const subset = subsets.get(id);
                if (!state || !subset) throw new Error(`Missing subset data for DFA state ${id}.`);

                dfa.states.push({ ...state });
                if (dfa.start === null) dfa.start = id;
                added.add(id);
                layoutTemperature = Math.max(layoutTemperature, 18);

                this.canvas.active = new Set([id]);
                this.canvas.activeColor = ACTIVE_CSS_COLOR;
                this.canvas.render();
                progress.update(`Creating ${id} = {${subset.join(", ")}}`, constructionProgress(completedPhases));
                await this.#pause(phaseDuration * 0.45, updateLayout);
                completedPhases++;
            };

            for (const step of steps) {
                await ensureState(step.state);

                const subsetLabel = `{${step.subset.join(", ")}}`;
                this.canvas.active = new Set([step.state]);
                this.canvas.render();
                progress.update(`Processing ${step.state} = ${subsetLabel}`, constructionProgress(completedPhases));
                await this.#pause(phaseDuration * 0.45, updateLayout);
                completedPhases++;

                const edges = new Set<string>();
                for (const transition of step.transitions) {
                    if (transition.target === null) continue;

                    await ensureState(transition.target);
                    addTransition(dfa, step.state, transition.target, transition.symbol);
                    layoutTemperature = Math.max(layoutTemperature, 16);
                    edges.add(`${step.state}\u0000${transition.target}`);
                }

                this.canvas.active = new Set([step.state]);
                this.canvas.render();
                const destinations = step.transitions
                    .map((transition) => `${transition.symbol} → ${transition.target ?? "∅"}`)
                    .join(", ");
                const message = `Adding transitions from ${step.state} = ${subsetLabel}: ${destinations || "none"}`;
                if (edges.size) {
                    await SandboxManager.#animateEdges(edges, phaseDuration, (amount) => {
                        updateLayout();
                        progress.update(message, constructionProgress(completedPhases + amount));
                    });
                } else {
                    progress.update(message, constructionProgress(completedPhases));
                    await this.#pause(phaseDuration, updateLayout);
                }
                completedPhases++;
            }

            this.canvas.active = new Set();
            this.canvas.anim = null;
            this.canvas.render();
            levelLayout(dfa);
            this.canvas.fit();
            this.changed();
            progress.update("Conversion complete.", 1);
        } catch (error) {
            const index = this.tabs.findIndex((tab) => tab.id === dfa.id);
            if (index >= 0) this.tabs.splice(index, 1);
            if (this.tabs.some((tab) => tab.id === sourceId)) this.selectTab(sourceId);
            const message = error instanceof Error ? error.message : String(error);
            this.setHint(`DFA conversion animation failed: ${message}`);
        } finally {
            this.canvas.anim = null;
            this.canvas.active = new Set();
            this.canvas.render();
            if (tableWasVisible) {
                tablePanel.hidden = false;
                $("table-toggle").setAttribute("aria-expanded", "true");
            }
            TransitionTableManager.render();
            progress.close();
        }
    }

    static completeCurrent() {
        const done = makeComplete(this.current);

        if (!done) return this.setHint("Already complete.");

        this.openAutomaton(done, false);
    }

    static minimizeCurrent() {
        const a = this.current;

        if (!classify(a).deterministic) return this.setHint("Minimization needs a DFA. Use Convert to DFA first.");

        this.openAutomaton(minimizeDfa(a), false);
        this.organizeNow();
        this.canvas.render();
    }

    // ---------- wiring ----------

    static listen() {
        $("alphabet").addEventListener("change", (e) => this.setAlphabet(e.target as HTMLInputElement));
        $("loops-always-upright").addEventListener("change", (event) => {
            this.loopsAlwaysUpright = (event.target as HTMLInputElement).checked;
            this.canvas.loopsAlwaysUpright = this.loopsAlwaysUpright;
            this.canvas.render();
            this.persist();
        });

        $("todfa").addEventListener("click", () => void this.convertToDfa());
        $("complete").addEventListener("click", () => this.completeCurrent());
        $("minimize").addEventListener("click", () => this.minimizeCurrent());
        $("organize").addEventListener("click", () => this.organize());
        $("fit").addEventListener("click", () => this.canvas.fit());
        TransitionTableManager.listen();
    }

    /** Opens an automaton carried by the link, then strips the parameters so a refresh doesn't re-import it. */
    static openShared() {
        const params = new URLSearchParams(location.search);

        if (!params.has("automaton")) return;

        const url = new URL(location.href);

        url.searchParams.delete("automaton");
        url.searchParams.delete("name");

        history.replaceState(null, "", url);

        void (async () => {
            try {
                const shared = await sharedJson(`?${params}`);

                if (shared === null) return;

                this.openImported(shared);

                const name = params.get("name")?.trim();

                if (name) {
                    this.current.name = name.slice(0, MAX_NAME_LENGTH);

                    TabsManager.render();

                    this.persist();
                }
            } catch (err) {
                this.setHint(`Could not open the shared automaton: ${(err as Error).message}`);
            }
        })();
    }
}
