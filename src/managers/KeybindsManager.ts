export type Keybinds = Record<string, (e: KeyboardEvent) => void>;

export class KeybindsManager {
    static #keymap = new Map<string, boolean>();
    static #keychords = new Array<[string, ((e: KeyboardEvent) => void)[]]>();

    static #keydown = (e: KeyboardEvent) => {
        if (document.getElementById("dfa-conversion-dialog")?.hasAttribute("open")) return;

        this.#keymap.set(e.code, true);

        if (document.activeElement !== document.body) return;

        const match = this.#keychords.find(([chord]) => this.#matchesChord(chord, e));

        if (!match) return;

        const [, runs] = match;

        for (const run of runs) run.call(undefined, e);

        const chordKeys = match[0].split("+");
        for (const key of chordKeys) {
            if (key.startsWith("Key") || /^[A-Z]$/.test(key)) {
                this.#keymap.delete(key.startsWith("Key") ? key : `Key${key}`);
            }
        }
    };

    static #keyup = (e: KeyboardEvent) => {
        this.#keymap.delete(e.code);

        if (e.code === "MetaLeft" || e.code === "MetaRight") this.#keymap.clear();
    };

    static #blur = () => {
        this.#keymap.clear();
    };

    static #matchesChord(chord: string, e: KeyboardEvent) {
        const keys = chord.split("+");
        const checkShift = keys.includes("ShiftLeft") || keys.includes("ShiftRight") || keys.includes("Shift");
        const checkControl = keys.includes("ControlLeft") || keys.includes("ControlRight") || keys.includes("Control");
        const checkAlt = keys.includes("AltLeft") || keys.includes("AltRight") || keys.includes("Alt");
        const checkMeta = keys.includes("MetaLeft") || keys.includes("MetaRight") || keys.includes("Meta");

        if (!checkShift && e.shiftKey) return false;
        if (!checkControl && !checkMeta && e.ctrlKey) return false;
        if (!checkControl && !checkMeta && e.metaKey) return false;
        if (!checkAlt && e.altKey) return false;
        if (!checkMeta && e.metaKey && checkControl) return false;

        if (checkShift && !e.shiftKey) return false;
        if (checkControl && !e.ctrlKey && !e.metaKey) return false;
        if (checkAlt && !e.altKey) return false;
        if (checkMeta && !e.metaKey) return false;

        for (const key of keys) {
            if (["Shift", "Control", "Alt", "Meta"].includes(key)) continue;

            if (key === "ShiftLeft" || key === "ShiftRight") continue;
            if (key === "ControlLeft" || key === "ControlRight") continue;
            if (key === "AltLeft" || key === "AltRight") continue;
            if (key === "MetaLeft" || key === "MetaRight") continue;

            const expected = /^[A-Z]$/.test(key) ? `Key${key}` : key;
            if (!this.#keymap.get(expected)) return false;
        }

        return true;
    }

    static listen(keybinds: Keybinds = {}) {
        for (const [chord, run] of Object.entries(keybinds)) {
            for (const expanded of this.expand(chord)) this.onKeyChord(expanded, run);
        }

        document.addEventListener("keydown", this.#keydown);
        document.addEventListener("keyup", this.#keyup);
        document.addEventListener("blur", this.#blur);

        return this;
    }

    static deafen() {
        document.removeEventListener("keydown", this.#keydown);
        document.removeEventListener("keyup", this.#keyup);
        document.removeEventListener("blur", this.#blur);

        return this;
    }

    static onKeyChord(chord: string, run: (e: KeyboardEvent) => void) {
        const existing = this.#keychords.find(([key]) => key === chord);
        if (existing) existing[1].push(run);
        else this.#keychords.push([chord, [run]]);

        return this;
    }

    static isKeyDownAndNoFocus(key: string) {
        return !!this.#keymap.get(key) && document.activeElement === document.body;
    }

    static isKeyDown(key: string) {
        return !!this.#keymap.get(key);
    }

    static reset() {
        this.#keymap.clear();
        this.#keychords = [];
        this.deafen();

        return this;
    }

    static expand<S extends string>(chord: S): ExpandChord<S>[];
    static expand(chord: string) {
        const [key, ...rest] = chord.split("+");

        if (key === "Shift" || key === "Control" || key === "Alt" || key === "Meta")
            return rest.length
                ? this.expand(rest.join("+")).flatMap((keys) => [
                      [`${key}Left`, keys].join("+"),
                      `${key}Right+${keys}`,
                  ])
                : [`${key}Left`, `${key}Right`];

        if (key.length === 1 && key === key.toUpperCase())
            return rest.length
                ? this.expand(rest.join("+")).flatMap((keys) => [`Key${key}+${keys}`])
                : [`Key${key}`];

        return rest.length ? [`${key}+${rest.join("+")}`] : [key];
    }

    static assign<S extends string, R extends (e: KeyboardEvent) => void>(chord: S, run: R): AssignChord<S, R>;
    static assign(chord: string, run: (e: KeyboardEvent) => void) {
        return Object.fromEntries(
            this.expand(chord)
                .map<[string, (e: KeyboardEvent) => void]>((keys) => [keys, run])
                .concat([[chord, run]]),
        );
    }
}

type Split<S extends string, D extends string = "", R extends readonly unknown[] = []> = S extends ""
    ? R
    : S extends `${infer A}${D}${infer B}`
    ? Split<B, D, [...R, A]>
    : [...R, S];

type Join<A, S extends string = "", R extends string = ""> = A extends [infer X extends string, ...infer Y]
    ? Join<Y, S, R extends "" ? X : `${R}${S}${X}`>
    : R;

type ExpandChord<S extends string, A extends string[] = Split<S, "+">> = Join<
    {
        [K in keyof A]: A[K] extends "Shift" | "Control" | "Alt" | "Meta"
            ? `${A[K]}${"Left" | "Right"}`
            : Split<A[K]>["length"] extends 1
            ? A[K] extends Uppercase<A[K]>
                ? `Key${A[K]}`
                : A[K]
            : A[K];
    },
    "+"
>;

type AssignChord<S extends string, R> = {
    [_ in S]: R;
} & {
    [K in ExpandChord<S> & PropertyKey]: R;
};
