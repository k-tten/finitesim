type FA<A extends { transitions: unknown }> = {
    transitions: Record<string, [keyof A["transitions"], keyof A["transitions"], keyof A["transitions"]]>;
    accepting: keyof A["transitions"];
    starting: keyof A["transitions"];
};

type FiniteAutomaton<A extends FA<A>> = A;

type EpsilonClosure<
    A extends FA<A>,
    Q extends keyof A["transitions"],
    Visited extends keyof A["transitions"] = never
> = Q extends Visited
    ? never
    : Q | EpsilonClosure<
        A,
        Exclude<A["transitions"][Q][2], Visited | Q>,
        Visited | Q
    >;

type SymbolIndex<S extends "0" | "1"> = S extends "0" ? 0 : 1;

type WithoutEpsilon<
    A extends FA<A>,
    Q extends keyof A["transitions"],
    S extends "0" | "1"
> = A["transitions"][Q][SymbolIndex<S>];

type Move<
    A extends FA<A>,
    Q extends keyof A["transitions"],
    S extends "0" | "1"
> = EpsilonClosure<A, Q> extends infer ClosedQ extends keyof A["transitions"]
    ? WithoutEpsilon<A, ClosedQ, S> extends infer NextQ extends keyof A["transitions"]
        ? EpsilonClosure<A, NextQ>
        : never
    : never;

type Run<
    A extends FA<A>,
    Q extends keyof A["transitions"],
    Input extends string
> = Input extends `${infer Head extends "0" | "1"}${infer Tail}`
    ? Move<A, Q, Head> extends infer NextQ extends keyof A["transitions"]
        ? Run<A, NextQ, Tail>
        : false
    : Input extends ""
        ? Extract<Q, A["accepting"]> extends never
            ? false
            : true
        : false;

type Accepts<
    A extends FA<A>,
    Input extends string
> = EpsilonClosure<A, A["starting"]> extends infer StartQ extends keyof A["transitions"]
    ? Run<A, StartQ, Input>
    : false;
