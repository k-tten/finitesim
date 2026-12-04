import { generateAccepted, toGrammar, toRegex } from "./analysis";
import { FsmCanvas, Hit, StateColor } from "./canvas";
import { fromGrammar, fromRegex } from "./convert";
import { layoutStep, levelLayout } from "./layout";
import {
    Automaton,
    EPSILON,
    Sim,
    SimStatus,
    addState,
    addTransition,
    classify,
    completeness,
    createAutomaton,
    getState,
    makeComplete,
    minimizeDfa,
    move,
    stepEdges,
    parseAlphabet,
    removeState,
    runInstant,
    simStatus,
    startSim,
    stepSim,
    toDfa,
} from "./model";
import { importJson, exportJson, shareUrl, sharedJson } from "./serialize";
import { loadSaved, save } from "./storage";
import { askText, confirmDialog, showMenu } from "./ui";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const ioMenu = document.getElementById("iomenu") as HTMLDetailsElement;
ioMenu.addEventListener("click", (e) => {
    if ((e.target as HTMLElement).closest("button")) ioMenu.open = false;
});
document.addEventListener("pointerdown", (e) => {
    if (!ioMenu.contains(e.target as Node)) ioMenu.open = false;
});

const saved = loadSaved();
const tabs: Automaton[] = saved?.tabs ?? [createAutomaton("Automaton 1")];
let activeId = saved && tabs.some((t) => t.id === saved.active) ? saved.active : tabs[0].id;
let sim: Sim | null = null;
let layoutToken = 0;

const current = () => tabs.find((t) => t.id === activeId)!;

const canvas = new FsmCanvas($("canvas") as HTMLCanvasElement, {
    onChange: () => {
        record();
        persist();
    },
    onContext: (x, y, hit, world) => openMenu(x, y, hit, world),
    onLinkTarget: (id) => void finishLink(id),
});

function persist(): void {
    save({ tabs, active: activeId });
}

// ---------- undo / redo ----------

const HISTORY_LIMIT = 100;
interface History {
    stack: string[];
    index: number;
}
const histories = new Map<string, History>();

/** Snapshot of the editable content (view pan/zoom is intentionally excluded). */
function snapshot(a: Automaton): string {
    return JSON.stringify({ alphabet: a.alphabet, states: a.states, transitions: a.transitions, start: a.start });
}

function getHistory(): History {
    const a = current();
    let h = histories.get(a.id);
    if (!h) {
        h = { stack: [snapshot(a)], index: 0 };
        histories.set(a.id, h);
    }
    return h;
}

/** Pushes the current content as a new history entry if it differs from the latest one. */
function record(): void {
    const h = getHistory();
    const snap = snapshot(current());
    if (snap === h.stack[h.index]) return;
    h.stack.length = h.index + 1;
    h.stack.push(snap);
    if (h.stack.length > HISTORY_LIMIT) h.stack.shift();
    h.index = h.stack.length - 1;
    refreshUndoButtons();
}

function refreshUndoButtons(): void {
    const h = getHistory();
    ($("undo") as HTMLButtonElement).disabled = h.index === 0;
    ($("redo") as HTMLButtonElement).disabled = h.index >= h.stack.length - 1;
}

function stepHistory(delta: number): void {
    const h = getHistory();
    const next = h.index + delta;
    if (next < 0 || next >= h.stack.length) return;
    layoutToken++;
    cancelLink();
    h.index = next;
    Object.assign(current(), JSON.parse(h.stack[next]));
    changed(false);
}
const undo = () => stepHistory(-1);
const redo = () => stepHistory(1);

/** Called after any structural change to the automaton. */
function changed(addHistory = true): void {
    if (addHistory) record();
    refreshUndoButtons();
    resetSim();
    refreshToolbar();
    canvas.render();
    persist();
}

function refreshToolbar(): void {
    const a = current();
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

function setHint(text: string, link = false): void {
    const h = $("hint");
    h.textContent = text;
    h.className = link ? "link" : "";
}

function cancelLink(): void {
    canvas.linkFrom = null;
    setHint("Right-click for options. Drag to pan, scroll to zoom.");
    canvas.render();
}

// ---------- tabs ----------

function renderTabs(): void {
    const bar = $("tabs");
    bar.replaceChildren();
    for (const t of tabs) {
        const el = document.createElement("div");
        el.className = `tab${t.id === activeId ? " active" : ""}`;
        el.textContent = t.name;
        el.title = "Double-click to rename";
        el.addEventListener("click", () => t.id !== activeId && selectTab(t.id));
        el.addEventListener("dblclick", async () => {
            const name = await askText("Rename automaton", t.name);
            if (name?.trim()) {
                t.name = name.trim();
                renderTabs();
                persist();
            }
        });
        if (tabs.length > 1) {
            const x = document.createElement("button");
            x.className = "x";
            x.textContent = "×";
            x.title = "Close tab";
            x.addEventListener("click", async (e) => {
                e.stopPropagation();
                if (await confirmDialog(`Delete "${t.name}"? This cannot be undone.`)) closeTab(t.id);
            });
            el.appendChild(x);
        }
        bar.appendChild(el);
    }
    const add = document.createElement("button");
    add.id = "addtab";
    add.textContent = "+";
    add.title = "New automaton";
    add.addEventListener("click", () => {
        const a = createAutomaton(`Automaton ${tabs.length + 1}`);
        tabs.push(a);
        selectTab(a.id);
    });
    bar.appendChild(add);
}

function selectTab(id: string): void {
    layoutToken++;
    cancelLink();
    activeId = id;
    renderTabs();
    canvas.setAutomaton(current());
    if (current().states.length === 0) canvas.fit();
    $("genlist").replaceChildren();
    $("grammar").textContent = "";
    $("regex").textContent = "";
    changed();
}

function closeTab(id: string): void {
    const i = tabs.findIndex((t) => t.id === id);
    tabs.splice(i, 1);
    if (id === activeId) selectTab(tabs[Math.max(0, i - 1)].id);
    else {
        renderTabs();
        persist();
    }
}

// ---------- context menu & editing ----------

function openMenu(x: number, y: number, hit: Hit, world: { x: number; y: number }): void {
    const a = current();
    if (canvas.linkFrom) return;
    if (hit.kind === "state") {
        const s = getState(a, hit.id)!;
        showMenu(x, y, [
            {
                label: s.accepting ? "Make non-accepting" : "Make accepting",
                action: () => {
                    s.accepting = !s.accepting;
                    changed();
                },
            },
            {
                label: "Add transition…",
                action: () => {
                    canvas.linkFrom = s.id;
                    setHint(`Click the target state for the transition from ${s.id} (Esc to cancel)`, true);
                },
            },
            {
                label: "Set as start state",
                action: () => {
                    a.start = s.id;
                    changed();
                },
            },
            {
                label: "Delete state",
                action: () => {
                    removeState(a, s.id);
                    changed();
                },
            },
        ]);
    } else if (hit.kind === "edge") {
        showMenu(x, y, [
            {
                label: "Delete transition(s)",
                action: () => {
                    a.transitions = a.transitions.filter((t) => !(t.from === hit.from && t.to === hit.to));
                    changed();
                },
            },
        ]);
    } else {
        showMenu(x, y, [
            {
                label: "Add state",
                action: () => {
                    addState(a, world.x, world.y);
                    changed();
                },
            },
            ...(a.states.length && !classify(a).deterministic ? [{ label: "Convert to DFA", action: convertToDfa }] : []),
            ...(a.states.length && !completeness(a).complete ? [{ label: "Make complete", action: completeCurrent }] : []),
            ...(a.states.length && classify(a).deterministic ? [{ label: "Minimize DFA", action: minimizeCurrent }] : []),
            { label: "Organize layout", action: organize },
            { label: "Fit view", action: () => canvas.fit() },
        ]);
    }
}

async function finishLink(toId: string): Promise<void> {
    const from = canvas.linkFrom;
    if (!from) return;
    cancelLink();
    const a = current();
    const parse = (v: string) =>
        v
            .split(",")
            .map((p) => p.trim())
            .filter((p) => p.length > 0);
    const raw = await askText(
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
    changed();
}

window.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && canvas.linkFrom) return cancelLink();
    const t = e.target as HTMLElement;
    if (t.closest("input, textarea, select, [contenteditable], dialog")) return;
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();
    if (mod && !e.altKey) {
        if (key === "z") {
            e.preventDefault();
            e.shiftKey ? redo() : undo();
        } else if (key === "y") {
            e.preventDefault();
            redo();
        }
    } else if (!mod && !e.altKey && !e.shiftKey) {
        if (key === "f") canvas.fit();
        else if (key === "o") organize();
    }
});

$("undo").addEventListener("click", undo);
$("redo").addEventListener("click", redo);

$("alphabet").addEventListener("change", (e) => {
    const a = current();
    const input = e.target as HTMLInputElement;
    const next = parseAlphabet(input.value);
    if (next.length) {
        a.alphabet = next;
        const before = a.transitions.length;
        a.transitions = a.transitions.filter((t) => t.symbol === "" || next.includes(t.symbol));
        if (a.transitions.length < before) setHint("Removed transitions that used symbols outside the alphabet.");
    }
    input.value = a.alphabet.join(", ");
    changed();
});

// ---------- layout ----------

function organize(): void {
    const a = current();
    const token = ++layoutToken;
    let i = 0;
    const total = 300;
    const frame = () => {
        if (token !== layoutToken) return;
        for (let k = 0; k < 4 && i < total; k++, i++) layoutStep(a, 60 * (1 - i / total) + 1);
        canvas.render();
        if (i < total) requestAnimationFrame(frame);
        else {
            levelLayout(a);
            canvas.fit();
        }
    };
    frame();
}

function convertToDfa(): void {
    const dfa = toDfa(current());
    tabs.push(dfa);
    selectTab(dfa.id);
    organize();
}

function completeCurrent(): void {
    const done = makeComplete(current());
    if (!done) return setHint("Already complete.");
    openAutomaton(done, false);
}

function minimizeCurrent(): void {
    const a = current();
    if (!classify(a).deterministic) return setHint("Minimization needs a DFA. Use Convert to DFA first.");
    openAutomaton(minimizeDfa(a), true);
}
$("todfa").addEventListener("click", convertToDfa);
$("complete").addEventListener("click", completeCurrent);
$("minimize").addEventListener("click", minimizeCurrent);
$("organize").addEventListener("click", organize);
$("fit").addEventListener("click", () => canvas.fit());

// ---------- import / export ----------

$("export").addEventListener("click", () => {
    const a = current();
    const url = URL.createObjectURL(new Blob([exportJson(a)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${a.name.replace(/[^\w.-]+/g, "_") || "automaton"}.json`;
    link.click();
    URL.revokeObjectURL(url);
});

/** Adds a deserialized automaton as a new tab; shared by file import (and future AI generation). */
function openImported(text: string): void {
    const { automaton, needsLayout } = importJson(text);
    openAutomaton(automaton, needsLayout);
}

function openAutomaton(automaton: Automaton, needsLayout: boolean): void {
    tabs.push(automaton);
    selectTab(automaton.id);
    if (needsLayout) organize();
    else canvas.fit();
}

/** Asks for text, validating with the converter so errors show inline in the dialog. */
async function buildFrom(message: string, convert: (text: string) => Automaton, multiline: boolean): Promise<void> {
    const text = await askText(
        message,
        "",
        (v) => {
            try {
                convert(v);
                return null;
            } catch (err) {
                return (err as Error).message;
            }
        },
        multiline,
    );
    if (text === null) return;
    openAutomaton(convert(text), true);
}

$("fromregex").addEventListener("click", () =>
    buildFrom(
        "Regex (symbols are any characters; supports | * + ? ( ) [a-z] . {n,m} ε ∅ and \\ to escape)",
        fromRegex,
        false,
    ),
);
$("fromgrammar").addEventListener("click", () =>
    buildFrom(
        "Regular grammar, one rule per line, e.g.\nS -> 0 S | 1 A | ε\nA -> 1 S\nUppercase letters are nonterminals; " +
            "everything else is a terminal. The first rule's left side is the start (or add 'Start: X').",
        fromGrammar,
        true,
    ),
);

$("import").addEventListener("click", () => ($("importfile") as HTMLInputElement).click());
$("importfile").addEventListener("change", async (e) => {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = "";
    if (!file) return;
    try {
        openImported(await file.text());
    } catch (err) {
        alert(`Import failed: ${(err as Error).message}`);
    }
});

$("copyjson").addEventListener("click", async () => {
    try {
        await navigator.clipboard.writeText(exportJson(current()));
        setHint("Copied JSON to clipboard.");
    } catch {
        alert("Could not access the clipboard.");
    }
});

$("copylink").addEventListener("click", async () => {
    try {
        await navigator.clipboard.writeText(await shareUrl(current(), location.href));
        setHint("Copied link to clipboard.");
    } catch {
        alert("Could not access the clipboard.");
    }
});

$("pastejson").addEventListener("click", async () => {
    let text: string | null = null;
    try {
        text = await navigator.clipboard.readText();
    } catch {
        text = window.prompt("Paste automaton JSON:");
    }
    if (!text || !text.trim()) return;
    try {
        openImported(text);
    } catch (err) {
        alert(`Paste failed: ${(err as Error).message}`);
    }
});

// ---------- simulation ----------

const PHASE_MS = 1000;
let playToken = 0;
let showToken = 0;
let animToken = 0;
let animFrame = 0;
let animDone: (() => void) | null = null;

/** Stops an animation where it is; its pending promise resolves so callers can jump to the final state. */
function cancelAnim(): void {
    animToken++;
    cancelAnimationFrame(animFrame);
    canvas.anim = null;
    animDone?.();
    animDone = null;
}

function stopPlayer(): void {
    playToken++;
    cancelAnim();
}

const BLUE = [59, 130, 246];
const GREEN = [22, 163, 74];
const mix = (k: number) => `rgb(${BLUE.map((c, i) => Math.round(c + (GREEN[i] - c) * k)).join(",")})`;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const ease = (x: number) => x * x * (3 - 2 * x);

/**
 * Animates one step: the previous circle drains towards the arrow, the arrow fills, and the next circle fills.
 * ε-edges get a second pass. If the run is accepted, accepting states then fade to green.
 */
function animateStep(a: Automaton, s: Sim, status: SimStatus): Promise<void> {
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
            canvas.activeColor = "#3b82f6";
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
            ms: 700,
            draw: (u) => {
                canvas.anim = null;
                canvas.active = final;
                const k = ease(u);
                canvas.activeColor = (id) => (getState(a, id)?.accepting ? mix(k) : "#3b82f6");
            },
        });
    }
    if (stages.length === 0) return Promise.resolve();
    const token = ++animToken;
    return new Promise((resolve) => {
        animDone = resolve;
        let i = 0;
        let start = performance.now();
        const frame = (now: number) => {
            if (token !== animToken) return;
            const u = clamp01((now - start) / stages[i].ms);
            stages[i].draw(u);
            canvas.render();
            if (u >= 1 && ++i >= stages.length) {
                canvas.anim = null;
                animDone = null;
                resolve();
                return;
            }
            if (u >= 1) start = now;
            animFrame = requestAnimationFrame(frame);
        };
        animFrame = requestAnimationFrame(frame);
    });
}
const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));
function resetSim(): void {
    stopPlayer();
    sim = null;
    canvas.active = new Set();
    $("tape").replaceChildren();
    const r = $("result");
    r.textContent = "";
    r.className = "";
    canvas.render();
}

/** Accepted: only accepting active states turn green; other live branches stay blue. */
function simColor(a: Automaton, status: SimStatus): StateColor {
    if (status === "rejected") return "#dc2626";
    if (status === "running") return "#3b82f6";
    return (id) => (getState(a, id)?.accepting ? "#16a34a" : "#3b82f6");
}

async function showSim(animate = false): Promise<void> {
    if (!sim) return;
    const s = sim;
    const a = current();
    const token = ++showToken;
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
    if (animate && s.pos > 0) {
        const r = $("result");
        r.textContent = "";
        r.className = "";
        await animateStep(a, s, status);
        if (token !== showToken || sim !== s) return;
    }
    canvas.active = s.history[s.pos];
    canvas.activeColor = simColor(a, status);
    const r = $("result");
    r.textContent = status === "accepted" ? "Accepted ✓" : status === "rejected" ? "Not accepted ✗" : "";
    r.className = status === "accepted" ? "ok" : status === "rejected" ? "bad" : "";
    canvas.render();
}

function readInput(): string | null {
    const a = current();
    const text = ($("input") as HTMLInputElement).value;
    const r = $("result");
    if (!a.start) {
        r.textContent = "Add a state first (the first state is the start state).";
        r.className = "bad";
        return null;
    }
    const bad = Array.from(text).filter((c) => !a.alphabet.includes(c));
    if (bad.length) {
        r.textContent = `Not in alphabet: ${[...new Set(bad)].join(", ")}`;
        r.className = "bad";
        return null;
    }
    return text;
}

$("run").addEventListener("click", async () => {
    const text = readInput();
    if (text === null) return;
    stopPlayer();
    const a = current();
    if (($("stepmode") as HTMLInputElement).checked) {
        const token = ++playToken;
        const s = startSim(a, text);
        sim = s;
        await showSim();
        while (token === playToken && sim === s) {
            await sleep(350);
            if (token !== playToken || sim !== s || !stepSim(a, s)) break;
            await showSim(true);
        }
    } else {
        sim = runInstant(a, text).sim;
        void showSim();
    }
});

$("step").addEventListener("click", () => {
    const a = current();
    stopPlayer();
    if (!sim) {
        const text = readInput();
        if (text === null) return;
        sim = startSim(a, text);
        void showSim();
        return;
    }
    const moved = stepSim(a, sim);
    void showSim(moved);
});

$("reset").addEventListener("click", resetSim);

// ---------- image export ----------

function download(c: HTMLCanvasElement, name: string): void {
    c.toBlob((blob) => {
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `${name.replace(/[^\w.-]+/g, "_") || "automaton"}.png`;
        link.click();
        URL.revokeObjectURL(url);
    }, "image/png");
}

function stepSnapshot(a: Automaton, s: Sim, pos: number): HTMLCanvasElement {
    const view: Sim = { ...s, pos };
    const status = simStatus(a, view);
    const verdict = status === "accepted" ? " — Accepted" : status === "rejected" ? " — Not accepted" : "";
    return canvas.snapshot(
        s.history[pos],
        simColor(a, status),
        { chars: s.input, pos, info: `Step ${pos} of ${s.input.length}${verdict}` },
    );
}

$("saveimg").addEventListener("click", () => download(canvas.snapshot(new Set(), "", null), current().name));

$("savestep").addEventListener("click", () => {
    const a = current();
    if (!sim) {
        const text = readInput();
        if (text === null) return;
        sim = startSim(a, text);
        void showSim();
    }
    download(stepSnapshot(a, sim, sim.pos), `${a.name}-step${sim.pos}`);
});

$("saveall").addEventListener("click", () => {
    const a = current();
    const text = readInput();
    if (text === null) return;
    const full = runInstant(a, text).sim;
    const tiles = full.history.map((_, i) => stepSnapshot(a, full, i));
    const cols = Math.min(3, tiles.length);
    const rows = Math.ceil(tiles.length / cols);
    const tw = Math.max(...tiles.map((t) => t.width));
    const th = Math.max(...tiles.map((t) => t.height));
    const out = document.createElement("canvas");
    out.width = tw * cols;
    out.height = th * rows;
    const ctx = out.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.strokeStyle = "#d1d5db";
    tiles.forEach((t, i) => {
        const x = (i % cols) * tw;
        const y = Math.floor(i / cols) * th;
        ctx.drawImage(t, x, y);
        ctx.strokeRect(x + 0.5, y + 0.5, tw - 1, th - 1);
    });
    download(out, `${a.name}-all-steps`);
});

// ---------- analysis ----------

$("gen").addEventListener("click", () => {
    const a = current();
    const n = Math.max(1, Math.min(50, Number(($("gencount") as HTMLInputElement).value) || 10));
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
});

$("lang").addEventListener("click", () => {
    const a = current();
    $("grammar").textContent = toGrammar(a);
    $("regex").textContent = toRegex(a);
});

// ---------- init ----------

renderTabs();
canvas.setAutomaton(current());
if (!saved) canvas.fit();
refreshToolbar();

// Open an automaton carried by the link, then strip the parameters so a refresh doesn't re-import it.
const linkParams = new URLSearchParams(location.search);
if (linkParams.has("automaton")) {
    const url = new URL(location.href);
    url.searchParams.delete("automaton");
    url.searchParams.delete("name");
    history.replaceState(null, "", url);
    void (async () => {
        try {
            const shared = await sharedJson(`?${linkParams}`);
            if (shared === null) return;
            openImported(shared);
            const name = linkParams.get("name")?.trim();
            if (name) {
                current().name = name.slice(0, 60);
                renderTabs();
                persist();
            }
        } catch (err) {
            setHint(`Could not open the shared automaton: ${(err as Error).message}`);
        }
    })();
}
