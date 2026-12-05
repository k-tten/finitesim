import { Automaton, classify, deadStates, EPSILON, epsilonClosure, getState } from "../automaton/model";
import { convexHull, loopGeometry, snapshotBounds, STATE_RADIUS } from "./geometry";
import type { CanvasRenderOptions, Caption, Edge, Point, StateColor } from "./types";

const SVG_NS = "http://www.w3.org/2000/svg";

export class SvgRenderer {
    render(
        automaton: Automaton,
        edges: Edge[],
        options: CanvasRenderOptions,
        active: Set<string>,
        color: StateColor,
        caption: Caption | null,
    ): SVGSVGElement {
        const bounds = snapshotBounds(automaton, caption);
        const svg = document.createElementNS(SVG_NS, "svg");
        svg.setAttribute("xmlns", SVG_NS);
        svg.setAttribute("width", `${bounds.width}`);
        svg.setAttribute("height", `${bounds.height}`);
        svg.setAttribute("viewBox", `0 0 ${bounds.width} ${bounds.height}`);

        const element = (tag: string, attributes: Record<string, string | number> = {}) => {
            const node = document.createElementNS(SVG_NS, tag);
            for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, `${value}`);
            return node;
        };
        const addText = (
            parent: Element,
            value: string,
            x: number,
            y: number,
            fill: string,
            fontSize: number,
            anchor = "middle",
            fontFamily = "system-ui, sans-serif",
        ) => {
            const node = element("text", {
                x,
                y,
                fill,
                "font-size": fontSize,
                "font-family": fontFamily,
                "text-anchor": anchor,
                "dominant-baseline": "central",
            });
            node.textContent = value;
            parent.appendChild(node);
            return node;
        };

        svg.appendChild(element("rect", { width: bounds.width, height: bounds.height, fill: "#ffffff" }));
        const drawing = element("g", { transform: `translate(${bounds.offsetX} ${bounds.offsetY})` });
        svg.appendChild(drawing);

        const measureContext = document.createElement("canvas").getContext("2d")!;
        measureContext.font = "16px system-ui, sans-serif";
        const untestedEdges = options.highlightUntested ? options.untestedTransitions : new Set<string>();
        const addArrow = (from: Point, to: Point, stroke: string, shaft = false) => {
            const angle = Math.atan2(to.y - from.y, to.x - from.x);
            const length = 10 * Math.cos(0.4);
            const halfHeight = 10 * Math.sin(0.4);
            const base = { x: to.x - length * Math.cos(angle), y: to.y - length * Math.sin(angle) };
            const perpendicular = { x: -Math.sin(angle), y: Math.cos(angle) };
            if (shaft) {
                drawing.appendChild(
                    element("path", {
                        d: `M ${from.x} ${from.y} L ${to.x} ${to.y}`,
                        fill: "none",
                        stroke,
                        "stroke-width": 2,
                    }),
                );
            }
            drawing.appendChild(
                element("polygon", {
                    points: `${to.x},${to.y} ${base.x + perpendicular.x * halfHeight},${base.y + perpendicular.y * halfHeight} ${base.x - perpendicular.x * halfHeight},${base.y - perpendicular.y * halfHeight}`,
                    fill: stroke,
                }),
            );
        };

        for (const edge of edges) {
            const untestedSymbols = edge.symbols.filter((symbol) =>
                untestedEdges.has(`${edge.from}\u0000${edge.to}\u0000${symbol === EPSILON ? "" : symbol}`),
            );
            const stroke = untestedSymbols.length ? "#d97706" : "#1f2937";
            let path: string;
            let arrowFrom = edge.c;
            if (edge.loop) {
                const state = getState(automaton, edge.from)!;
                const { c1, c2 } = loopGeometry(state, edge.loopDirection ?? { x: 0, y: -1 });
                path = `M ${edge.p0.x} ${edge.p0.y} C ${c1.x} ${c1.y} ${c2.x} ${c2.y} ${edge.p2.x} ${edge.p2.y}`;
                arrowFrom = c2;
            } else {
                path = `M ${edge.p0.x} ${edge.p0.y} Q ${edge.c.x} ${edge.c.y} ${edge.p2.x} ${edge.p2.y}`;
            }
            drawing.appendChild(
                element("path", {
                    d: path,
                    fill: "none",
                    stroke,
                    "stroke-width": 2,
                    ...(untestedSymbols.length ? { "stroke-dasharray": "5 4" } : {}),
                }),
            );
            addArrow(arrowFrom, edge.p2, stroke);

            if (automaton.type === "pushdown") {
                addText(drawing, edge.label, edge.labelPos.x, edge.labelPos.y, "#b91c1c", 16);
                continue;
            }

            const commaWidth = measureContext.measureText(",").width;
            const widths = edge.symbols.map((symbol) => measureContext.measureText(symbol).width);
            const totalWidth = widths.reduce((sum, width) => sum + width, 0) + commaWidth * Math.max(0, widths.length - 1);
            let labelX = edge.labelPos.x - totalWidth / 2;
            edge.symbols.forEach((symbol, index) => {
                const symbolWidth = widths[index];
                addText(
                    drawing,
                    symbol,
                    labelX + symbolWidth / 2,
                    edge.labelPos.y,
                    untestedSymbols.includes(symbol) ? "#b45309" : "#b91c1c",
                    16,
                );
                labelX += symbolWidth;
                if (index < edge.symbols.length - 1) {
                    addText(drawing, ",", labelX + commaWidth / 2, edge.labelPos.y, "#b91c1c", 16);
                    labelX += commaWidth;
                }
            });
        }

        const deterministic = classify(automaton).deterministic;
        const showClosures = options.showEpsilonClosures && automaton.type !== "pushdown" && !deterministic;
        if (showClosures) {
            const closures = new Map<string, typeof automaton.states>();
            for (const state of automaton.states) {
                const closure = epsilonClosure(automaton, [state.id]);
                const members = automaton.states.filter((candidate) => closure.has(candidate.id));
                if (members.length < 2) continue;
                const key = members.map((member) => member.id).sort().join("\u0000");
                if (!closures.has(key)) closures.set(key, members);
            }
            for (const members of closures.values()) {
                const points = members.flatMap((state) =>
                    Array.from({ length: 24 }, (_, i) => {
                        const angle = (i / 24) * Math.PI * 2;
                        return {
                            x: state.x + Math.cos(angle) * (STATE_RADIUS + 10),
                            y: state.y + Math.sin(angle) * (STATE_RADIUS + 10),
                        };
                    }),
                );
                const hull = convexHull(points);
                drawing.appendChild(
                    element("polygon", {
                        points: hull.map((point) => `${point.x},${point.y}`).join(" "),
                        fill: "none",
                        stroke: "#a78bfa",
                        "stroke-width": 1.5,
                        "stroke-dasharray": "6 4",
                    }),
                );
            }
        }

        if (automaton.start) {
            const state = getState(automaton, automaton.start);
            if (state) {
                addArrow(
                    { x: state.x - STATE_RADIUS - 36, y: state.y },
                    { x: state.x - STATE_RADIUS, y: state.y },
                    "#1f2937",
                    true,
                );
            }
        }

        const dead =
            options.highlightDeadStates && automaton.type !== "pushdown" ? deadStates(automaton) : new Set<string>();
        const present = new Set(automaton.transitions.map((transition) => `${transition.from}\u0000${transition.symbol}`));
        for (const state of automaton.states) {
            const isActive = active.has(state.id);
            const activeFill = typeof color === "string" ? color : color(state.id);
            const fill = isActive
                ? activeFill
                : dead.has(state.id)
                    ? "#fce7f3"
                    : options.highlightUntested && options.untestedStates.has(state.id)
                        ? "#ffedd5"
                        : "#ffffff";
            const untested = options.highlightUntested && options.untestedStates.has(state.id);
            drawing.appendChild(
                element("circle", {
                    cx: state.x,
                    cy: state.y,
                    r: STATE_RADIUS,
                    fill,
                    stroke: untested ? "#d97706" : "#1f2937",
                    "stroke-width": 2,
                    ...(untested ? { "stroke-dasharray": "4 3" } : {}),
                }),
            );
            if (state.accepting) {
                drawing.appendChild(
                    element("circle", {
                        cx: state.x,
                        cy: state.y,
                        r: STATE_RADIUS - 5,
                        fill: "none",
                        stroke: "#1f2937",
                        "stroke-width": 2,
                    }),
                );
            }
            const label = element("text", {
                x: state.x,
                y: state.y,
                fill: isActive ? "#ffffff" : "#111827",
                "font-size": 16,
                "font-family": "system-ui, sans-serif",
                "text-anchor": "middle",
                "dominant-baseline": "central",
            });
            const name = /^(\D*)(\d+)$/.exec(state.id);
            if (name) {
                const main = element("tspan");
                main.textContent = name[1];
                label.appendChild(main);
                const subscript = element("tspan", { "font-size": 11, "baseline-shift": "sub" });
                subscript.textContent = name[2];
                label.appendChild(subscript);
            } else {
                label.textContent = state.id;
            }
            drawing.appendChild(label);

            if (showClosures) {
                const closure = epsilonClosure(automaton, [state.id]);
                const members = automaton.states
                    .filter((candidate) => closure.has(candidate.id))
                    .map((candidate) => candidate.id);
                addText(drawing, `ε: {${members.join(", ")}}`, state.x, state.y + STATE_RADIUS + 12, "#6b21a8", 11);
            }
            if (automaton.type !== "pushdown" && options.highlightMissingTransitions && deterministic) {
                const missing = automaton.alphabet.filter((symbol) => !present.has(`${state.id}\u0000${symbol}`));
                if (missing.length) {
                    addText(drawing, `Missing: ${missing.join(", ")}`, state.x, state.y - STATE_RADIUS - 12, "#9ca3af", 11);
                }
            }
        }

        if (caption) this.#drawCaption(svg, addText, element, measureContext, caption);
        return svg;
    }

    #drawCaption(
        svg: SVGSVGElement,
        addText: (
            parent: Element,
            value: string,
            x: number,
            y: number,
            fill: string,
            fontSize: number,
            anchor?: string,
            fontFamily?: string,
        ) => SVGElement,
        element: (tag: string, attributes?: Record<string, string | number>) => SVGElement,
        measureContext: CanvasRenderingContext2D,
        caption: Caption,
    ): void {
        measureContext.font = "16px ui-monospace, monospace";
        const fontFamily = "ui-monospace, monospace";
        addText(svg, "Input:", 14, 22, "#4b5563", 16, "start", fontFamily);
        let x = 14 + measureContext.measureText("Input: ").width;
        if (caption.chars.length === 0) {
            addText(svg, "(empty string)", x, 22, "#4b5563", 16, "start", fontFamily);
        }
        caption.chars.forEach((character, index) => {
            const width = measureContext.measureText(character).width;
            if (index === caption.pos) {
                svg.appendChild(element("rect", { x: x - 2, y: 11, width: width + 4, height: 22, fill: "#fde68a" }));
            }
            addText(
                svg,
                character,
                x,
                22,
                index < caption.pos ? "#9ca3af" : "#111827",
                16,
                "start",
                fontFamily,
            );
            x += width + 4;
        });
        addText(svg, caption.info, 14, 48, "#4b5563", 14, "start");
    }
}
