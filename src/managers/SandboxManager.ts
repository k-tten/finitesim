import { layoutStep, levelLayout } from "../automaton/layout";
import {
    Automaton,
    EPSILON,
    addTransition,
    classify,
    completeness,
    createAutomaton,
    ensurePda,
    isMinimizedDfa,
    makeComplete,
    minimizeDfaWithSteps,
    parseAlphabet,
    toDfaWithSteps,
    addPdaTransition,
} from "../automaton/model";
import { importJson, sharedJson } from "../automaton/serialize";
import { FsmCanvas } from "../canvas/FsmCanvas";
import { ACTIVE_CSS_COLOR, DEFAULT_HINT, MAX_NAME_LENGTH } from "../constants";
import { menu } from "../contextmenu/menu";
import { $ } from "../dom";
import { HistoryManager } from "./HistoryManager";
import { ModalManager } from "./ModalManager";
import { SettingsManager } from "./SettingsManager";
import { StorageManager } from "./StorageManager";
import { TabsManager } from "./TabsManager";
import { TestingManager } from "./TestingManager";
import { TransitionTableManager } from "./TransitionTableManager";

import type { DfaConstructionStep } from "../automaton/model";

export class SandboxManager {
    static tabs: Automaton[] = [];

    static activeId = "";

    /** Bumped to cancel any running layout animation. */
    static layoutToken = 0;

    static #minimizedStatusCache: { automaton: Automaton; signature: string; minimized: boolean } | null = null;

    static canvas: FsmCanvas;

    static get current() {
        return this.tabs.find((t) => t.id === this.activeId)!;
    }

    static setup() {
        const saved = StorageManager.load();

        this.tabs = saved?.tabs ?? [createAutomaton("Automaton 1")];
        this.activeId = saved && this.tabs.some((t) => t.id === saved.active) ? saved.active : this.tabs[0].id;

        this.canvas = new FsmCanvas($("canvas") as HTMLCanvasElement, {
            onChange: () => {
                HistoryManager.record();

                this.persist();
            },
            onContext: (x, y, hit, world) => menu(x, y, hit, world),
            onLinkTarget: (id) => void this.finishLink(id),
        });
        SettingsManager.setup(this.canvas, saved?.settings, () => this.persist());

        TabsManager.render();

        this.canvas.setAutomaton(this.current);

        if (!saved) this.canvas.fit();

        this.refreshToolbar();

        TransitionTableManager.render();

        this.listen();

        TestingManager.restoreCurrentTab();

        this.openShared();

        return this;
    }

    static persist() {
        StorageManager.save({
            tabs: this.tabs,
            active: this.activeId,
            settings: SettingsManager.save(),
        });
    }

    /** Called after any structural change to the automaton. */
    static changed(addHistory = true, resetTesting = true) {
        if (addHistory) HistoryManager.record();

        HistoryManager.refresh();

        if (resetTesting) TestingManager.reset();

        TransitionTableManager.render();

        this.refreshToolbar();

        this.canvas.render();

        this.persist();
    }

    static refreshToolbar() {
        const a = this.current;
        const alphabet = $("alphabet") as HTMLInputElement;
        const isPushdown = a.type === "pushdown";

        $("alphabet-field").hidden = isPushdown;
        $("pda-input-alphabet-field").hidden = !isPushdown;
        $("pda-stack-alphabet-field").hidden = !isPushdown;
        $("pda-initial-stack-field").hidden = !isPushdown;
        $("finite-test-tools").hidden = false;
        $("batch-test-tools").hidden = isPushdown;
        $("finite-language-tools").hidden = isPushdown;
        $("pda-generation-help").hidden = !isPushdown;
        if (isPushdown) {
            const pda = ensurePda(a);
            const inputAlphabet = $("pda-input-alphabet") as HTMLInputElement;
            const stackAlphabet = $("pda-stack-alphabet") as HTMLInputElement;
            const initialStack = $("pda-initial-stack") as HTMLInputElement;
            if (document.activeElement !== inputAlphabet) inputAlphabet.value = pda.inputAlphabet.join(", ");
            if (document.activeElement !== stackAlphabet) stackAlphabet.value = pda.stackAlphabet.join(", ");
            if (document.activeElement !== initialStack) initialStack.value = pda.initialStackSymbol ?? "";
        } else if (document.activeElement !== alphabet) {
            alphabet.value = a.alphabet.join(", ");
        }

        const badge = $("badge");
        const full = $("badge2");
        const c = classify(a);

        $("todfa").hidden = isPushdown || a.states.length === 0 || c.deterministic;
        const minimizeButton = $("minimize") as HTMLButtonElement;
        const canMinimize = !isPushdown && a.states.length > 0 && c.deterministic;
        minimizeButton.hidden = !canMinimize;
        const alreadyMinimized = canMinimize && this.#isAlreadyMinimized(a);
        minimizeButton.disabled = alreadyMinimized;
        minimizeButton.title = alreadyMinimized ? "Already minimized" : "";
        $("complete").hidden = isPushdown || a.states.length === 0 || completeness(a).complete;
        $("compare-automata").hidden = this.tabs.length < 2 || this.tabs.some((tab) => tab.type === "pushdown");

        full.hidden = a.states.length === 0;

        if (isPushdown) {
            badge.className = "pda";
            badge.textContent = c.deterministic ? "Deterministic PDA" : "Nondeterministic PDA";
            badge.title = c.deterministic ? "No conflicting moves for a state and stack top" : c.reasons.join("\n");
            full.hidden = true;
            return;
        }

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

    static #isAlreadyMinimized(a: Automaton): boolean {
        const signature = JSON.stringify([
            a.start,
            a.alphabet,
            a.states.map((state) => [state.id, state.accepting]),
            a.transitions.map((transition) => [transition.from, transition.to, transition.symbol]),
        ]);
        const cached = this.#minimizedStatusCache;
        if (cached?.automaton === a && cached.signature === signature) return cached.minimized;

        const minimized = isMinimizedDfa(a);
        this.#minimizedStatusCache = { automaton: a, signature, minimized };
        return minimized;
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

    static selectTab(id: string, savePrevious = true) {
        this.layoutToken++;

        this.cancelLink();

        if (savePrevious) TestingManager.saveCurrentTab();
        TestingManager.stopPlayer();

        this.activeId = id;

        TabsManager.render();

        this.canvas.setAutomaton(this.current);

        if (this.current.states.length === 0) this.canvas.fit();

        $("genlist").replaceChildren();
        $("grammar").textContent = "";
        $("regex").textContent = "";

        this.changed(false, false);
        TestingManager.restoreCurrentTab();
    }

    static closeTab(id: string) {
        const i = this.tabs.findIndex((t) => t.id === id);

        TestingManager.removeTab(id);
        this.tabs.splice(i, 1);

        if (id === this.activeId) {
            this.selectTab(this.tabs[Math.max(0, i - 1)].id, false);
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

    static async animateRegexConstruction(automaton: Automaton) {
        const states = [...automaton.states];
        const transitions = [...automaton.transitions];
        const start = automaton.start;

        if (states.length > 80) {
            const columns = Math.ceil(Math.sqrt(states.length));
            const rows = Math.ceil(states.length / columns);
            states.forEach((state, index) => {
                state.x = ((index % columns) - (columns - 1) / 2) * 90;
                state.y = (Math.floor(index / columns) - (rows - 1) / 2) * 90;
            });
        } else {
            const radius = Math.max(80, (states.length * 82) / (Math.PI * 2));
            states.forEach((state, index) => {
                const angle = (index / states.length) * Math.PI * 2 - Math.PI;
                state.x = Math.cos(angle) * radius;
                state.y = Math.sin(angle) * radius;
            });
        }

        const animate =
            states.length <= 80 &&
            transitions.length <= 240;
        this.openAutomaton(automaton, false);
        if (!animate) return;

        type Action = { state: (typeof states)[number] } | { transition: (typeof transitions)[number] };
        const actions: Action[] = [];
        const visible = new Set<string>();
        const addState = (id: string) => {
            if (visible.has(id)) return;
            const state = states.find((candidate) => candidate.id === id);
            if (!state) throw new Error(`Missing state ${id} during Thompson construction.`);
            visible.add(id);
            actions.push({ state });
        };
        const outgoing = new Map<string, typeof transitions>();
        for (const transition of transitions) {
            const edges = outgoing.get(transition.from) ?? [];
            edges.push(transition);
            outgoing.set(transition.from, edges);
        }
        for (const state of states) {
            addState(state.id);
            for (const transition of outgoing.get(state.id) ?? []) {
                addState(transition.to);
                actions.push({ transition });
            }
        }

        const view = { ...automaton.view };
        automaton.states = [];
        automaton.transitions = [];
        automaton.start = null;
        this.canvas.active = new Set();
        this.canvas.render();

        const progress = ModalManager.startProgress("Building NFA from regex", "Applying Thompson's construction…");
        let organized = false;
        try {
            const duration = 1600;
            const startTime = performance.now();
            let processed = 0;
            let lastRender = startTime;
            let layoutTemperature = 24;
            await this.#pause(duration, () => {
                const now = performance.now();
                if (now - lastRender < 70 && now - startTime < duration) return;
                lastRender = now;
                const elapsed = Math.min(duration, now - startTime);
                const target = Math.ceil((actions.length * elapsed) / duration);
                let addedState = false;
                while (processed < target) {
                    const action = actions[processed++];
                    if ("state" in action) {
                        automaton.states.push(action.state);
                        if (automaton.start === null && action.state.id === start) automaton.start = start;
                        this.canvas.active = new Set([action.state.id]);
                        addedState = true;
                    } else {
                        automaton.transitions.push(action.transition);
                    }
                }
                if (addedState) layoutTemperature = Math.max(layoutTemperature, 18);
                if (automaton.states.length > 1) {
                    layoutStep(automaton, layoutTemperature);
                    layoutTemperature = Math.max(1, layoutTemperature - 0.8);
                }
                this.canvas.render();
                progress.update(
                    `Building and organizing NFA: ${processed} of ${actions.length} components`,
                    elapsed / duration,
                );
            });
            while (processed < actions.length) {
                const action = actions[processed++];
                if ("state" in action) {
                    automaton.states.push(action.state);
                    if (automaton.start === null && action.state.id === start) automaton.start = start;
                } else {
                    automaton.transitions.push(action.transition);
                }
            }
            this.organizeNow();
            organized = true;
        } catch (error) {
            this.setHint(`Thompson construction animation failed: ${error instanceof Error ? error.message : String(error)}`);
        } finally {
            automaton.states = states;
            automaton.transitions = transitions;
            automaton.start = start;
            if (!organized) automaton.view = view;
            this.canvas.active = new Set();
            this.canvas.render();
            this.changed();
            progress.close();
        }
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
        if (a.type === "pushdown") {
            const pda = ensurePda(a);
            const pattern = /^\s*(ε|epsilon|[^,\s]+)\s*,\s*([^,\s]+)\s*→\s*(.*?)\s*$/i;
            const parseTransition = (value: string) => {
                const match = pattern.exec(value);
                if (!match) return null;
                const normalizeEpsilon = (symbol: string) =>
                    symbol === EPSILON || symbol.toLowerCase() === "epsilon" ? "" : symbol;
                return {
                    inputSymbol: normalizeEpsilon(match[1]),
                    popSymbol: normalizeEpsilon(match[2]),
                    pushString: normalizeEpsilon(match[3].trim()),
                };
            };
            const initialStackSymbol = pda.initialStackSymbol ?? EPSILON;
            const raw = await ModalManager.askText(
                `Transition ${from} → ${toId}\nFormat: input, pop → push. Use ε for no input, no pop, or no push.`,
                `${pda.inputAlphabet[0] ?? EPSILON}, ${initialStackSymbol} → ${initialStackSymbol}`,
                (value) => {
                    const transition = parseTransition(value);
                    if (!transition) return "Use the format: input, pop → push.";
                    if (transition.inputSymbol && !pda.inputAlphabet.includes(transition.inputSymbol))
                        return `Input symbol "${transition.inputSymbol}" is not in the input alphabet.`;
                    if (transition.popSymbol && !pda.stackAlphabet.includes(transition.popSymbol))
                        return `Stack symbol "${transition.popSymbol}" is not in the stack alphabet.`;
                    if (Array.from(transition.pushString).some((symbol) => !pda.stackAlphabet.includes(symbol)))
                        return "The pushed string must use only stack alphabet symbols.";
                    return null;
                },
                false,
                true,
            );
            if (raw === null) return;
            const transition = parseTransition(raw)!;
            addPdaTransition(
                pda,
                from,
                toId,
                transition.inputSymbol,
                transition.popSymbol,
                transition.pushString,
            );
            this.changed();
            return;
        }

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

    static setPdaInputAlphabet(input: HTMLInputElement) {
        const a = this.current;
        if (a.type !== "pushdown") return;
        const pda = ensurePda(a);
        const next = parseAlphabet(input.value);
        if (next.length) {
            pda.inputAlphabet = next;
            a.alphabet = [...next];
            const before = pda.transitions.length;
            pda.transitions = pda.transitions.filter((transition) => !transition.inputSymbol || next.includes(transition.inputSymbol));
            if (pda.transitions.length < before) this.setHint("Removed PDA transitions that used symbols outside the input alphabet.");
        }
        input.value = pda.inputAlphabet.join(", ");
        this.changed();
    }

    static setPdaStackAlphabet(input: HTMLInputElement) {
        const a = this.current;
        if (a.type !== "pushdown") return;
        const pda = ensurePda(a);
        const next = parseAlphabet(input.value);
        if (next.length) {
            pda.stackAlphabet = next;
            if (pda.initialStackSymbol && !next.includes(pda.initialStackSymbol)) pda.initialStackSymbol = null;
            const before = pda.transitions.length;
            pda.transitions = pda.transitions.filter(
                (transition) =>
                    (!transition.popSymbol || next.includes(transition.popSymbol)) &&
                    Array.from(transition.pushString).every((symbol) => next.includes(symbol)),
            );
            if (pda.transitions.length < before) this.setHint("Removed PDA transitions that used symbols outside the stack alphabet.");
        }
        input.value = pda.stackAlphabet.join(", ");
        this.changed();
    }

    static setPdaInitialStackSymbol(input: HTMLInputElement) {
        const a = this.current;
        if (a.type !== "pushdown") return;
        const pda = ensurePda(a);
        const value = input.value.trim();
        if (!value) {
            pda.initialStackSymbol = null;
            this.changed();
            return;
        }
        const symbol = Array.from(value);
        if (symbol.length !== 1 || !pda.stackAlphabet.includes(symbol[0])) {
            input.value = pda.initialStackSymbol ?? "";
            this.setHint("The initial stack symbol must be one symbol from the stack alphabet.");
            return;
        }
        pda.initialStackSymbol = symbol[0];
        this.changed();
    }

    // ---------- layout & transformations ----------

    static organize() {
        const a = this.current;
        const token = ++this.layoutToken;
        const total = 300;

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
        for (let i = 0; i < total; i++) layoutStep(a, 60 * (1 - i / total) + 1);
        levelLayout(a);
        this.canvas.fitView();
    }

    static async convertToDfa() {
        const { automaton, steps } = toDfaWithSteps(this.current);
        if (!SettingsManager.skipSteps && !(await ModalManager.showDfaSteps(steps))) return;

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

    static async #animateDfaConversion(
        dfa: Automaton,
        steps: DfaConstructionStep[],
        progressText = {
            title: "Converting NFA to DFA",
            preparing: "Preparing conversion…",
            complete: "Conversion complete.",
            failure: "DFA conversion animation failed",
        },
        clearHistoryOnComplete = false,
    ) {
        if (steps.length === 0) {
            this.openAutomaton(dfa, false);
            return;
        }

        const sourceId = this.activeId;
        const tablePanel = $("table-panel");
        const tableWasVisible = !tablePanel.hidden;
        const progress = ModalManager.startProgress(progressText.title, progressText.preparing);

        try {
            const stateCount = dfa.states.length;
            const initialRadius = Math.max(80, (stateCount * 80) / (Math.PI * 2));
            dfa.states.forEach((state, index) => {
                const angle = (index / stateCount) * Math.PI * 2;
                state.x = Math.cos(angle) * initialRadius;
                state.y = Math.sin(angle) * initialRadius;
            });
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
            let layoutTemperature = 3;
            let lastLayoutAt = 0;
            const constructionProgress = (value: number) => (value * 0.9) / totalPhases;
            const updateLayout = () => {
                const now = performance.now();
                if (dfa.states.length > 1 && now - lastLayoutAt >= 33) {
                    lastLayoutAt = now;
                    layoutStep(dfa, layoutTemperature);
                    layoutTemperature = Math.max(1, layoutTemperature - 0.02);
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
            this.organizeNow();
            this.changed();
            if (clearHistoryOnComplete) HistoryManager.clearCurrent();
            progress.update(progressText.complete, 1);
        } catch (error) {
            const index = this.tabs.findIndex((tab) => tab.id === dfa.id);
            if (index >= 0) this.tabs.splice(index, 1);
            if (this.tabs.some((tab) => tab.id === sourceId)) this.selectTab(sourceId);
            const message = error instanceof Error ? error.message : String(error);
            this.setHint(`${progressText.failure}: ${message}`);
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

    static async minimizeCurrent() {
        const a = this.current;

        if (!classify(a).deterministic) return this.setHint("Minimization needs a DFA. Use Convert to DFA first.");

        const { automaton, refinementSteps, constructionSteps } = minimizeDfaWithSteps(a);
        if (!SettingsManager.skipSteps && !(await ModalManager.showMinimizationSteps(refinementSteps))) return;

        await this.#animateDfaConversion(automaton, constructionSteps, {
            title: "Minimizing DFA",
            preparing: "Preparing minimization…",
            complete: "Minimization complete.",
            failure: "DFA minimization animation failed",
        }, true);
    }

    // ---------- wiring ----------

    static listen() {
        $("alphabet").addEventListener("change", (e) => this.setAlphabet(e.target as HTMLInputElement));
        $("pda-input-alphabet").addEventListener("change", (e) =>
            this.setPdaInputAlphabet(e.target as HTMLInputElement),
        );
        $("pda-stack-alphabet").addEventListener("change", (e) =>
            this.setPdaStackAlphabet(e.target as HTMLInputElement),
        );
        $("pda-initial-stack").addEventListener("change", (e) =>
            this.setPdaInitialStackSymbol(e.target as HTMLInputElement),
        );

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
