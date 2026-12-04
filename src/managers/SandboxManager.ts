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
    toDfa,
} from "../automaton/model";
import { layoutStep, levelLayout } from "../automaton/layout";
import { importJson, sharedJson } from "../automaton/serialize";
import { FsmCanvas } from "../canvas/FsmCanvas";
import { DEFAULT_HINT, MAX_NAME_LENGTH } from "../constants";
import { menu } from "../contextmenu/menu";
import { $ } from "../dom";
import { HistoryManager } from "./HistoryManager";
import { ModalManager } from "./ModalManager";
import { StorageManager } from "./StorageManager";
import { TabsManager } from "./TabsManager";
import { TestingManager } from "./TestingManager";

export class SandboxManager {
    static tabs: Automaton[] = [];

    static activeId = "";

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

        this.canvas = new FsmCanvas($("canvas") as HTMLCanvasElement, {
            onChange: () => {
                HistoryManager.record();

                this.persist();
            },
            onContext: (x, y, hit, world) => menu(x, y, hit, world),
            onLinkTarget: (id) => void this.finishLink(id),
        });

        TabsManager.render();

        this.canvas.setAutomaton(this.current);

        if (!saved) this.canvas.fit();

        this.refreshToolbar();

        this.listen();

        this.openShared();

        return this;
    }

    static persist() {
        StorageManager.save({ tabs: this.tabs, active: this.activeId });
    }

    /** Called after any structural change to the automaton. */
    static changed(addHistory = true) {
        if (addHistory) HistoryManager.record();

        HistoryManager.refresh();

        TestingManager.reset();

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

        let i = 0;

        const frame = () => {
            if (token !== this.layoutToken) return;

            for (let k = 0; k < 4 && i < total; k++, i++) layoutStep(a, 60 * (1 - i / total) + 1);

            this.canvas.render();

            if (i < total) {
                requestAnimationFrame(frame);
            } else {
                levelLayout(a);

                this.canvas.fit();
            }
        };

        frame();
    }

    static convertToDfa() {
        const dfa = toDfa(this.current);

        this.tabs.push(dfa);

        this.selectTab(dfa.id);

        this.organize();
    }

    static completeCurrent() {
        const done = makeComplete(this.current);

        if (!done) return this.setHint("Already complete.");

        this.openAutomaton(done, false);
    }

    static minimizeCurrent() {
        const a = this.current;

        if (!classify(a).deterministic) return this.setHint("Minimization needs a DFA. Use Convert to DFA first.");

        this.openAutomaton(minimizeDfa(a), true);
    }

    // ---------- wiring ----------

    static listen() {
        $("alphabet").addEventListener("change", (e) => this.setAlphabet(e.target as HTMLInputElement));

        $("todfa").addEventListener("click", () => this.convertToDfa());
        $("complete").addEventListener("click", () => this.completeCurrent());
        $("minimize").addEventListener("click", () => this.minimizeCurrent());
        $("organize").addEventListener("click", () => this.organize());
        $("fit").addEventListener("click", () => this.canvas.fit());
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
