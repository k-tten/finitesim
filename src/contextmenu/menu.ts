import { Hit } from "../canvas/FsmCanvas";
import { addState, classify, completeness, getState, removeState } from "../automaton/model";
import { MenuManager } from "../managers/MenuManager";
import { SandboxManager } from "../managers/SandboxManager";

export const menu = (x: number, y: number, hit: Hit, world: { x: number; y: number }) => {
    const a = SandboxManager.current;

    if (SandboxManager.canvas.linkFrom) return;

    if (hit.kind === "state") {
        const s = getState(a, hit.id)!;

        MenuManager.show(x, y, [
            {
                label: s.accepting ? "Make non-accepting" : "Make accepting",
                action: () => {
                    s.accepting = !s.accepting;

                    SandboxManager.changed();
                },
            },
            {
                label: "Add transition…",
                action: () => SandboxManager.startLink(s.id),
            },
            {
                label: "Set as start state",
                action: () => {
                    a.start = s.id;

                    SandboxManager.changed();
                },
            },
            {
                label: "Delete state",
                action: () => {
                    removeState(a, s.id);

                    SandboxManager.changed();
                },
            },
        ]);
    } else if (hit.kind === "edge") {
        MenuManager.show(x, y, [
            {
                label: "Delete transition(s)",
                action: () => {
                    if (a.type === "pushdown" && a.pda) {
                        a.pda.transitions = a.pda.transitions.filter(
                            (transition) => !(transition.from === hit.from && transition.to === hit.to),
                        );
                    } else {
                        a.transitions = a.transitions.filter((t) => !(t.from === hit.from && t.to === hit.to));
                    }

                    SandboxManager.changed();
                },
            },
        ]);
    } else {
        MenuManager.show(x, y, [
            {
                label: "Add state",
                action: () => {
                    addState(a, world.x, world.y);

                    SandboxManager.changed();
                },
            },
            ...(a.type !== "pushdown" && a.states.length && !classify(a).deterministic
                ? [{ label: "Convert to DFA", action: () => SandboxManager.convertToDfa() }]
                : []),
            ...(a.type !== "pushdown" && a.states.length && !completeness(a).complete
                ? [{ label: "Make complete", action: () => SandboxManager.completeCurrent() }]
                : []),
            ...(a.type !== "pushdown" && a.states.length && classify(a).deterministic
                ? [{ label: "Minimize DFA", action: () => SandboxManager.minimizeCurrent() }]
                : []),
            { label: "Organize layout", action: () => SandboxManager.organize() },
            { label: "Fit view", action: () => SandboxManager.canvas.fit() },
        ]);
    }
};
