import { Automaton, AutomatonType, EPSILON, createAutomaton, ensurePda } from "./model";

/**
 * Finite automaton JSON format (x/y/view are optional on import):
 * { "name": "...", "type": "finite", "alphabet": ["0","1"], "start": "s0",
 *   "states": [{ "id": "s0", "accepting": false, "x": 0, "y": 0 }],
 *   "transitions": [{ "from": "s0", "to": "s1", "symbol": "0" }] }
 * An empty symbol (or "ε") is an epsilon transition.
 */
export function exportJson(a: Automaton, indent: number | null = 2): string {
    const pda = a.type === "pushdown" ? ensurePda(a) : null;
    return JSON.stringify(
        {
            name: a.name,
            type: a.type,
            ...(pda
                ? {
                      inputAlphabet: pda.inputAlphabet,
                      stackAlphabet: pda.stackAlphabet,
                      initialStackSymbol: pda.initialStackSymbol,
                  }
                : { alphabet: a.alphabet }),
            start: a.start,
            states: a.states.map((s) => ({
                id: s.id,
                accepting: s.accepting,
                x: Math.round(s.x),
                y: Math.round(s.y),
            })),
            transitions: pda
                ? pda.transitions.map((t) => ({
                      from: t.from,
                      to: t.to,
                      inputSymbol: t.inputSymbol || EPSILON,
                      popSymbol: t.popSymbol || EPSILON,
                      pushString: t.pushString,
                  }))
                : a.transitions.map((t) => ({ from: t.from, to: t.to, symbol: t.symbol })),
        },
        null,
        indent ?? undefined,
    );
}

const SHARE_PARAM = "automaton";
const COMPACT_PREFIX = "~";

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
    const out = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream));
    return new Uint8Array(await out.arrayBuffer());
}

const toBase64Url = (bytes: Uint8Array) => {
    let bin = "";
    for (const b of bytes) bin += String.fromCharCode(b);
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const fromBase64Url = (text: string) =>
    Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

/**
 * Compact payload: [alphabet, startIndex, stateCount, acceptingIndexes, [from, to, symbolIndex, ...], type]
 * (symbolIndex -1 is ε; positions are omitted and recomputed by Organize on load), serialized as JSON, deflated and base64url-encoded.
 */
function compactPayload(a: Automaton): string {
    const idx = new Map(a.states.map((s, i) => [s.id, i]));
    return JSON.stringify([
        a.alphabet,
        a.start ? idx.get(a.start) : -1,
        a.states.length,
        a.states.flatMap((s, i) => (s.accepting ? [i] : [])),
        a.transitions.flatMap((t) => [idx.get(t.from)!, idx.get(t.to)!, a.alphabet.indexOf(t.symbol)]),
        a.type,
    ]);
}

function expandCompact(text: string): string {
    const [alphabet, start, n, accepting, trans, type] = JSON.parse(text) as [
        string[],
        number,
        number,
        number[],
        number[],
        AutomatonType?,
    ];
    return JSON.stringify({
        type: type ?? "finite",
        alphabet,
        start: start >= 0 ? `s${start}` : undefined,
        states: Array.from({ length: n }, (_, i) => ({
            id: `s${i}`,
            accepting: accepting.includes(i),
        })),
        transitions: Array.from({ length: trans.length / 3 }, (_, i) => ({
            from: `s${trans[3 * i]}`,
            to: `s${trans[3 * i + 1]}`,
            symbol: trans[3 * i + 2] < 0 ? "" : alphabet[trans[3 * i + 2]],
        })),
    });
}

/** Builds a link to `base` carrying the automaton (compressed) and its name in query parameters. */
export async function shareUrl(a: Automaton, base: string): Promise<string> {
    const url = new URL(base);
    url.hash = "";
    url.search = "";
    if (a.type === "pushdown") {
        url.searchParams.set(SHARE_PARAM, toBase64Url(new TextEncoder().encode(exportJson(a, null))));
    } else {
        const packed = await pipe(new TextEncoder().encode(compactPayload(a)), new CompressionStream("deflate-raw"));
        url.searchParams.set(SHARE_PARAM, COMPACT_PREFIX + toBase64Url(packed));
    }
    url.searchParams.set("name", a.name);
    return url.toString();
}

/** Returns importable JSON text carried by the link's query parameter (compact or legacy), or null if absent. */
export async function sharedJson(search: string): Promise<string | null> {
    const raw = new URLSearchParams(search).get(SHARE_PARAM);
    if (!raw) return null;
    if (raw.startsWith(COMPACT_PREFIX)) {
        const bytes = await pipe(fromBase64Url(raw.slice(1)), new DecompressionStream("deflate-raw"));
        return expandCompact(new TextDecoder().decode(bytes));
    }
    return new TextDecoder().decode(fromBase64Url(raw));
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

    const type = data.type ?? "finite";
    if (type !== "finite" && type !== "pushdown") {
        throw new Error('"type" must be "finite" or "pushdown".');
    }

    const alphabet = type === "pushdown" ? (data.inputAlphabet ?? data.alphabet) : data.alphabet;
    if (!Array.isArray(alphabet) || alphabet.length === 0)
        throw new Error(`"${type === "pushdown" ? "inputAlphabet" : "alphabet"}" must be a non-empty array.`);
    const symbols: string[] = [];
    for (const s of alphabet) {
        if (typeof s !== "string" || Array.from(s).length !== 1 || s === EPSILON)
            throw new Error(`Alphabet symbols must be single characters (got ${JSON.stringify(s)}).`);
        if (!symbols.includes(s)) symbols.push(s);
    }

    if (!Array.isArray(data.states)) throw new Error('"states" must be an array.');
    if (data.states.length > 200) throw new Error("Too many states (max 200).");
    const rename = new Map<string, string>();
    const a = createAutomaton(
        typeof data.name === "string" && data.name.trim() ? data.name.trim() : "Imported",
        type,
    );
    a.alphabet = symbols;
    if (type === "pushdown") {
        const stackAlphabet = data.stackAlphabet ?? ["Z"];
        if (!Array.isArray(stackAlphabet) || stackAlphabet.length === 0)
            throw new Error('"stackAlphabet" must be a non-empty array.');
        const stackSymbols: string[] = [];
        for (const symbol of stackAlphabet) {
            if (typeof symbol !== "string" || Array.from(symbol).length !== 1 || symbol === EPSILON)
                throw new Error(`Stack alphabet symbols must be single characters (got ${JSON.stringify(symbol)}).`);
            if (!stackSymbols.includes(symbol)) stackSymbols.push(symbol);
        }
        const isLegacyPda =
            data.inputAlphabet === undefined && data.stackAlphabet === undefined && data.initialStackSymbol === undefined;
        const initialStackSymbol =
            data.initialStackSymbol === undefined || data.initialStackSymbol === null || data.initialStackSymbol === ""
                ? isLegacyPda
                    ? (stackSymbols[0] ?? null)
                    : null
                : data.initialStackSymbol;
        if (
            initialStackSymbol !== null &&
            (typeof initialStackSymbol !== "string" || !stackSymbols.includes(initialStackSymbol))
        )
            throw new Error('"initialStackSymbol" must be empty or in the stack alphabet.');
        a.pda = {
            inputAlphabet: [...symbols],
            stackAlphabet: stackSymbols,
            initialStackSymbol,
            transitions: [],
        };
    }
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
        if (type === "pushdown") {
            const pda = ensurePda(a);
            const isLegacy = raw.inputSymbol === undefined;
            const rawInput = isLegacy ? raw.symbol : raw.inputSymbol;
            const inputSymbol =
                rawInput === undefined || rawInput === null || rawInput === EPSILON ? "" : rawInput;
            if (typeof inputSymbol !== "string" || (inputSymbol !== "" && !pda.inputAlphabet.includes(inputSymbol)))
                throw new Error(`Transition #${i} uses input symbol ${JSON.stringify(rawInput)} outside the input alphabet.`);
            const legacyStackSymbol = pda.initialStackSymbol ?? pda.stackAlphabet[0] ?? "";
            const rawPop = isLegacy ? legacyStackSymbol : raw.popSymbol;
            const popSymbol = rawPop === EPSILON ? "" : rawPop;
            const rawPush = isLegacy ? legacyStackSymbol : raw.pushString;
            const pushString = rawPush === EPSILON ? "" : rawPush;
            if (
                typeof popSymbol !== "string" ||
                (popSymbol !== "" && !pda.stackAlphabet.includes(popSymbol))
            )
                throw new Error(`Transition #${i} uses stack symbol ${JSON.stringify(popSymbol)} outside the stack alphabet.`);
            if (
                typeof pushString !== "string" ||
                Array.from(pushString).some((symbol) => !pda.stackAlphabet.includes(symbol))
            ) {
                throw new Error(`Transition #${i} pushes symbols outside the stack alphabet.`);
            }
            if (
                !pda.transitions.some(
                    (transition) =>
                        transition.from === from &&
                        transition.to === to &&
                        transition.inputSymbol === inputSymbol &&
                        transition.popSymbol === popSymbol &&
                        transition.pushString === pushString,
                )
            ) {
                pda.transitions.push({ from, to, inputSymbol, popSymbol, pushString });
            }
            return;
        }
        const sym = raw.symbol === undefined || raw.symbol === null || raw.symbol === EPSILON ? "" : raw.symbol;
        if (typeof sym !== "string" || (sym !== "" && !symbols.includes(sym)))
            throw new Error(`Transition #${i} uses symbol ${JSON.stringify(raw.symbol)} outside the alphabet.`);
        if (!a.transitions.some((t) => t.from === from && t.to === to && t.symbol === sym))
            a.transitions.push({ from, to, symbol: sym });
    });

    return { automaton: a, needsLayout };
}
