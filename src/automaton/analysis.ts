import { Automaton, EPSILON } from "./model";

type Re = { s: string; p: number } | null; // p: 0 union, 1 concat, 2 atom/star; null = empty set

const EPS: Re = { s: EPSILON, p: 2 };

const wrap = (r: NonNullable<Re>, min: number) => (r.p < min ? `(${r.s})` : r.s);

function union(a: Re, b: Re): Re {
    if (!a) return b;
    if (!b) return a;
    if (a.s === b.s) return a;
    return { s: `${a.s}|${b.s}`, p: 0 };
}

function concat(a: Re, b: Re): Re {
    if (!a || !b) return null;
    if (a === EPS || a.s === EPSILON) return b;
    if (b === EPS || b.s === EPSILON) return a;
    return { s: wrap(a, 1) + wrap(b, 1), p: 1 };
}

function star(a: Re): Re {
    if (!a || a.s === EPSILON) return EPS;
    return { s: `${wrap(a, 2)}*`, p: 2 };
}

/** State elimination on a generalized NFA. */
export function toRegex(a: Automaton): string {
    if (!a.start) return "∅";
    const S = "__start",
        F = "__final";
    const edges = new Map<string, Map<string, Re>>();
    const get = (i: string, j: string): Re => edges.get(i)?.get(j) ?? null;
    const set = (i: string, j: string, r: Re) => {
        if (!edges.has(i)) edges.set(i, new Map());
        edges.get(i)!.set(j, r);
    };
    const add = (i: string, j: string, r: Re) => set(i, j, union(get(i, j), r));

    add(S, a.start, EPS);
    for (const s of a.states) if (s.accepting) add(s.id, F, EPS);
    for (const t of a.transitions) add(t.from, t.to, t.symbol === "" ? EPS : { s: t.symbol, p: 2 });

    const nodes = [S, F, ...a.states.map((s) => s.id)];
    for (const k of a.states.map((s) => s.id)) {
        const loop = star(get(k, k));
        const rest = nodes.filter((n) => n !== k);
        for (const i of rest) {
            const ik = get(i, k);
            if (!ik) continue;
            for (const j of rest) {
                const kj = get(k, j);
                if (!kj) continue;
                add(i, j, concat(concat(ik, loop), kj));
            }
        }
        nodes.splice(nodes.indexOf(k), 1);
        edges.delete(k);
        for (const m of edges.values()) m.delete(k);
    }
    return get(S, F)?.s ?? "∅";
}

/** Right-linear grammar: one nonterminal per state. */
export function toGrammar(a: Automaton): string {
    if (!a.start) return "(no start state)";
    const nt = (id: string) => id.toUpperCase();
    const lines: string[] = [];
    const order = [a.start, ...a.states.map((s) => s.id).filter((id) => id !== a.start)];
    for (const id of order) {
        const prods: string[] = [];
        for (const t of a.transitions) {
            if (t.from !== id) continue;
            prods.push(t.symbol === "" ? nt(t.to) : `${t.symbol} ${nt(t.to)}`);
        }
        if (a.states.find((s) => s.id === id)?.accepting) prods.push(EPSILON);
        if (prods.length) lines.push(`${nt(id)} → ${prods.join(" | ")}`);
    }
    return `Start symbol: ${nt(a.start)}\n${lines.join("\n")}`;
}

/** Random walks restricted to states that can still reach an accepting state. */
export function generateAccepted(a: Automaton, count: number, maxLen = 10): string[] {
    if (!a.start) return [];
    const dist = new Map<string, number>();
    const queue: string[] = [];
    for (const s of a.states) {
        if (s.accepting) {
            dist.set(s.id, 0);
            queue.push(s.id);
        }
    }
    for (let i = 0; i < queue.length; i++) {
        const cur = queue[i];
        for (const t of a.transitions) {
            if (t.to === cur && !dist.has(t.from)) {
                dist.set(t.from, dist.get(cur)! + 1);
                queue.push(t.from);
            }
        }
    }
    if (!dist.has(a.start)) return [];

    const found = new Set<string>();
    for (let attempt = 0; attempt < 400 && found.size < count; attempt++) {
        let cur = a.start;
        let out = "";
        for (let steps = 0; steps < 200; steps++) {
            const forced = out.length >= maxLen;
            const accepting = a.states.find((s) => s.id === cur)!.accepting;
            const options = a.transitions.filter((t) => t.from === cur && dist.has(t.to));
            if (accepting && (forced || options.length === 0 || Math.random() < 0.3)) {
                found.add(out);
                break;
            }
            if (!options.length) break;
            const pool = forced
                ? options.filter((t) => dist.get(t.to)! === Math.min(...options.map((o) => dist.get(o.to)!)))
                : options;
            const t = pool[Math.floor(Math.random() * pool.length)];
            out += t.symbol;
            cur = t.to;
        }
    }
    return [...found].sort((x, y) => x.length - y.length || x.localeCompare(y));
}
