import { epsilonClosure, isAccepting, move, type Automaton } from "./model";

export interface LanguageComparison {
    equivalent: boolean;
    counterexample: string | null;
}

interface SearchNode {
    left: Set<string>;
    right: Set<string>;
    previous: number | null;
    symbol: string | null;
}

/** Finds a shortest string accepted by exactly one automaton without materializing either DFA. */
export function compareLanguages(left: Automaton, right: Automaton): LanguageComparison {
    const alphabet = [...new Set([...left.alphabet, ...right.alphabet])].sort();
    const initialLeft = left.start ? epsilonClosure(left, [left.start]) : new Set<string>();
    const initialRight = right.start ? epsilonClosure(right, [right.start]) : new Set<string>();
    const key = (a: Set<string>, b: Set<string>) => JSON.stringify([[...a].sort(), [...b].sort()]);
    const nodes: SearchNode[] = [{ left: initialLeft, right: initialRight, previous: null, symbol: null }];
    const visited = new Set([key(initialLeft, initialRight)]);

    for (let index = 0; index < nodes.length; index++) {
        const node = nodes[index];
        const leftAccepts = [...node.left].some((id) => isAccepting(left, id));
        const rightAccepts = [...node.right].some((id) => isAccepting(right, id));

        if (leftAccepts !== rightAccepts) {
            const symbols: string[] = [];
            for (let i: number | null = index; i !== null; i = nodes[i].previous) {
                const symbol = nodes[i].symbol;
                if (symbol !== null) symbols.push(symbol);
            }
            return { equivalent: false, counterexample: symbols.reverse().join("") };
        }

        for (const symbol of alphabet) {
            const nextLeft = move(left, node.left, symbol);
            const nextRight = move(right, node.right, symbol);
            const nextKey = key(nextLeft, nextRight);
            if (visited.has(nextKey)) continue;
            visited.add(nextKey);
            nodes.push({ left: nextLeft, right: nextRight, previous: index, symbol });
        }
    }

    return { equivalent: true, counterexample: null };
}
