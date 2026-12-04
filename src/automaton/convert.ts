import { Automaton, EPSILON, createAutomaton } from "./model";

const MAX_NODES = 5000;
const MAX_REPEAT = 50;

interface Edge {
    from: number;
    to: number;
    symbol: string;
}

class Builder {
    nodes = 0;
    edges: Edge[] = [];

    node(): number {
        if (this.nodes >= MAX_NODES) throw new Error(`Too large: more than ${MAX_NODES} states would be needed.`);
        return this.nodes++;
    }

    edge(from: number, to: number, symbol = ""): void {
        this.edges.push({ from, to, symbol });
    }

    chain(from: number, to: number, symbols: string[]): void {
        let cur = from;
        for (let i = 0; i < symbols.length; i++) {
            const next = i === symbols.length - 1 ? to : this.node();
            this.edge(cur, next, symbols[i]);
            cur = next;
        }
    }

    /** Numbers states s0.. in breadth-first order from the start, dropping unreachable ones. */
    toAutomaton(name: string, start: number, accepting: Set<number>, alphabet: string[]): Automaton {
        const out = new Map<number, Edge[]>();
        for (const e of this.edges) {
            if (!out.has(e.from)) out.set(e.from, []);
            out.get(e.from)!.push(e);
        }
        const order = [start];
        const index = new Map<number, number>([[start, 0]]);
        for (let i = 0; i < order.length; i++) {
            for (const e of out.get(order[i]) ?? []) {
                if (!index.has(e.to)) {
                    index.set(e.to, order.length);
                    order.push(e.to);
                }
            }
        }
        const a = createAutomaton(name);
        a.alphabet = alphabet.length ? alphabet : ["0", "1"];
        a.states = order.map((n, i) => ({ id: `s${i}`, x: 0, y: 0, accepting: accepting.has(n) }));
        a.start = "s0";
        const seen = new Set<string>();
        for (const n of order) {
            for (const e of out.get(n) ?? []) {
                const t = { from: `s${index.get(e.from)}`, to: `s${index.get(e.to)}`, symbol: e.symbol };
                const key = `${t.from}\u0000${t.to}\u0000${t.symbol}`;
                if (seen.has(key)) continue;
                seen.add(key);
                a.transitions.push(t);
            }
        }
        return a;
    }
}

// ---------------------------------------------------------------- regex

type Node =
    | { k: "eps" }
    | { k: "empty" }
    | { k: "sym"; c: string }
    | { k: "any" }
    | { k: "cat" | "alt"; l: Node[] }
    | { k: "star" | "plus" | "opt"; n: Node }
    | { k: "rep"; n: Node; min: number; max: number | null };

const META = new Set(["|", "*", "+", "?", "(", ")", "[", "]", "{", "}", ".", "\\"]);

class RegexParser {
    #c: string[];
    #i = 0;
    alphabet: string[] = [];

    constructor(text: string) {
        this.#c = Array.from(text);
    }

    #fail(msg: string, at = this.#i): never {
        throw new Error(`Regex, position ${at + 1}: ${msg}`);
    }

    #skip(): void {
        while (this.#i < this.#c.length && /\s/.test(this.#c[this.#i])) this.#i++;
    }

    #peek(): string | undefined {
        this.#skip();
        return this.#c[this.#i];
    }

    #sym(c: string): Node {
        if (!this.alphabet.includes(c)) this.alphabet.push(c);
        return { k: "sym", c };
    }

    parse(): Node {
        const n = this.#alt();
        if (this.#peek() !== undefined) this.#fail(`unexpected '${this.#peek()}'`);
        return n;
    }

    #alt(): Node {
        const l = [this.#cat()];
        while (this.#peek() === "|") {
            this.#i++;
            l.push(this.#cat());
        }
        return l.length === 1 ? l[0] : { k: "alt", l };
    }

    #cat(): Node {
        const l: Node[] = [];
        for (let p = this.#peek(); p !== undefined && p !== "|" && p !== ")"; p = this.#peek()) l.push(this.#postfix());
        return l.length === 0 ? { k: "eps" } : l.length === 1 ? l[0] : { k: "cat", l };
    }

    #postfix(): Node {
        let n = this.#atom();
        for (;;) {
            const p = this.#peek();
            if (p === "*") n = { k: "star", n };
            else if (p === "+") n = { k: "plus", n };
            else if (p === "?") n = { k: "opt", n };
            else if (p === "{") {
                n = this.#repeat(n);
                continue;
            } else break;
            this.#i++;
        }
        return n;
    }

    #repeat(n: Node): Node {
        const start = this.#i++;
        const num = (): number | null => {
            let s = "";
            while (/[0-9]/.test(this.#c[this.#i] ?? "")) s += this.#c[this.#i++];
            return s ? Number(s) : null;
        };
        const min = num();
        if (min === null) this.#fail("expected a number after '{'", start);
        let max: number | null = min;
        if (this.#c[this.#i] === ",") {
            this.#i++;
            max = num();
        }
        if (this.#c[this.#i] !== "}") this.#fail("expected '}'");
        this.#i++;
        if (max !== null && max < min) this.#fail("repeat range is backwards", start);
        if (min > MAX_REPEAT || (max ?? 0) > MAX_REPEAT) this.#fail(`repeat counts are limited to ${MAX_REPEAT}`, start);
        return { k: "rep", n, min, max };
    }

    #atom(): Node {
        const c = this.#peek()!;
        const at = this.#i;
        this.#i++;
        if (c === "(") {
            const n = this.#alt();
            if (this.#peek() !== ")") this.#fail("missing ')'", at);
            this.#i++;
            return n;
        }
        if (c === "[") return this.#class(at);
        if (c === ".") return { k: "any" };
        if (c === "\\") {
            const e = this.#c[this.#i++];
            if (e === undefined) this.#fail("dangling '\\'", at);
            return this.#sym(e);
        }
        if (c === EPSILON) return { k: "eps" };
        if (c === "∅") return { k: "empty" };
        if (c === "*" || c === "+" || c === "?" || c === "{") this.#fail(`'${c}' has nothing to repeat`, at);
        if (META.has(c)) this.#fail(`unexpected '${c}'`, at);
        return this.#sym(c);
    }

    #class(at: number): Node {
        const members: string[] = [];
        if (this.#c[this.#i] === "^") this.#fail("negated classes are not supported", this.#i);
        for (;;) {
            let c = this.#c[this.#i++];
            if (c === undefined) this.#fail("missing ']'", at);
            if (c === "]") break;
            if (c === "\\") {
                c = this.#c[this.#i++];
                if (c === undefined) this.#fail("dangling '\\'", at);
            }
            if (this.#c[this.#i] === "-" && this.#c[this.#i + 1] !== undefined && this.#c[this.#i + 1] !== "]") {
                const hi = this.#c[this.#i + 1];
                this.#i += 2;
                const [a, b] = [c.codePointAt(0)!, hi.codePointAt(0)!];
                if (b < a) this.#fail(`range '${c}-${hi}' is backwards`);
                if (b - a > 255) this.#fail(`range '${c}-${hi}' is too large`);
                for (let x = a; x <= b; x++) members.push(String.fromCodePoint(x));
            } else members.push(c);
        }
        if (members.length === 0) this.#fail("empty character class", at);
        return { k: "alt", l: members.map((m) => this.#sym(m)) };
    }
}

/** Thompson's construction. The result is an NFA with ε-transitions. */
export function fromRegex(text: string): Automaton {
    if (!text.trim()) throw new Error("Enter a regex.");
    const parser = new RegexParser(text);
    const ast = parser.parse();
    const alphabet = parser.alphabet;
    const b = new Builder();
    type Frag = { s: number; e: number };

    const build = (n: Node): Frag => {
        switch (n.k) {
            case "eps": {
                const s = b.node();
                return { s, e: s };
            }
            case "empty":
                return { s: b.node(), e: b.node() };
            case "sym": {
                const f = { s: b.node(), e: b.node() };
                b.edge(f.s, f.e, n.c);
                return f;
            }
            case "any": {
                if (!alphabet.length) throw new Error("Regex: '.' needs at least one literal symbol to define the alphabet.");
                return build({ k: "alt", l: alphabet.map((c) => ({ k: "sym", c }) as Node) });
            }
            case "cat": {
                let f = build(n.l[0]);
                for (const next of n.l.slice(1)) {
                    const g = build(next);
                    b.edge(f.e, g.s);
                    f = { s: f.s, e: g.e };
                }
                return f;
            }
            case "alt": {
                const f = { s: b.node(), e: b.node() };
                for (const x of n.l) {
                    const g = build(x);
                    b.edge(f.s, g.s);
                    b.edge(g.e, f.e);
                }
                return f;
            }
            case "star":
            case "plus":
            case "opt": {
                const g = build(n.n);
                const f = { s: b.node(), e: b.node() };
                b.edge(f.s, g.s);
                b.edge(g.e, f.e);
                if (n.k !== "plus") b.edge(f.s, f.e);
                if (n.k !== "opt") b.edge(g.e, g.s);
                return f;
            }
            case "rep": {
                const parts: Node[] = Array.from({ length: n.min }, () => n.n);
                if (n.max === null) parts.push({ k: "star", n: n.n });
                else for (let i = n.min; i < n.max; i++) parts.push({ k: "opt", n: n.n });
                return build(parts.length === 0 ? { k: "eps" } : parts.length === 1 ? parts[0] : { k: "cat", l: parts });
            }
        }
    };

    const f = build(ast);
    const name = `Regex ${text.trim()}`;
    return b.toAutomaton(name.length > 24 ? name.slice(0, 23) + "…" : name, f.s, new Set([f.e]), alphabet);
}

// -------------------------------------------------------------- grammar

type Item = { t: string } | { nt: string };

interface Rule {
    line: number;
    lhs: string;
    kind: "eps" | "terminals" | "right" | "left" | "unit";
    terms: string[];
    nt?: string;
}

const NT = /^[A-Z][0-9]*$/;
const EPS_WORDS = new Set([EPSILON, "λ", "eps", "epsilon"]);

function tokenize(alt: string, line: number): Item[] {
    const items: Item[] = [];
    const chars = Array.from(alt);
    for (let i = 0; i < chars.length; i++) {
        const c = chars[i];
        if (/\s/.test(c)) continue;
        if (/[A-Z]/.test(c)) {
            let name = c;
            while (/[0-9]/.test(chars[i + 1] ?? "")) name += chars[++i];
            items.push({ nt: name });
        } else if (c === EPSILON || c === "λ") {
            throw new Error(`Line ${line}: ε can only appear on its own as an alternative.`);
        } else items.push({ t: c });
    }
    return items;
}

/**
 * Right-linear (A → a B, A → a, A → ε) and left-linear (A → B a, A → a, A → ε) grammars both describe regular
 * languages. Anything else is rejected with an explanation.
 */
export function fromGrammar(text: string): Automaton {
    const rules: Rule[] = [];
    let startName: string | null = null;
    const lines = text.split(/\r?\n/);

    lines.forEach((raw, idx) => {
        const line = idx + 1;
        const s = raw.trim();
        if (!s || s.startsWith("#") || s.startsWith("//")) return;
        const startMatch = /^start(?:\s+symbol)?\s*[:=]\s*(\S+)$/i.exec(s);
        if (startMatch) {
            if (!NT.test(startMatch[1])) throw new Error(`Line ${line}: the start symbol must be a nonterminal such as S.`);
            startName = startMatch[1];
            return;
        }
        const m = /^(.*?)(→|->|::=|:=|=)(.*)$/.exec(s);
        if (!m) throw new Error(`Line ${line}: expected a rule like  A -> a B | b  (use ε for the empty string).`);
        const lhs = m[1].trim();
        if (!NT.test(lhs)) {
            throw new Error(
                `Line ${line}: the left side '${lhs}' must be a single nonterminal (an uppercase letter). ` +
                    `Rules with terminals or several symbols on the left make a grammar context-sensitive, not regular.`,
            );
        }
        for (const alt of m[3].split("|")) {
            const a = alt.trim();
            if (!a) throw new Error(`Line ${line}: empty alternative; write ε for the empty string.`);
            if (EPS_WORDS.has(a)) {
                rules.push({ line, lhs, kind: "eps", terms: [] });
                continue;
            }
            const items = tokenize(a, line);
            const nts = items.filter((x): x is { nt: string } => "nt" in x);
            const terms = items.filter((x): x is { t: string } => "t" in x).map((x) => x.t);
            if (nts.length > 1) {
                throw new Error(
                    `Line ${line}: '${a}' has ${nts.length} nonterminals. A regular grammar allows at most one per ` +
                        `rule (rules like A → B C are context-free, not regular).`,
                );
            }
            if (nts.length === 0) {
                rules.push({ line, lhs, kind: "terminals", terms });
                continue;
            }
            const pos = items.findIndex((x) => "nt" in x);
            if (items.length === 1) rules.push({ line, lhs, kind: "unit", terms, nt: nts[0].nt });
            else if (pos === items.length - 1) rules.push({ line, lhs, kind: "right", terms, nt: nts[0].nt });
            else if (pos === 0) rules.push({ line, lhs, kind: "left", terms, nt: nts[0].nt });
            else {
                throw new Error(
                    `Line ${line}: '${a}' has terminals on both sides of '${nts[0].nt}'. Regular grammars need the ` +
                        `nonterminal at the very end (right-linear) or the very start (left-linear) of a rule.`,
                );
            }
        }
    });

    if (rules.length === 0) throw new Error("Enter at least one rule.");
    const right = rules.find((r) => r.kind === "right");
    const left = rules.find((r) => r.kind === "left");
    if (right && left) {
        throw new Error(
            `Not regular: line ${right.line} is right-linear (${right.lhs} → a B) but line ${left.line} is ` +
                `left-linear (${left.lhs} → B a). Mixing both directions can describe non-regular languages; ` +
                `use one direction throughout.`,
        );
    }

    const start = startName ?? rules[0].lhs;
    const defined = new Set(rules.map((r) => r.lhs));
    if (!defined.has(start)) throw new Error(`The start symbol ${start} has no rules.`);
    for (const r of rules) {
        if (r.nt && !defined.has(r.nt)) throw new Error(`Line ${r.line}: nonterminal ${r.nt} is used but has no rules.`);
    }

    const b = new Builder();
    const node = new Map<string, number>();
    for (const r of rules) if (!node.has(r.lhs)) node.set(r.lhs, b.node());
    const alphabet: string[] = [];
    for (const r of rules) for (const t of r.terms) if (!alphabet.includes(t)) alphabet.push(t);

    const accepting = new Set<number>();
    if (left) {
        // Reversed construction: edges point from the inner nonterminal outwards, from a fresh initial state.
        const init = b.node();
        for (const r of rules) {
            const A = node.get(r.lhs)!;
            if (r.kind === "eps") b.edge(init, A);
            else if (r.kind === "terminals") b.chain(init, A, r.terms);
            else if (r.kind === "unit") b.edge(node.get(r.nt!)!, A);
            else b.chain(node.get(r.nt!)!, A, r.terms);
        }
        accepting.add(node.get(start)!);
        return b.toAutomaton("Grammar (left-linear)", init, accepting, alphabet);
    }

    const final = b.node();
    accepting.add(final);
    for (const r of rules) {
        const A = node.get(r.lhs)!;
        if (r.kind === "eps") accepting.add(A);
        else if (r.kind === "terminals") b.chain(A, final, r.terms);
        else if (r.kind === "unit") b.edge(A, node.get(r.nt!)!);
        else b.chain(A, node.get(r.nt!)!, r.terms);
    }
    return b.toAutomaton("Grammar", node.get(start)!, accepting, alphabet);
}
