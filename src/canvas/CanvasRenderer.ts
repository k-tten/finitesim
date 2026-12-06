import { Automaton, EPSILON, classify, deadStates, epsilonClosure, getState } from "../automaton/model";
import { convexHull, loopGeometry, snapshotBounds, STATE_RADIUS } from "./geometry";
import type { CanvasAnimation, CanvasRenderOptions, Caption, Edge, Point, StateColor } from "./types";

export class CanvasRenderer {
    render(ctx: CanvasRenderingContext2D, automaton: Automaton, edges: Edge[], options: CanvasRenderOptions): void {
        this.#paint(ctx, automaton, edges, options);
    }

    snapshot(
        automaton: Automaton,
        edges: Edge[],
        options: CanvasRenderOptions,
        active: Set<string>,
        color: StateColor,
        caption: Caption | null,
        size?: { w: number; h: number },
        highlightedEdges?: Set<string>,
    ): HTMLCanvasElement {
        const bounds = snapshotBounds(automaton, caption, size);
        const scale = 2;
        const out = document.createElement("canvas");
        out.width = bounds.width * scale;
        out.height = bounds.height * scale;
        const ctx = out.getContext("2d")!;
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, out.width, out.height);

        const animation: CanvasAnimation | null = highlightedEdges?.size
            ? {
                  edges: highlightedEdges,
                  t: 1,
                  r: 0,
                  drain: new Set(),
                  d: 0,
                  fill: new Set(),
                  f: 0,
              }
            : null;
        ctx.setTransform(scale, 0, 0, scale, bounds.offsetX * scale, bounds.offsetY * scale);
        this.#paint(ctx, automaton, edges, {
            ...options,
            active,
            color,
            animation,
            linkFrom: null,
        });
        ctx.setTransform(scale, 0, 0, scale, 0, 0);
        if (caption) this.#drawCaption(ctx, caption);
        return out;
    }

    #paint(ctx: CanvasRenderingContext2D, automaton: Automaton, edges: Edge[], options: CanvasRenderOptions): void {
        const dead = options.highlightDeadStates && automaton.type !== "pushdown" ? deadStates(automaton) : new Set<string>();
        const showClosures =
            options.showEpsilonClosures && automaton.type !== "pushdown" && !classify(automaton).deterministic;
        ctx.lineWidth = 2;
        ctx.font = "16px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";

        for (const edge of edges) this.#drawEdge(ctx, automaton, edge, options);
        if (showClosures) this.#drawEpsilonClosureLoops(ctx, automaton);

        if (automaton.start) {
            const state = getState(automaton, automaton.start);
            if (state) {
                ctx.strokeStyle = "#1f2937";
                ctx.lineWidth = 2;
                this.#arrow(
                    ctx,
                    { x: state.x - STATE_RADIUS - 36, y: state.y },
                    { x: state.x - STATE_RADIUS, y: state.y },
                    true,
                );
            }
        }

        for (const state of automaton.states) {
            const active = options.active.has(state.id);
            const fillColor = typeof options.color === "string" ? options.color : options.color(state.id);
            const animation = options.animation;
            const fading = animation?.fade?.has(state.id) ?? false;
            const fadeAmount = fading ? animation?.fadeAmount ?? 0 : 0;
            ctx.beginPath();
            ctx.arc(state.x, state.y, STATE_RADIUS, 0, Math.PI * 2);
            if (fading) {
                ctx.fillStyle = "#ffffff";
                ctx.fill();
                ctx.save();
                ctx.globalAlpha *= 1 - fadeAmount;
                ctx.fillStyle = fillColor;
                ctx.fill();
                ctx.restore();
            } else {
                ctx.fillStyle = active
                    ? fillColor
                    : dead.has(state.id)
                      ? "#fce7f3"
                      : options.highlightUntested && options.untestedStates.has(state.id)
                        ? "#ffedd5"
                        : "#ffffff";
                ctx.fill();
            }
            let level = active ? 1 : 0;
            if (animation && (animation.drain.has(state.id) || animation.fill.has(state.id))) {
                const draining = animation.drain.has(state.id);
                const edge = edges.find(
                    (item) =>
                        (draining ? item.from : item.to) === state.id &&
                        animation.edges.has(`${item.from}\u0000${item.to}`),
                );
                const tip = edge ? (draining ? edge.p0 : edge.p2) : { x: state.x, y: state.y + 1 };
                const angle = Math.atan2(tip.y - state.y, tip.x - state.x);
                const amount = draining ? animation.d : animation.f;
                level = draining ? 1 - amount : amount;
                ctx.save();
                ctx.beginPath();
                ctx.arc(state.x, state.y, STATE_RADIUS, 0, Math.PI * 2);
                ctx.clip();
                ctx.translate(state.x, state.y);
                ctx.rotate(angle);
                ctx.fillStyle = "#ffffff";
                ctx.fillRect(-STATE_RADIUS, -STATE_RADIUS, 2 * STATE_RADIUS, 2 * STATE_RADIUS);
                ctx.fillStyle = fillColor;
                if (draining) {
                    ctx.fillRect(
                        -STATE_RADIUS + 2 * STATE_RADIUS * amount,
                        -STATE_RADIUS,
                        2 * STATE_RADIUS * (1 - amount),
                        2 * STATE_RADIUS,
                    );
                } else {
                    ctx.fillRect(
                        STATE_RADIUS * (1 - 2 * amount),
                        -STATE_RADIUS,
                        2 * STATE_RADIUS * amount,
                        2 * STATE_RADIUS,
                    );
                }
                ctx.restore();
            }
            const untested = options.highlightUntested && options.untestedStates.has(state.id);
            ctx.strokeStyle = untested ? "#d97706" : "#1f2937";
            ctx.lineWidth = 2;
            ctx.setLineDash(untested ? [4, 3] : []);
            ctx.stroke();
            ctx.setLineDash([]);
            if (state.accepting) {
                ctx.beginPath();
                ctx.arc(state.x, state.y, STATE_RADIUS - 5, 0, Math.PI * 2);
                ctx.strokeStyle = "#1f2937";
                ctx.stroke();
            }
            if (fading) {
                const dark = [17, 24, 39];
                ctx.fillStyle = `rgb(${dark.map((channel) => Math.round(255 + (channel - 255) * fadeAmount)).join(",")})`;
            } else {
                ctx.fillStyle = level > 0.5 ? "#ffffff" : "#111827";
            }
            this.#drawName(ctx, state.id, state.x, state.y);
            if (showClosures) {
                const closure = epsilonClosure(automaton, [state.id]);
                const members = automaton.states.filter((candidate) => closure.has(candidate.id)).map((item) => item.id);
                ctx.font = "11px system-ui, sans-serif";
                ctx.fillStyle = "#6b21a8";
                ctx.fillText(`ε: {${members.join(", ")}}`, state.x, state.y + STATE_RADIUS + 12);
                ctx.font = "16px system-ui, sans-serif";
            }
            ctx.restore();
        }

        this.#drawMissingTransitions(ctx, automaton, options);
        if (options.linkFrom) {
            const state = getState(automaton, options.linkFrom);
            if (state) {
                ctx.setLineDash([6, 5]);
                ctx.strokeStyle = "#6b7280";
                ctx.beginPath();
                ctx.moveTo(state.x, state.y);
                ctx.lineTo(options.mouse.x, options.mouse.y);
                ctx.stroke();
                ctx.setLineDash([]);
            }
        }
    }

    #drawName(ctx: CanvasRenderingContext2D, name: string, x: number, y: number): void {
        const match = /^(\D*)(\d+)$/.exec(name);
        if (!match) return void ctx.fillText(name, x, y);
        const main = "16px system-ui, sans-serif";
        const sub = "11px system-ui, sans-serif";
        ctx.font = main;
        const mainWidth = ctx.measureText(match[1]).width;
        ctx.font = sub;
        const subWidth = ctx.measureText(match[2]).width;
        const left = x - (mainWidth + subWidth) / 2;
        ctx.textAlign = "left";
        ctx.font = main;
        ctx.fillText(match[1], left, y - 1);
        ctx.font = sub;
        ctx.fillText(match[2], left + mainWidth, y + 5);
        ctx.textAlign = "center";
        ctx.font = main;
    }

    #drawEpsilonClosureLoops(ctx: CanvasRenderingContext2D, automaton: Automaton): void {
        const closures = new Map<string, typeof automaton.states>();
        for (const state of automaton.states) {
            const closure = epsilonClosure(automaton, [state.id]);
            const members = automaton.states.filter((candidate) => closure.has(candidate.id));
            if (members.length < 2) continue;
            const key = members.map((member) => member.id).sort().join("\u0000");
            if (!closures.has(key)) closures.set(key, members);
        }

        ctx.save();
        ctx.strokeStyle = "#a78bfa";
        ctx.lineWidth = 1.5;
        ctx.setLineDash([6, 4]);
        for (const members of closures.values()) {
            const hull = convexHull(members.map((state) => ({ x: state.x, y: state.y })));
            const radius = STATE_RADIUS + 10;
            ctx.beginPath();
            if (hull.length === 1) {
                ctx.arc(hull[0].x, hull[0].y, radius, 0, Math.PI * 2);
            } else if (hull.length === 2) {
                const [first, second] = hull;
                const angle = Math.atan2(second.y - first.y, second.x - first.x);
                const normal = { x: Math.cos(angle - Math.PI / 2), y: Math.sin(angle - Math.PI / 2) };
                const startAngle = angle - Math.PI / 2;
                ctx.moveTo(first.x + normal.x * radius, first.y + normal.y * radius);
                ctx.lineTo(second.x + normal.x * radius, second.y + normal.y * radius);
                ctx.arc(second.x, second.y, radius, startAngle, startAngle + Math.PI);
                ctx.lineTo(first.x - normal.x * radius, first.y - normal.y * radius);
                ctx.arc(first.x, first.y, radius, startAngle + Math.PI, startAngle + Math.PI * 2);
                ctx.closePath();
            } else {
                const edgeNormal = (from: Point, to: Point) => norm(to.y - from.y, from.x - to.x);
                const firstPrevious = hull[hull.length - 1];
                const firstNormal = edgeNormal(firstPrevious, hull[0]);
                ctx.moveTo(hull[0].x + firstNormal.x * radius, hull[0].y + firstNormal.y * radius);
                for (let i = 0; i < hull.length; i++) {
                    const point = hull[i];
                    const previous = hull[(i + hull.length - 1) % hull.length];
                    const next = hull[(i + 1) % hull.length];
                    const previousNormal = edgeNormal(previous, point);
                    const nextNormal = edgeNormal(point, next);
                    ctx.arc(
                        point.x,
                        point.y,
                        radius,
                        Math.atan2(previousNormal.y, previousNormal.x),
                        Math.atan2(nextNormal.y, nextNormal.x),
                    );
                    ctx.lineTo(next.x + nextNormal.x * radius, next.y + nextNormal.y * radius);
                }
                ctx.closePath();
            }
            ctx.stroke();
        }
        ctx.restore();
    }

    #drawMissingTransitions(ctx: CanvasRenderingContext2D, automaton: Automaton, options: CanvasRenderOptions): void {
        if (automaton.type === "pushdown" || !options.highlightMissingTransitions || !classify(automaton).deterministic)
            return;

        const present = new Set(automaton.transitions.map((transition) => `${transition.from}\u0000${transition.symbol}`));
        ctx.save();
        ctx.font = "11px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        for (const state of automaton.states) {
            const symbols = automaton.alphabet.filter((symbol) => !present.has(`${state.id}\u0000${symbol}`));
            if (symbols.length === 0) continue;
            ctx.fillStyle = "#9ca3af";
            ctx.fillText(`Missing: ${symbols.join(", ")}`, state.x, state.y - STATE_RADIUS - 12);
        }
        ctx.restore();
    }

    #drawCaption(ctx: CanvasRenderingContext2D, caption: Caption): void {
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.font = "16px ui-monospace, monospace";
        ctx.fillStyle = "#4b5563";
        ctx.fillText("Input:", 14, 22);
        let x = 14 + ctx.measureText("Input: ").width;
        if (caption.chars.length === 0) ctx.fillText("(empty string)", x, 22);
        caption.chars.forEach((character, index) => {
            const width = ctx.measureText(character).width;
            if (index === caption.pos) {
                ctx.fillStyle = "#fde68a";
                ctx.fillRect(x - 2, 11, width + 4, 22);
            }
            ctx.fillStyle = index < caption.pos ? "#9ca3af" : "#111827";
            ctx.fillText(character, x, 22);
            x += width + 4;
        });
        ctx.font = "14px system-ui, sans-serif";
        ctx.fillStyle = "#4b5563";
        ctx.fillText(caption.info, 14, 48);
    }

    #drawEdge(ctx: CanvasRenderingContext2D, automaton: Automaton, edge: Edge, options: CanvasRenderOptions): void {
        const key = `${edge.from}\u0000${edge.to}`;
        const animation = options.animation?.edges.has(key) ? options.animation : null;
        const untestedSymbols = options.highlightUntested
            ? new Set(
                  edge.symbols.filter((symbol) =>
                      options.untestedTransitions.has(
                          `${edge.from}\u0000${edge.to}\u0000${symbol === EPSILON ? "" : symbol}`,
                      ),
                  ),
              )
            : new Set<string>();
        const untested = untestedSymbols.size > 0;
        const range: [number, number] | undefined =
            animation && !animation.reveal
                ? [clamp01((animation.r - 0.9) / 0.1), clamp01((animation.t - 0.9) / 0.1)]
                : undefined;
        if (!animation?.reveal) {
            ctx.strokeStyle = untested ? "#d97706" : "#1f2937";
            ctx.lineWidth = 2;
            ctx.setLineDash(untested ? [5, 4] : []);
            ctx.beginPath();
            ctx.moveTo(edge.p0.x, edge.p0.y);
            if (edge.loop) {
                const state = getState(automaton, edge.from)!;
                const { c1, c2 } = loopGeometry(state, edge.loopDirection ?? { x: 0, y: -1 });
                ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, edge.p2.x, edge.p2.y);
                ctx.stroke();
                this.#arrow(ctx, c2, edge.p2, false, range, untested ? "#d97706" : "#1f2937");
            } else {
                ctx.quadraticCurveTo(edge.c.x, edge.c.y, edge.p2.x, edge.p2.y);
                ctx.stroke();
                this.#arrow(ctx, edge.c, edge.p2, false, range, untested ? "#d97706" : "#1f2937");
            }
            ctx.setLineDash([]);
        }
        if (animation && animation.t > 0) this.#drawProgress(ctx, automaton, edge, animation.r, animation.t);
        if (automaton.type === "pushdown") {
            ctx.fillStyle = "#b91c1c";
            ctx.fillText(edge.label, edge.labelPos.x, edge.labelPos.y);
            return;
        }
        const commaWidth = ctx.measureText(",").width;
        const labelWidth =
            edge.symbols.reduce((width, symbol) => width + ctx.measureText(symbol).width, 0) +
            Math.max(0, edge.symbols.length - 1) * commaWidth;
        let labelX = edge.labelPos.x - labelWidth / 2;
        for (const [index, symbol] of edge.symbols.entries()) {
            const symbolWidth = ctx.measureText(symbol).width;
            ctx.fillStyle = untestedSymbols.has(symbol) ? "#b45309" : "#b91c1c";
            ctx.fillText(symbol, labelX + symbolWidth / 2, edge.labelPos.y);
            labelX += symbolWidth;
            if (index < edge.symbols.length - 1) {
                ctx.fillStyle = "#b91c1c";
                ctx.fillText(",", labelX + commaWidth / 2, edge.labelPos.y);
                labelX += commaWidth;
            }
        }
    }

    #pointAt(automaton: Automaton, edge: Edge, t: number): Point {
        const u = 1 - t;
        if (edge.loop) {
            const state = getState(automaton, edge.from)!;
            const { c1, c2 } = loopGeometry(state, edge.loopDirection ?? { x: 0, y: -1 });
            const [a, b, c, d] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
            return {
                x: a * edge.p0.x + b * c1.x + c * c2.x + d * edge.p2.x,
                y: a * edge.p0.y + b * c1.y + c * c2.y + d * edge.p2.y,
            };
        }
        return {
            x: u * u * edge.p0.x + 2 * u * t * edge.c.x + t * t * edge.p2.x,
            y: u * u * edge.p0.y + 2 * u * t * edge.c.y + t * t * edge.p2.y,
        };
    }

    #drawProgress(
        ctx: CanvasRenderingContext2D,
        automaton: Automaton,
        edge: Edge,
        from: number,
        to: number,
    ): void {
        if (from >= to) return;
        const steps = Math.max(2, Math.ceil(40 * (to - from)));
        const first = this.#pointAt(automaton, edge, from);
        ctx.strokeStyle = "#3b82f6";
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(first.x, first.y);
        for (let i = 1; i <= steps; i++) {
            const point = this.#pointAt(automaton, edge, from + ((to - from) * i) / steps);
            ctx.lineTo(point.x, point.y);
        }
        ctx.stroke();
        ctx.lineWidth = 2;
        ctx.strokeStyle = "#1f2937";
    }

    #arrow(
        ctx: CanvasRenderingContext2D,
        from: Point,
        to: Point,
        shaft: boolean,
        blue?: [number, number],
        color = "#1f2937",
    ): void {
        const angle = Math.atan2(to.y - from.y, to.x - from.x);
        if (shaft) {
            ctx.beginPath();
            ctx.moveTo(from.x, from.y);
            ctx.lineTo(to.x, to.y);
            ctx.stroke();
        }
        const length = 10 * Math.cos(0.4);
        const fill = (fillColor: string, low: number, high: number) => {
            if (high <= low) return;
            ctx.save();
            ctx.translate(to.x, to.y);
            ctx.rotate(angle);
            ctx.beginPath();
            ctx.rect(-length + low * length - 0.3, -12, (high - low) * length + 0.6, 24);
            ctx.clip();
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(-10 * Math.cos(0.4), -10 * Math.sin(0.4));
            ctx.lineTo(-10 * Math.cos(0.4), 10 * Math.sin(0.4));
            ctx.closePath();
            ctx.fillStyle = fillColor;
            ctx.fill();
            ctx.restore();
        };
        const [low, high] = blue && blue[1] > blue[0] ? blue : [0, 0];
        fill(color, 0, low);
        fill("#3b82f6", low, high);
        fill(color, high, 1);
    }
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

function norm(dx: number, dy: number): Point {
    const length = Math.hypot(dx, dy) || 1;
    return { x: dx / length, y: dy / length };
}
