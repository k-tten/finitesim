import { Automaton, EPSILON, createAutomaton } from "./model";

/**
 * JSON format (x/y/view are optional on import):
 * { "name": "...", "alphabet": ["0","1"], "start": "s0",
 *   "states": [{ "id": "s0", "accepting": false, "x": 0, "y": 0 }],
 *   "transitions": [{ "from": "s0", "to": "s1", "symbol": "0" }] }
 * An empty symbol (or "ε") is an epsilon transition.
 */
export function exportJson(a: Automaton): string {
    return JSON.stringify(
        {
            name: a.name,
            alphabet: a.alphabet,
            start: a.start,
            states: a.states.map((s) => ({
                id: s.id,
                accepting: s.accepting,
                x: Math.round(s.x),
                y: Math.round(s.y),
            })),
            transitions: a.transitions.map((t) => ({ from: t.from, to: t.to, symbol: t.symbol })),
        },
        null,
        2,
    );
}

export interface Imported {
    automaton: Automaton;
    needsLayout: boolean;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Validates untrusted JSON (file or AI output); throws an Error describing the first problem. */
export function importJson(text: string): Imported {
    let data: unknown;
    try {
        data = JSON.parse(text.replace(/^\s*```(?:json)?\s*|\s*```\s*$/g, ""));
    } catch {
        throw new Error("Not valid JSON.");
    }
    if (!isObj(data)) throw new Error("Expected a JSON object.");

    const alphabet = data.alphabet;
    if (!Array.isArray(alphabet) || alphabet.length === 0) throw new Error('"alphabet" must be a non-empty array.');
    const symbols: string[] = [];
    for (const s of alphabet) {
        if (typeof s !== "string" || Array.from(s).length !== 1 || s === EPSILON)
            throw new Error(`Alphabet symbols must be single characters (got ${JSON.stringify(s)}).`);
        if (!symbols.includes(s)) symbols.push(s);
    }

    if (!Array.isArray(data.states)) throw new Error('"states" must be an array.');
    if (data.states.length > 200) throw new Error("Too many states (max 200).");
    const rename = new Map<string, string>();
    const a = createAutomaton(typeof data.name === "string" && data.name.trim() ? data.name.trim() : "Imported");
    a.alphabet = symbols;
    let needsLayout = false;
    data.states.forEach((raw, i) => {
        if (!isObj(raw) || typeof raw.id !== "string") throw new Error(`State #${i} needs a string "id".`);
        if (rename.has(raw.id)) throw new Error(`Duplicate state id "${raw.id}".`);
        rename.set(raw.id, `s${i}`);
        const hasPos = typeof raw.x === "number" && typeof raw.y === "number";
        if (!hasPos) needsLayout = true;
        a.states.push({
            id: `s${i}`,
            accepting: raw.accepting === true,
            x: hasPos ? (raw.x as number) : 0,
            y: hasPos ? (raw.y as number) : 0,
        });
    });
    if (needsLayout) {
        const n = a.states.length;
        a.states.forEach((s, i) => {
            s.x = Math.cos((i / n) * Math.PI * 2) * 40 * n;
            s.y = Math.sin((i / n) * Math.PI * 2) * 40 * n;
        });
    }

    if (a.states.length) {
        if (typeof data.start !== "string" || !rename.has(data.start))
            throw new Error('"start" must be the id of one of the states.');
        a.start = rename.get(data.start)!;
    }

    const transitions = data.transitions ?? [];
    if (!Array.isArray(transitions)) throw new Error('"transitions" must be an array.');
    transitions.forEach((raw, i) => {
        if (!isObj(raw)) throw new Error(`Transition #${i} must be an object.`);
        const from = typeof raw.from === "string" ? rename.get(raw.from) : undefined;
        const to = typeof raw.to === "string" ? rename.get(raw.to) : undefined;
        if (!from || !to) throw new Error(`Transition #${i} refers to an unknown state.`);
        const sym = raw.symbol === undefined || raw.symbol === null || raw.symbol === EPSILON ? "" : raw.symbol;
        if (typeof sym !== "string" || (sym !== "" && !symbols.includes(sym)))
            throw new Error(`Transition #${i} uses symbol ${JSON.stringify(raw.symbol)} outside the alphabet.`);
        if (!a.transitions.some((t) => t.from === from && t.to === to && t.symbol === sym))
            a.transitions.push({ from, to, symbol: sym });
    });

    return { automaton: a, needsLayout };
}
