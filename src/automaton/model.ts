export interface State {
    id: string;
    x: number;
    y: number;
    accepting: boolean;
}

/** An empty symbol denotes an epsilon transition. */
export interface Transition {
    from: string;
    to: string;
    symbol: string;
}

export interface PdaTransition {
    from: string;
    to: string;
    /** Empty means the transition consumes no input. */
    inputSymbol: string;
    /** Empty means the transition does not pop a stack symbol. */
    popSymbol: string;
    /** Empty means the transition pushes no symbols. */
    pushString: string;
}

export interface PdaData {
    inputAlphabet: string[];
    stackAlphabet: string[];
    initialStackSymbol: string | null;
    transitions: PdaTransition[];
}

export interface View {
    x: number;
    y: number;
    zoom: number;
}

export type AutomatonType = "finite" | "pushdown";

export interface Automaton {
    id: string;
    name: string;
    type: AutomatonType;
    alphabet: string[];
    states: State[];
    transitions: Transition[];
    start: string | null;
    view: View;
    pda?: PdaData;
}

export const EPSILON = "ε";

export function createAutomaton(name: string, type: AutomatonType = "finite"): Automaton {
    const automaton: Automaton = {
        id: Math.random().toString(36).slice(2, 10),
        name,
        type,
        alphabet: ["0", "1"],
        states: [],
        transitions: [],
        start: null,
        view: { x: 0, y: 0, zoom: 1 },
    };
    if (type === "pushdown") automaton.pda = createPdaData(automaton.alphabet);
    return automaton;
}

export function createPdaData(inputAlphabet: string[] = ["0", "1"], initialStackSymbol: string | null = null): PdaData {
    return {
        inputAlphabet: [...inputAlphabet],
        stackAlphabet: ["Z"],
        initialStackSymbol,
        transitions: [],
    };
}

/** Ensures older stored pushdown automata have PDA fields while preserving their existing edges. */
export function ensurePda(a: Automaton): PdaData {
    if (!a.pda) {
        const legacyInitialStackSymbol = "Z";
        a.pda = createPdaData(a.alphabet, legacyInitialStackSymbol);
        a.pda.transitions = a.transitions.map((transition) => ({
            from: transition.from,
            to: transition.to,
            inputSymbol: transition.symbol,
            popSymbol: legacyInitialStackSymbol,
            pushString: legacyInitialStackSymbol,
        }));
        a.transitions = [];
    }
    a.alphabet = [...a.pda.inputAlphabet];
    return a.pda;
}

export function parseAlphabet(text: string): string[] {
    const out: string[] = [];
    for (const ch of Array.from(text)) {
        if (/[\s,]/.test(ch) || ch === EPSILON) continue;
        if (!out.includes(ch)) out.push(ch);
    }
    return out;
}

export function getState(a: Automaton, id: string): State | undefined {
    return a.states.find((s) => s.id === id);
}

export const MIN_STATE_DISTANCE = 70;

/** Pushes a state out of any state it overlaps. */
export function separate(a: Automaton, s: State): void {
    for (let pass = 0; pass < 4; pass++) {
        let moved = false;
        for (const o of a.states) {
            if (o === s) continue;
            let dx = s.x - o.x;
            let dy = s.y - o.y;
            let d = Math.hypot(dx, dy);
            if (d >= MIN_STATE_DISTANCE) continue;
            if (d < 0.01) {
                dx = 1;
                dy = 0;
                d = 1;
            }
            s.x = o.x + (dx / d) * MIN_STATE_DISTANCE;
            s.y = o.y + (dy / d) * MIN_STATE_DISTANCE;
            moved = true;
        }
        if (!moved) break;
    }
}

export function addState(a: Automaton, x: number, y: number): State {
    const next = a.states.reduce((m, s) => Math.max(m, Number(s.id.slice(1)) + 1), 0);
    const state: State = { id: `s${next}`, x, y, accepting: false };
    separate(a, state);
    a.states.push(state);
    if (a.start === null) a.start = state.id;
    return state;
}

export function removeState(a: Automaton, id: string): void {
    a.states = a.states.filter((s) => s.id !== id);
    a.transitions = a.transitions.filter((t) => t.from !== id && t.to !== id);
    if (a.pda) a.pda.transitions = a.pda.transitions.filter((t) => t.from !== id && t.to !== id);
    if (a.start === id) a.start = a.states[0]?.id ?? null;
    // States are kept in creation order, so renumber them to s0..s(n-1).
    const rename = new Map(a.states.map((s, i) => [s.id, `s${i}`]));
    for (const t of a.transitions) {
        t.from = rename.get(t.from)!;
        t.to = rename.get(t.to)!;
    }
    for (const t of a.pda?.transitions ?? []) {
        t.from = rename.get(t.from)!;
        t.to = rename.get(t.to)!;
    }
    if (a.start) a.start = rename.get(a.start)!;
    for (const s of a.states) s.id = rename.get(s.id)!;
}

export function addTransition(a: Automaton, from: string, to: string, symbol: string): boolean {
    if (a.transitions.some((t) => t.from === from && t.to === to && t.symbol === symbol)) return false;
    a.transitions.push({ from, to, symbol });
    return true;
}

export function addPdaTransition(
    pda: PdaData,
    from: string,
    to: string,
    inputSymbol: string,
    popSymbol: string,
    pushString: string,
): boolean {
    if (
        pda.transitions.some(
            (transition) =>
                transition.from === from &&
                transition.to === to &&
                transition.inputSymbol === inputSymbol &&
                transition.popSymbol === popSymbol &&
                transition.pushString === pushString,
        )
    ) {
        return false;
    }
    pda.transitions.push({ from, to, inputSymbol, popSymbol, pushString });
    return true;
}

export function formatPdaTransition(transition: PdaTransition): string {
    return `${transition.inputSymbol || EPSILON}, ${transition.popSymbol || EPSILON} → ${transition.pushString || EPSILON}`;
}

export interface Classification {
    deterministic: boolean;
    reasons: string[];
}

export function classifyPda(pda: PdaData): Classification {
    const reasons: string[] = [];
    const moves = new Map<string, Map<string, Set<string>>>();
    for (const transition of pda.transitions) {
        const stackTops = transition.popSymbol ? [transition.popSymbol] : ["", ...pda.stackAlphabet];
        for (const stackTop of stackTops) {
            const key = `${transition.from}\u0000${stackTop}`;
            const byInput = moves.get(key) ?? new Map<string, Set<string>>();
            const signatures = byInput.get(transition.inputSymbol) ?? new Set<string>();
            signatures.add(`${transition.popSymbol}\u0000${transition.to}\u0000${transition.pushString}`);
            byInput.set(transition.inputSymbol, signatures);
            moves.set(key, byInput);
        }
    }
    for (const [key, byInput] of moves) {
        const [state, stackTop] = key.split("\u0000");
        const stackDescription = stackTop ? `stack top '${stackTop}'` : "an empty stack";
        for (const [input, signatures] of byInput) {
            if (signatures.size > 1) {
                reasons.push(`${state} with ${stackDescription} on '${input || EPSILON}' has multiple moves`);
            }
        }
        if (byInput.has("") && [...byInput.keys()].some((input) => input !== "")) {
            reasons.push(`${state} with ${stackDescription} has both an ε-move and an input-consuming move`);
        }
    }
    return { deterministic: reasons.length === 0, reasons };
}

/** Nondeterministic iff there is an epsilon transition or a (state, symbol) pair with several targets. */
export function classify(a: Automaton): Classification {
    if (a.type === "pushdown") return classifyPda(a.pda ?? createPdaData(a.alphabet));
    const reasons: string[] = [];
    const targets = new Map<string, Set<string>>();
    for (const t of a.transitions) {
        if (t.symbol === "") {
            reasons.push(`ε-transition ${t.from} → ${t.to}`);
            continue;
        }
        const key = `${t.from}\u0000${t.symbol}`;
        if (!targets.has(key)) targets.set(key, new Set());
        targets.get(key)!.add(t.to);
    }
    for (const [key, set] of targets) {
        if (set.size > 1) {
            const [from, symbol] = key.split("\u0000");
            reasons.push(`${from} on '${symbol}' branches to ${[...set].join(", ")}`);
        }
    }
    return { deterministic: reasons.length === 0, reasons };
}

/** Complete iff every state has at least one transition on every alphabet symbol. */
export function completeness(a: Automaton): { complete: boolean; missing: string[] } {
    const have = new Set(a.transitions.map((t) => `${t.from}\u0000${t.symbol}`));
    const missing: string[] = [];
    for (const s of a.states)
        for (const sym of a.alphabet) if (!have.has(`${s.id}\u0000${sym}`)) missing.push(`${s.id} on '${sym}'`);
    return { complete: missing.length === 0, missing };
}

/** Reachable states with no path to an accepting state. */
export function deadStates(a: Automaton): Set<string> {
    if (!a.start) return new Set();

    const reachable = new Set([a.start]);
    const queue = [a.start];
    for (let i = 0; i < queue.length; i++) {
        for (const transition of a.transitions) {
            if (transition.from === queue[i] && !reachable.has(transition.to)) {
                reachable.add(transition.to);
                queue.push(transition.to);
            }
        }
    }

    const canAccept = new Set(a.states.filter((state) => state.accepting).map((state) => state.id));
    const reverse = new Map<string, string[]>();
    for (const transition of a.transitions) {
        const sources = reverse.get(transition.to) ?? [];
        sources.push(transition.from);
        reverse.set(transition.to, sources);
    }
    const acceptingQueue = [...canAccept];
    for (let i = 0; i < acceptingQueue.length; i++) {
        for (const source of reverse.get(acceptingQueue[i]) ?? []) {
            if (!canAccept.has(source)) {
                canAccept.add(source);
                acceptingQueue.push(source);
            }
        }
    }

    return new Set([...reachable].filter((id) => !canAccept.has(id)));
}

const clone = (a: Automaton, name: string): Automaton => ({
    ...JSON.parse(JSON.stringify(a)),
    id: Math.random().toString(36).slice(2, 10),
    name,
});

/** Copy with a non-accepting trap state that receives every missing transition. Null if already complete. */
export function makeComplete(a: Automaton): Automaton | null {
    const { complete } = completeness(a);
    if (complete) return null;
    const out = clone(a, `${a.name} (complete)`);
    const dead = `s${out.states.length}`;
    const maxX = Math.max(...out.states.map((s) => s.x));
    const minY = Math.min(...out.states.map((s) => s.y));
    out.states.push({ id: dead, x: maxX + 120, y: minY - 120, accepting: false });
    const have = new Set(out.transitions.map((t) => `${t.from}\u0000${t.symbol}`));
    for (const s of out.states)
        for (const sym of out.alphabet)
            if (!have.has(`${s.id}\u0000${sym}`)) out.transitions.push({ from: s.id, to: dead, symbol: sym });
    return out;
}

export interface DfaMinimizationStep {
    label: string;
    partitions: string[][];
    stable: boolean;
}

export interface DfaMinimizationResult {
    automaton: Automaton;
    refinementSteps: DfaMinimizationStep[];
    constructionSteps: DfaConstructionStep[];
}

/**
 * Moore partition refinement on the reachable part of a DFA. The trap class is dropped again when the input had
 * no explicit trap handling (i.e. was incomplete), so the result is complete exactly when the input was.
 */
function minimizeDfaInternal(a: Automaton, includeSteps: boolean): DfaMinimizationResult {
    const out = clone(a, `${a.name} (min)`);
    out.states = [];
    out.transitions = [];
    if (!a.start) {
        return {
            automaton: out,
            refinementSteps: includeSteps ? [{ label: "No start state", partitions: [], stable: true }] : [],
            constructionSteps: [],
        };
    }

    const next = new Map<string, string>();
    for (const t of a.transitions) next.set(`${t.from}\u0000${t.symbol}`, t.to);
    const DEAD = "\u0000dead";
    const step = (q: string, c: string) => (q === DEAD ? DEAD : (next.get(`${q}\u0000${c}`) ?? DEAD));

    const reach = [a.start];
    for (let i = 0; i < reach.length; i++)
        for (const c of a.alphabet) {
            const to = step(reach[i], c);
            if (to !== DEAD && !reach.includes(to)) reach.push(to);
        }
    const incomplete = reach.some((q) => a.alphabet.some((c) => step(q, c) === DEAD));

    const acc = new Set(a.states.filter((s) => s.accepting).map((s) => s.id));
    const all = incomplete ? [...reach, DEAD] : reach;
    const snapshot = (partitions: Map<string, number>) => {
        const groups = new Map<number, string[]>();
        for (const q of all) {
            const group = partitions.get(q)!;
            if (!groups.has(group)) groups.set(group, []);
            groups.get(group)!.push(q === DEAD ? "∅ (implicit trap)" : q);
        }
        return [...groups.values()];
    };
    let group = new Map(all.map((q) => [q, acc.has(q) ? 1 : 0]));
    let count = new Set(group.values()).size;
    const refinementSteps: DfaMinimizationStep[] = [];
    if (includeSteps)
        refinementSteps.push({
            label: "Initial partition: accepting and non-accepting states",
            partitions: snapshot(group),
            stable: false,
        });
    let round = 0;
    for (;;) {
        const sigs = new Map<string, number>();
        const nextGroup = new Map<string, number>();
        for (const q of all) {
            const sig = [group.get(q), ...a.alphabet.map((c) => group.get(step(q, c)))].join(",");
            if (!sigs.has(sig)) sigs.set(sig, sigs.size);
            nextGroup.set(q, sigs.get(sig)!);
        }
        const stable = sigs.size === count;
        group = nextGroup;
        round++;
        if (includeSteps)
            refinementSteps.push({
                label: `Refinement ${round}${stable ? " (stable)" : ""}`,
                partitions: snapshot(group),
                stable,
            });
        if (stable) break;
        count = sigs.size;
    }

    const deadGroup = incomplete ? group.get(DEAD)! : -1;
    const startGroup = group.get(a.start)!;
    const dropped = (g: number) => g === deadGroup && g !== startGroup;
    const rep = new Map<number, string>();
    for (const q of reach) if (!rep.has(group.get(q)!)) rep.set(group.get(q)!, q);

    const order = [startGroup];
    for (let i = 0; i < order.length; i++)
        for (const c of a.alphabet) {
            const g = group.get(step(rep.get(order[i])!, c))!;
            if (!dropped(g) && !order.includes(g)) order.push(g);
        }
    const id = (g: number) => `s${order.indexOf(g)}`;
    const members = (g: number) => reach.filter((q) => group.get(q) === g);
    const constructionSteps: DfaConstructionStep[] = [];
    for (const g of order) {
        const states = members(g).map((q) => a.states.find((s) => s.id === q)!);
        out.states.push({
            id: id(g),
            accepting: acc.has(rep.get(g)!),
            x: states.reduce((n, s) => n + s.x, 0) / states.length,
            y: states.reduce((n, s) => n + s.y, 0) / states.length,
        });
        const transitions: DfaConstructionStep["transitions"] = [];
        for (const c of a.alphabet) {
            const to = group.get(step(rep.get(g)!, c))!;
            if (dropped(to)) {
                transitions.push({ symbol: c, target: null, subset: [] });
                continue;
            }
            const target = id(to);
            const subset = members(to);
            out.transitions.push({ from: id(g), to: target, symbol: c });
            transitions.push({ symbol: c, target, subset });
        }
        if (includeSteps)
            constructionSteps.push({
                state: id(g),
                subset: members(g),
                accepting: acc.has(rep.get(g)!),
                transitions,
            });
    }
    out.start = "s0";
    return { automaton: out, refinementSteps, constructionSteps };
}

export function minimizeDfaWithSteps(a: Automaton): DfaMinimizationResult {
    return minimizeDfaInternal(a, true);
}

export function minimizeDfa(a: Automaton): Automaton {
    return minimizeDfaInternal(a, false).automaton;
}

export function isMinimizedDfa(a: Automaton): boolean {
    return minimizeDfaInternal(a, false).automaton.states.length === a.states.length;
}

/** Transition keys ("from\0to") traversed when reading `symbol` from `prev`, and the ε-edges used afterwards. */
export function stepEdges(a: Automaton, prev: Set<string>, symbol: string, next: Set<string>) {
    const symbolEdges = new Set<string>();
    const epsEdges = new Set<string>();
    for (const t of a.transitions) {
        if (t.symbol === symbol && prev.has(t.from)) symbolEdges.add(`${t.from}\u0000${t.to}`);
        else if (t.symbol === "" && next.has(t.from)) epsEdges.add(`${t.from}\u0000${t.to}`);
    }
    return { symbolEdges, epsEdges };
}

export function epsilonClosure(a: Automaton, set: Iterable<string>): Set<string> {
    const out = new Set(set);
    const stack = [...out];
    while (stack.length) {
        const cur = stack.pop()!;
        for (const t of a.transitions) {
            if (t.from === cur && t.symbol === "" && !out.has(t.to)) {
                out.add(t.to);
                stack.push(t.to);
            }
        }
    }
    return out;
}

export function move(a: Automaton, set: Set<string>, symbol: string): Set<string> {
    const next = new Set<string>();
    for (const t of a.transitions) if (set.has(t.from) && t.symbol === symbol) next.add(t.to);
    return epsilonClosure(a, next);
}

export interface DfaConstructionStep {
    state: string;
    subset: string[];
    accepting: boolean;
    transitions: { symbol: string; target: string | null; subset: string[] }[];
}

/** Subset construction. Unreachable and dead (empty) subsets are omitted, so the DFA may be partial. */
function constructDfa(
    a: Automaton,
    includeSteps: boolean,
): { automaton: Automaton; steps: DfaConstructionStep[] } {
    const dfa = createAutomaton(`${a.name} (DFA)`);
    dfa.alphabet = [...a.alphabet];
    const steps: DfaConstructionStep[] = [];
    if (!a.start) return { automaton: dfa, steps };

    const key = (set: Set<string>) => [...set].sort().join(",");
    const ids = new Map<string, string>();
    const sets: Set<string>[] = [];
    const intern = (set: Set<string>): string => {
        const k = key(set);
        if (!ids.has(k)) {
            const st = addState(dfa, 0, 0);
            st.accepting = [...set].some((id) => isAccepting(a, id));
            ids.set(k, st.id);
            sets.push(set);
        }
        return ids.get(k)!;
    };
    intern(epsilonClosure(a, [a.start]));
    for (let i = 0; i < sets.length; i++) {
        const subset = sets[i];
        const from = ids.get(key(subset))!;
        const transitions: DfaConstructionStep["transitions"] | null = includeSteps ? [] : null;
        for (const sym of a.alphabet) {
            const next = move(a, subset, sym);
            if (!next.size) {
                transitions?.push({ symbol: sym, target: null, subset: [] });
                continue;
            }

            const target = intern(next);
            addTransition(dfa, from, target, sym);
            transitions?.push({ symbol: sym, target, subset: [...next].sort() });
        }
        if (transitions) {
            steps.push({
                state: from,
                subset: [...subset].sort(),
                accepting: [...subset].some((id) => isAccepting(a, id)),
                transitions,
            });
        }
    }

    const n = dfa.states.length;
    dfa.states.forEach((s, i) => {
        const ang = (i / n) * Math.PI * 2;
        s.x = Math.cos(ang) * 40 * n;
        s.y = Math.sin(ang) * 40 * n;
    });
    return { automaton: dfa, steps };
}

export function toDfaWithSteps(a: Automaton): { automaton: Automaton; steps: DfaConstructionStep[] } {
    return constructDfa(a, true);
}

export function toDfa(a: Automaton): Automaton {
    return constructDfa(a, false).automaton;
}

export function isAccepting(a: Automaton, id: string): boolean {
    return getState(a, id)?.accepting ?? false;
}

export interface Sim {
    input: string[];
    pos: number;
    history: Set<string>[];
    pdaHistory?: PdaConfiguration[][];
    pdaStepEdges?: PdaStepEdges[];
    pdaInitialEdges?: Set<string>;
    pdaInitialStates?: Set<string>;
    pdaInitialEpsilonPending?: boolean;
    pdaLimitHistory?: boolean[];
    pdaLimitReached?: boolean;
    pdaLimits?: { maxStackDepth: number; maxConfigurations: number };
}

export interface PdaConfiguration {
    state: string;
    /** The leftmost symbol is the stack top. */
    stack: string;
}

export interface PdaStepEdges {
    input: Set<string>;
    epsilon: Set<string>;
    afterInput: Set<string>;
}

export type SimStatus = "running" | "accepted" | "rejected" | "limit";

export function startSim(a: Automaton, input: string): Sim {
    if (a.type === "pushdown") return startPdaSim(a, input);
    const first = a.start ? epsilonClosure(a, [a.start]) : new Set<string>();
    return { input: Array.from(input), pos: 0, history: [first] };
}

export function simStatus(a: Automaton, sim: Sim): SimStatus {
    if (a.type === "pushdown" && sim.pdaHistory) {
        const configurations = sim.pdaHistory[sim.pos];
        const accepting = configurations.some((configuration) => isAccepting(a, configuration.state));
        const limitReached = sim.pdaLimitHistory?.[sim.pos] ?? sim.pdaLimitReached;
        if (sim.pos >= sim.input.length && accepting) return "accepted";
        if (limitReached) return "limit";
        if (sim.pos >= sim.input.length || configurations.length === 0) return "rejected";
        return "running";
    }

    const cur = sim.history[sim.pos];
    if (sim.pos >= sim.input.length) {
        return [...cur].some((id) => isAccepting(a, id)) ? "accepted" : "rejected";
    }
    return cur.size === 0 ? "rejected" : "running";
}

export function stepSim(a: Automaton, sim: Sim): boolean {
    if (simStatus(a, sim) !== "running") return false;
    if (a.type === "pushdown") return stepPdaSim(a, sim);
    sim.history.push(move(a, sim.history[sim.pos], sim.input[sim.pos]));
    sim.pos++;
    return true;
}

const PDA_MAX_CONFIGURATIONS = 20_000;

function pdaOutgoing(pda: PdaData): Map<string, PdaTransition[]> {
    const outgoing = new Map<string, PdaTransition[]>();
    for (const transition of pda.transitions) {
        const transitions = outgoing.get(transition.from) ?? [];
        transitions.push(transition);
        outgoing.set(transition.from, transitions);
    }
    return outgoing;
}

function applyPdaTransition(
    transition: PdaTransition,
    configuration: PdaConfiguration,
): PdaConfiguration | null {
    const stack = Array.from(configuration.stack);
    if (transition.popSymbol && stack[0] !== transition.popSymbol) return null;
    const remainder = transition.popSymbol ? stack.slice(1).join("") : configuration.stack;
    return { state: transition.to, stack: transition.pushString + remainder };
}

function pdaConfigurationKey(configuration: PdaConfiguration): string {
    return JSON.stringify([configuration.state, configuration.stack]);
}

function pdaEpsilonClosure(
    seeds: PdaConfiguration[],
    outgoing: Map<string, PdaTransition[]>,
    maxStackDepth: number,
    maxConfigurations: number,
): { configurations: PdaConfiguration[]; edges: Set<string>; limitReached: boolean } {
    const queue: PdaConfiguration[] = [];
    const seen = new Map<string, PdaConfiguration>();
    const edges = new Set<string>();
    let limitReached = false;

    for (const seed of seeds) {
        const key = pdaConfigurationKey(seed);
        if (seen.has(key)) continue;
        if (seen.size >= maxConfigurations) {
            limitReached = true;
            break;
        }
        seen.set(key, seed);
        queue.push(seed);
    }

    for (let cursor = 0; cursor < queue.length; cursor++) {
        const current = queue[cursor];
        for (const transition of outgoing.get(current.state) ?? []) {
            if (transition.inputSymbol !== "") continue;
            const next = applyPdaTransition(transition, current);
            if (!next) continue;
            edges.add(`${transition.from}\u0000${transition.to}`);
            if (Array.from(next.stack).length > maxStackDepth) {
                limitReached = true;
                continue;
            }
            const key = pdaConfigurationKey(next);
            if (seen.has(key)) continue;
            if (seen.size >= maxConfigurations) {
                limitReached = true;
                continue;
            }
            seen.set(key, next);
            queue.push(next);
        }
    }
    return { configurations: [...seen.values()], edges, limitReached };
}

export function startPdaSim(a: Automaton, input: string): Sim {
    const pda = ensurePda(a);
    const maxStackDepth = Math.min(10_000, Math.max(100, Array.from(input).length * 4));
    const pdaLimits = { maxStackDepth, maxConfigurations: PDA_MAX_CONFIGURATIONS };
    const outgoing = pdaOutgoing(pda);
    const seeds = a.start ? [{ state: a.start, stack: pda.initialStackSymbol ?? "" }] : [];
    const closure = pdaEpsilonClosure(seeds, outgoing, maxStackDepth, PDA_MAX_CONFIGURATIONS);
    return {
        input: Array.from(input),
        pos: 0,
        history: [new Set(closure.configurations.map((configuration) => configuration.state))],
        pdaHistory: [closure.configurations],
        pdaStepEdges: [],
        pdaInitialEdges: closure.edges,
        pdaInitialStates: new Set(seeds.map((configuration) => configuration.state)),
        pdaInitialEpsilonPending: closure.edges.size > 0,
        pdaLimitHistory: [closure.limitReached],
        pdaLimitReached: closure.limitReached,
        pdaLimits,
    };
}

export function stepPdaSim(a: Automaton, sim: Sim): boolean {
    if (!sim.pdaHistory || !sim.pdaLimits || sim.pos >= sim.input.length) return false;
    const pda = ensurePda(a);
    const outgoing = pdaOutgoing(pda);
    const current = sim.pdaHistory[sim.pos];
    const symbol = sim.input[sim.pos];
    const moved = new Map<string, PdaConfiguration>();
    const inputEdges = new Set<string>();
    let limitReached = false;

    for (const configuration of current) {
        for (const transition of outgoing.get(configuration.state) ?? []) {
            if (transition.inputSymbol !== symbol) continue;
            const next = applyPdaTransition(transition, configuration);
            if (!next) continue;
            inputEdges.add(`${transition.from}\u0000${transition.to}`);
            if (Array.from(next.stack).length > sim.pdaLimits.maxStackDepth) {
                limitReached = true;
                continue;
            }
            const key = pdaConfigurationKey(next);
            if (moved.has(key)) continue;
            if (moved.size >= sim.pdaLimits.maxConfigurations) {
                limitReached = true;
                continue;
            }
            moved.set(key, next);
        }
    }

    const intermediate = [...moved.values()];
    const closure = pdaEpsilonClosure(
        intermediate,
        outgoing,
        sim.pdaLimits.maxStackDepth,
        sim.pdaLimits.maxConfigurations,
    );
    sim.pos++;
    sim.pdaHistory.push(closure.configurations);
    sim.history.push(new Set(closure.configurations.map((configuration) => configuration.state)));
    sim.pdaStepEdges?.push({
        input: inputEdges,
        epsilon: closure.edges,
        afterInput: new Set(intermediate.map((configuration) => configuration.state)),
    });
    sim.pdaLimitReached = limitReached || closure.limitReached;
    sim.pdaLimitHistory?.push(sim.pdaLimitReached);
    return true;
}

export function runInstant(a: Automaton, input: string): { sim: Sim; status: SimStatus } {
    const sim = startSim(a, input);
    while (stepSim(a, sim)) {
        /* advance */
    }
    return { sim, status: simStatus(a, sim) };
}
