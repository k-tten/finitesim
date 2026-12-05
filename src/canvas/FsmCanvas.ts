import {
    Automaton,
    EPSILON,
    classify,
    deadStates,
    epsilonClosure,
    getState,
    separate,
} from "../automaton/model";

const R = 26;
const MIN_ZOOM = 0.2;
const MAX_ZOOM = 3;
const WORLD_LIMIT = 2500;

interface Pt {
    x: number;
    y: number;
}

interface Edge {
    from: string;
    to: string;
    symbols: string[];
    label: string;
    p0: Pt;
    c: Pt;
    p2: Pt;
    labelPos: Pt;
    loop: boolean;
    loopDirection?: Pt;
}

export interface Caption {
    chars: string[];
    pos: number;
    info: string;
}

export type Hit = { kind: "state"; id: string } | { kind: "edge"; from: string; to: string } | { kind: "none" };

export interface CanvasHost {
    onChange(): void;
    onContext(clientX: number, clientY: number, hit: Hit, world: Pt): void;
    onLinkTarget(id: string): void;
}

const norm = (dx: number, dy: number): Pt => {
    const d = Math.hypot(dx, dy) || 1;
    return { x: dx / d, y: dy / d };
};

function convexHull(points: Pt[]): Pt[] {
    const sorted = points
        .slice()
        .sort((a, b) => a.x - b.x || a.y - b.y)
        .filter((point, index, all) => index === 0 || point.x !== all[index - 1].x || point.y !== all[index - 1].y);
    if (sorted.length < 3) return sorted;

    const cross = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
    const lower: Pt[] = [];
    for (const point of sorted) {
        while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], point) <= 0) lower.pop();
        lower.push(point);
    }

    const upper: Pt[] = [];
    for (const point of sorted.slice().reverse()) {
        while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], point) <= 0)
            upper.pop();
        upper.push(point);
    }

    return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

function loopGeometry(s: Pt, direction: Pt): { p0: Pt; c: Pt; p2: Pt; c1: Pt; c2: Pt } {
    const tangent = { x: -direction.y, y: direction.x };
    const c = { x: s.x + direction.x * R * 3.2, y: s.y + direction.y * R * 3.2 };
    return {
        p0: { x: s.x + direction.x * R * 0.83 - tangent.x * R * 0.55, y: s.y + direction.y * R * 0.83 - tangent.y * R * 0.55 },
        c,
        p2: { x: s.x + direction.x * R * 0.83 + tangent.x * R * 0.55, y: s.y + direction.y * R * 0.83 + tangent.y * R * 0.55 },
        c1: { x: c.x - tangent.x * R * 1.6, y: c.y - tangent.y * R * 1.6 },
        c2: { x: c.x + tangent.x * R * 1.6, y: c.y + tangent.y * R * 1.6 },
    };
}

function loopPoints(s: Pt, direction: Pt, steps: number): Pt[] {
    const { p0, p2, c1, c2 } = loopGeometry(s, direction);
    const points: Pt[] = [];
    for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const u = 1 - t;
        points.push({
            x: u ** 3 * p0.x + 3 * u ** 2 * t * c1.x + 3 * u * t ** 2 * c2.x + t ** 3 * p2.x,
            y: u ** 3 * p0.y + 3 * u ** 2 * t * c1.y + 3 * u * t ** 2 * c2.y + t ** 3 * p2.y,
        });
    }
    return points;
}

function computeEdges(
    a: Automaton,
    previousEdges: Edge[] = [],
    movingStateId?: string,
    loopsAlwaysUpright = false,
): Edge[] {
    const groups = new Map<string, { from: string; to: string; symbols: string[] }>();
    const center = a.states.length
        ? {
              x: a.states.reduce((sum, state) => sum + state.x, 0) / a.states.length,
              y: a.states.reduce((sum, state) => sum + state.y, 0) / a.states.length,
          }
        : { x: 0, y: 0 };
    for (const t of a.transitions) {
        const key = `${t.from}\u0000${t.to}`;
        if (!groups.has(key)) groups.set(key, { from: t.from, to: t.to, symbols: [] });
        groups.get(key)!.symbols.push(t.symbol === "" ? EPSILON : t.symbol);
    }
    const previousByKey = new Map(previousEdges.map((edge) => [`${edge.from}\u0000${edge.to}`, edge]));
    const edges: Edge[] = [];
    for (const g of groups.values()) {
        const s = getState(a, g.from);
        const d = getState(a, g.to);
        if (!s || !d) continue;
        const symbols = g.symbols.sort();
        const label = symbols.join(",");
        const previous = previousByKey.get(`${g.from}\u0000${g.to}`);
        if (movingStateId && previous && g.from !== movingStateId && g.to !== movingStateId) {
            edges.push(previous);
            continue;
        }
        if (s === d) {
            const direction = movingStateId && !loopsAlwaysUpright
                ? (previous?.loopDirection ?? { x: 0, y: -1 })
                : { x: 0, y: -1 };
            const geometry = loopGeometry(s, direction);
            edges.push({
                from: g.from,
                to: g.to,
                symbols,
                label,
                loop: true,
                loopDirection: direction,
                p0: geometry.p0,
                c: geometry.c,
                p2: geometry.p2,
                labelPos: { x: s.x + direction.x * (R * 2.6 + 10), y: s.y + direction.y * (R * 2.6 + 10) },
            });
            continue;
        }
        const dir = norm(d.x - s.x, d.y - s.y);
        const perp = { x: -dir.y, y: dir.x };
        const curved = groups.has(`${g.to}\u0000${g.from}`);
        const off = curved ? 50 : 0;
        const c = { x: (s.x + d.x) / 2 + perp.x * off, y: (s.y + d.y) / 2 + perp.y * off };
        const u = norm(c.x - s.x, c.y - s.y);
        const v = norm(c.x - d.x, c.y - d.y);
        const p0 = { x: s.x + u.x * R, y: s.y + u.y * R };
        const p2 = { x: d.x + v.x * R, y: d.y + v.y * R };
        const mid = { x: 0.25 * p0.x + 0.5 * c.x + 0.25 * p2.x, y: 0.25 * p0.y + 0.5 * c.y + 0.25 * p2.y };
        const outward = (mid.x - center.x) * perp.x + (mid.y - center.y) * perp.y >= 0 ? 1 : -1;
        edges.push({
            from: g.from,
            to: g.to,
            symbols,
            label,
            loop: false,
            p0,
            c,
            p2,
            labelPos: { x: mid.x + perp.x * outward * 16, y: mid.y + perp.y * outward * 16 },
        });
    }

    if (loopsAlwaysUpright) return edges;

    const otherEdges = edges.filter((edge) => !edge.loop);
    const edgeSampleSteps = movingStateId ? 6 : 16;
    const edgePaths = otherEdges.map((otherEdge) => ({
        start: getState(a, otherEdge.from)!,
        end: getState(a, otherEdge.to)!,
        points: Array.from({ length: edgeSampleSteps + 1 }, (_, i) => {
            const t = i / edgeSampleSteps;
            const u = 1 - t;
            return {
                x: u * u * otherEdge.p0.x + 2 * u * t * otherEdge.c.x + t * t * otherEdge.p2.x,
                y: u * u * otherEdge.p0.y + 2 * u * t * otherEdge.c.y + t * t * otherEdge.p2.y,
            };
        }),
    }));
    for (const edge of edges) {
        if (!edge.loop) continue;
        const s = getState(a, edge.from)!;
        const dragRouting = movingStateId !== undefined;
        const loopSampleSteps = dragRouting ? 10 : 16;
        const coarseSteps = dragRouting ? 12 : 32;
        const refinementSteps = dragRouting ? 8 : 12;
        const clearanceAt = (angle: number): number => {
            const direction = { x: Math.cos(angle), y: Math.sin(angle) };
            const points = loopPoints(s, direction, loopSampleSteps);
            points.push({
                x: s.x + direction.x * (R * 2.6 + 10),
                y: s.y + direction.y * (R * 2.6 + 10),
            });
            let clearance = Infinity;
            for (const point of points) {
                if (Math.hypot(point.x - s.x, point.y - s.y) < R + 8) continue;
                for (const other of a.states) {
                    if (other !== s) {
                        clearance = Math.min(clearance, Math.hypot(point.x - other.x, point.y - other.y) - R - 8);
                    }
                }
                for (const path of edgePaths) {
                    for (const pathPoint of path.points) {
                        if (
                            Math.hypot(pathPoint.x - s.x, pathPoint.y - s.y) < R + 8 &&
                            (path.start === s || path.end === s)
                        ) {
                            continue;
                        }
                        clearance = Math.min(clearance, Math.hypot(point.x - pathPoint.x, point.y - pathPoint.y) - 10);
                    }
                }
                if (s.id === a.start) {
                    const startArrowSteps = dragRouting ? 4 : 8;
                    for (let i = 0; i <= startArrowSteps; i++) {
                        const t = i / startArrowSteps;
                        const pathPoint = { x: s.x - R - 36 + t * 36, y: s.y };
                        clearance = Math.min(clearance, Math.hypot(point.x - pathPoint.x, point.y - pathPoint.y) - 10);
                    }
                }
            }
            return clearance;
        };

        const angleStep = (Math.PI * 2) / coarseSteps;
        let bestAngle = -Math.PI / 2;
        let bestClearance = -Infinity;
        for (let i = 0; i < coarseSteps; i++) {
            const angle = -Math.PI / 2 + i * angleStep;
            const clearance = clearanceAt(angle);
            if (clearance > bestClearance) {
                bestClearance = clearance;
                bestAngle = angle;
            }
        }

        if (Number.isFinite(bestClearance)) {
            let left = bestAngle - angleStep;
            let right = bestAngle + angleStep;
            const ratio = (Math.sqrt(5) - 1) / 2;
            let first = right - ratio * (right - left);
            let second = left + ratio * (right - left);
            let firstClearance = clearanceAt(first);
            let secondClearance = clearanceAt(second);
            for (let i = 0; i < refinementSteps; i++) {
                if (firstClearance > secondClearance) {
                    right = second;
                    second = first;
                    secondClearance = firstClearance;
                    first = right - ratio * (right - left);
                    firstClearance = clearanceAt(first);
                } else {
                    left = first;
                    first = second;
                    firstClearance = secondClearance;
                    second = left + ratio * (right - left);
                    secondClearance = clearanceAt(second);
                }
            }
            bestAngle = (left + right) / 2;
        }

        const bestDirection = { x: Math.cos(bestAngle), y: Math.sin(bestAngle) };
        const geometry = loopGeometry(s, bestDirection);
        edge.loopDirection = bestDirection;
        edge.p0 = geometry.p0;
        edge.c = geometry.c;
        edge.p2 = geometry.p2;
        edge.labelPos = {
            x: s.x + bestDirection.x * (R * 2.6 + 10),
            y: s.y + bestDirection.y * (R * 2.6 + 10),
        };
    }
    return edges;
}

/** One colour for all active states, or a colour per state id. */
export type StateColor = string | ((id: string) => string);

export class FsmCanvas {
    #ctx: CanvasRenderingContext2D;
    #a: Automaton | null = null;
    #edges: Edge[] = [];
    #edgeLayoutKey = "";
    #drag: { kind: "state"; id: string; dx: number; dy: number } | { kind: "pan"; sx: number; sy: number } | null =
        null;
    #mouse: Pt = { x: 0, y: 0 };
    #canvas: HTMLCanvasElement;
    #host: CanvasHost;
    active = new Set<string>();
    activeColor: StateColor = "#3b82f6";
    loopsAlwaysUpright = false;
    highlightDeadStates = false;
    highlightMissingTransitions = false;
    showEpsilonClosures = false;
    highlightUntested = false;
    untestedStates = new Set<string>();
    untestedTransitions = new Set<string>();
    /** Edges (keyed "from\0to") currently being traversed, with progress t in 0..1. */
    /** Edge progress t (head) and r (tail receding from the source), plus circles being drained (d) or filled (f), each 0..1. */
    anim:
        | {
              edges: Set<string>;
              t: number;
              r: number;
              drain: Set<string>;
              d: number;
              fill: Set<string>;
              f: number;
              /** Hide a newly created edge until its progress stroke reaches it. */
              reveal?: boolean;
          }
        | null = null;
    linkFrom: string | null = null;

    constructor(
        canvas: HTMLCanvasElement,
        host: CanvasHost,
    ) {
        this.#canvas = canvas;
        this.#host = host;
        this.#ctx = canvas.getContext("2d")!;
        new ResizeObserver(() => this.render()).observe(canvas.parentElement!);
        canvas.addEventListener("contextmenu", (e) => {
            e.preventDefault();
            if (!this.#a) return;
            const w = this.#toWorld(e);
            this.#host.onContext(e.clientX, e.clientY, this.#hitTest(w), w);
        });
        canvas.addEventListener("pointerdown", (e) => this.#onDown(e));
        canvas.addEventListener("pointermove", (e) => this.#onMove(e));
        canvas.addEventListener("pointerup", (e) => this.#onUp(e));
        canvas.addEventListener("wheel", (e) => this.#onWheel(e), { passive: false });
    }

    setAutomaton(a: Automaton | null): void {
        this.#a = a;
        this.#drag = null;
        this.render();
    }

    #toWorld(e: { clientX: number; clientY: number }): Pt {
        const r = this.#canvas.getBoundingClientRect();
        const v = this.#a!.view;
        return { x: (e.clientX - r.left - v.x) / v.zoom, y: (e.clientY - r.top - v.y) / v.zoom };
    }

    #hitTest(w: Pt): Hit {
        if (!this.#a) return { kind: "none" };
        for (let i = this.#a.states.length - 1; i >= 0; i--) {
            const s = this.#a.states[i];
            if (Math.hypot(s.x - w.x, s.y - w.y) <= R) return { kind: "state", id: s.id };
        }
        for (const e of this.#edges) {
            if (Math.hypot(e.labelPos.x - w.x, e.labelPos.y - w.y) <= 14) return { kind: "edge", from: e.from, to: e.to };
        }
        return { kind: "none" };
    }

    #onDown(e: PointerEvent): void {
        if (!this.#a || e.button !== 0) return;
        const w = this.#toWorld(e);
        const hit = this.#hitTest(w);
        this.#canvas.setPointerCapture(e.pointerId);
        if (hit.kind === "state") {
            if (this.linkFrom !== null) {
                this.#host.onLinkTarget(hit.id);
                return;
            }
            const s = getState(this.#a, hit.id)!;
            this.#drag = { kind: "state", id: hit.id, dx: s.x - w.x, dy: s.y - w.y };
        } else {
            this.#drag = { kind: "pan", sx: e.clientX - this.#a.view.x, sy: e.clientY - this.#a.view.y };
        }
    }

    #onMove(e: PointerEvent): void {
        if (!this.#a) return;
        const w = this.#toWorld(e);
        this.#mouse = w;
        if (this.#drag?.kind === "state") {
            const s = getState(this.#a, this.#drag.id)!;
            s.x = Math.max(-WORLD_LIMIT, Math.min(WORLD_LIMIT, w.x + this.#drag.dx));
            s.y = Math.max(-WORLD_LIMIT, Math.min(WORLD_LIMIT, w.y + this.#drag.dy));
            separate(this.#a, s);
        } else if (this.#drag?.kind === "pan") {
            this.#a.view.x = e.clientX - this.#drag.sx;
            this.#a.view.y = e.clientY - this.#drag.sy;
            this.clampView();
        } else {
            const hit = this.#hitTest(w);
            this.#canvas.style.cursor = hit.kind === "state" ? (this.linkFrom ? "crosshair" : "grab") : "default";
        }
        this.render();
    }

    #onUp(e: PointerEvent): void {
        if (this.#drag) {
            this.#drag = null;
            this.#canvas.releasePointerCapture(e.pointerId);
            this.render();
            this.#host.onChange();
        }
    }

    #onWheel(e: WheelEvent): void {
        e.preventDefault();
        if (!this.#a) return;
        const v = this.#a.view;
        const r = this.#canvas.getBoundingClientRect();
        const mx = e.clientX - r.left;
        const my = e.clientY - r.top;
        const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, v.zoom * Math.exp(-e.deltaY * 0.0015)));
        v.x = mx - ((mx - v.x) / v.zoom) * zoom;
        v.y = my - ((my - v.y) / v.zoom) * zoom;
        v.zoom = zoom;
        this.clampView();
        this.#host.onChange();
        this.render();
    }

    /** Keeps the world point at the screen centre within WORLD_LIMIT. */
    clampView(): void {
        if (!this.#a) return;
        const v = this.#a.view;
        const w = this.#canvas.clientWidth;
        const h = this.#canvas.clientHeight;
        const cx = Math.max(-WORLD_LIMIT, Math.min(WORLD_LIMIT, (w / 2 - v.x) / v.zoom));
        const cy = Math.max(-WORLD_LIMIT, Math.min(WORLD_LIMIT, (h / 2 - v.y) / v.zoom));
        v.x = w / 2 - cx * v.zoom;
        v.y = h / 2 - cy * v.zoom;
    }

    fit(): void {
        if (!this.#a) return;
        this.fitView();
        this.#host.onChange();
        this.render();
    }

    /** Updates the view to fit the automaton without notifying or rendering. */
    fitView(): void {
        if (!this.#a) return;
        const w = this.#canvas.clientWidth;
        const h = this.#canvas.clientHeight;
        if (this.#a.states.length === 0) {
            this.#a.view = { x: w / 2, y: h / 2, zoom: 1 };
        } else {
            const xs = this.#a.states.map((s) => s.x);
            const ys = this.#a.states.map((s) => s.y);
            const pad = 90;
            const minX = Math.min(...xs) - pad,
                maxX = Math.max(...xs) + pad,
                minY = Math.min(...ys) - pad,
                maxY = Math.max(...ys) + pad;
            const zoom = Math.max(MIN_ZOOM, Math.min(1.5, w / (maxX - minX), h / (maxY - minY)));
            this.#a.view = {
                zoom,
                x: w / 2 - ((minX + maxX) / 2) * zoom,
                y: h / 2 - ((minY + maxY) / 2) * zoom,
            };
        }
        this.clampView();
    }

    edgeLabelScreenPosition(from: string, to: string, symbol: string): { x: number; y: number; fontSize: number } | null {
        if (!this.#a) return null;

        const edge = this.#edges.find((item) => item.from === from && item.to === to);
        if (!edge) return null;

        const rect = this.#canvas.getBoundingClientRect();
        const view = this.#a.view;
        this.#ctx.font = "16px system-ui, sans-serif";

        const symbols = edge.label.split(",");
        const symbolIndex = symbols.indexOf(symbol);
        let labelX = edge.labelPos.x;

        if (symbolIndex >= 0) {
            const labelWidth = this.#ctx.measureText(edge.label).width;
            const prefix = symbols.slice(0, symbolIndex).join(",");
            const prefixWidth = prefix ? this.#ctx.measureText(`${prefix},`).width : 0;
            const symbolWidth = this.#ctx.measureText(symbol).width;

            labelX = edge.labelPos.x - labelWidth / 2 + prefixWidth + symbolWidth / 2;
        }

        return {
            x: rect.left + view.x + labelX * view.zoom,
            y: rect.top + view.y + edge.labelPos.y * view.zoom,
            fontSize: 16 * view.zoom,
        };
    }

    render(): void {
        const c = this.#canvas;
        const dpr = window.devicePixelRatio || 1;
        const w = c.clientWidth;
        const h = c.clientHeight;
        if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) {
            c.width = Math.round(w * dpr);
            c.height = Math.round(h * dpr);
        }
        const ctx = this.#ctx;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, w, h);
        const a = this.#a;
        if (!a) return;
        const v = a.view;
        ctx.setTransform(dpr * v.zoom, 0, 0, dpr * v.zoom, dpr * v.x, dpr * v.y);
        this.#paint(a, this.active, this.activeColor, true);
    }

    /** Draws a name like "s12" as s with a subscript 12, centred on (x, y). */
    #drawName(name: string, x: number, y: number): void {
        const ctx = this.#ctx;
        const m = /^(\D*)(\d+)$/.exec(name);
        if (!m) return void ctx.fillText(name, x, y);
        const main = "16px system-ui, sans-serif";
        const sub = "11px system-ui, sans-serif";
        ctx.font = main;
        const w1 = ctx.measureText(m[1]).width;
        ctx.font = sub;
        const w2 = ctx.measureText(m[2]).width;
        const left = x - (w1 + w2) / 2;
        ctx.textAlign = "left";
        ctx.font = main;
        ctx.fillText(m[1], left, y - 1);
        ctx.font = sub;
        ctx.fillText(m[2], left + w1, y + 5);
        ctx.textAlign = "center";
        ctx.font = main;
    }

    /** Draws the automaton at its current world coordinates using the context's current transform. */
    #paint(a: Automaton, active: Set<string>, color: StateColor, withLink: boolean): void {
        const ctx = this.#ctx;
        const movingStateId = this.#drag?.kind === "state" ? this.#drag.id : undefined;
        const edgeLayoutKey = JSON.stringify([
            a.id,
            a.start,
            a.states.map((state) => [state.id, state.x, state.y]),
            a.transitions.map((transition) => [transition.from, transition.to, transition.symbol]),
            movingStateId,
            this.loopsAlwaysUpright,
        ]);
        if (edgeLayoutKey !== this.#edgeLayoutKey) {
            this.#edges = computeEdges(a, this.#edges, movingStateId, this.loopsAlwaysUpright);
            this.#edgeLayoutKey = edgeLayoutKey;
        }
        const dead = this.highlightDeadStates ? deadStates(a) : new Set<string>();
        const showClosures = this.showEpsilonClosures && !classify(a).deterministic;
        ctx.lineWidth = 2;
        ctx.font = "16px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";

        for (const e of this.#edges) this.#drawEdge(e);
        if (showClosures) this.#drawEpsilonClosureLoops(a);

        if (a.start) {
            const s = getState(a, a.start);
            if (s) {
                ctx.strokeStyle = "#1f2937";
                ctx.lineWidth = 2;
                this.#arrow({ x: s.x - R - 36, y: s.y }, { x: s.x - R, y: s.y }, true);
            }
        }

        for (const s of a.states) {
            const on = active.has(s.id);
            const fillColor = typeof color === "string" ? color : color(s.id);
            ctx.beginPath();
            ctx.arc(s.x, s.y, R, 0, Math.PI * 2);
            ctx.fillStyle = on
                ? fillColor
                : dead.has(s.id)
                  ? "#fce7f3"
                  : this.highlightUntested && this.untestedStates.has(s.id)
                    ? "#ffedd5"
                    : "#ffffff";
            ctx.fill();
            let level = on ? 1 : 0;
            const an = this.anim;
            if (an && (an.drain.has(s.id) || an.fill.has(s.id))) {
                const draining = an.drain.has(s.id);
                const e = this.#edges.find((x) => (draining ? x.from : x.to) === s.id && an.edges.has(`${x.from}\u0000${x.to}`));
                const tip = e ? (draining ? e.p0 : e.p2) : { x: s.x, y: s.y + 1 };
                const ang = Math.atan2(tip.y - s.y, tip.x - s.x);
                const amount = draining ? an.d : an.f;
                level = draining ? 1 - amount : amount;
                ctx.save();
                ctx.beginPath();
                ctx.arc(s.x, s.y, R, 0, Math.PI * 2);
                ctx.clip();
                ctx.translate(s.x, s.y);
                ctx.rotate(ang);
                // The liquid level is a line perpendicular to the arrow; blue leaves/enters through the arrow side.
                ctx.fillStyle = "#ffffff";
                ctx.fillRect(-R, -R, 2 * R, 2 * R);
                ctx.fillStyle = fillColor;
                if (draining) ctx.fillRect(-R + 2 * R * amount, -R, 2 * R * (1 - amount), 2 * R);
                else ctx.fillRect(R * (1 - 2 * amount), -R, R * 2 * amount, 2 * R);
                ctx.restore();
            }
            const untested = this.highlightUntested && this.untestedStates.has(s.id);
            ctx.strokeStyle = untested ? "#d97706" : "#1f2937";
            ctx.lineWidth = 2;
            ctx.setLineDash(untested ? [4, 3] : []);
            ctx.stroke();
            ctx.setLineDash([]);
            if (s.accepting) {
                ctx.beginPath();
                ctx.arc(s.x, s.y, R - 5, 0, Math.PI * 2);
                ctx.strokeStyle = "#1f2937";
                ctx.stroke();
            }
            ctx.fillStyle = level > 0.5 ? "#ffffff" : "#111827";
            this.#drawName(s.id, s.x, s.y);
            if (showClosures) {
                const closure = epsilonClosure(a, [s.id]);
                const members = a.states.filter((state) => closure.has(state.id)).map((state) => state.id);
                ctx.font = "11px system-ui, sans-serif";
                ctx.fillStyle = "#6b21a8";
                ctx.fillText(`ε: {${members.join(", ")}}`, s.x, s.y + R + 12);
                ctx.font = "16px system-ui, sans-serif";
            }
        }

        this.#drawMissingTransitions(a);

        if (withLink && this.linkFrom) {
            const s = getState(a, this.linkFrom);
            if (s) {
                ctx.setLineDash([6, 5]);
                ctx.strokeStyle = "#6b7280";
                ctx.beginPath();
                ctx.moveTo(s.x, s.y);
                ctx.lineTo(this.#mouse.x, this.#mouse.y);
                ctx.stroke();
                ctx.setLineDash([]);
            }
        }
    }

    #drawEpsilonClosureLoops(a: Automaton): void {
        const closures = new Map<string, typeof a.states>();
        for (const state of a.states) {
            const closure = epsilonClosure(a, [state.id]);
            const members = a.states.filter((candidate) => closure.has(candidate.id));
            if (members.length < 2) continue;

            const key = members.map((member) => member.id).sort().join("\u0000");
            if (!closures.has(key)) closures.set(key, members);
        }

        const ctx = this.#ctx;
        ctx.save();
        ctx.strokeStyle = "#a78bfa";
        ctx.lineWidth = 1.5;
        ctx.setLineDash([6, 4]);
        for (const members of closures.values()) {
            const hull = convexHull(members.map((state) => ({ x: state.x, y: state.y })));
            const radius = R + 10;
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
                const edgeNormal = (from: Pt, to: Pt) => norm(to.y - from.y, from.x - to.x);
                const firstPrevious = hull[hull.length - 1];
                const firstNormal = edgeNormal(firstPrevious, hull[0]);
                ctx.moveTo(
                    hull[0].x + firstNormal.x * radius,
                    hull[0].y + firstNormal.y * radius,
                );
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

    #drawMissingTransitions(a: Automaton): void {
        if (!this.highlightMissingTransitions || !classify(a).deterministic) return;

        const present = new Set(a.transitions.map((transition) => `${transition.from}\u0000${transition.symbol}`));
        const ctx = this.#ctx;
        ctx.save();
        ctx.font = "11px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        for (const state of a.states) {
            const symbols = a.alphabet.filter((symbol) => !present.has(`${state.id}\u0000${symbol}`));
            if (symbols.length === 0) continue;

            ctx.fillStyle = "#9ca3af";
            ctx.fillText(`Missing: ${symbols.join(", ")}`, state.x, state.y - R - 12);
        }
        ctx.restore();
    }

    /** Renders the automaton (fitted to its bounds) into an offscreen canvas, optionally with a caption header. */
    snapshot(
        active: Set<string>,
        color: StateColor,
        caption: Caption | null,
        size?: { w: number; h: number },
        highlightedEdges?: Set<string>,
    ): HTMLCanvasElement {
        const a = this.#a!;
        const scale = 2;
        const pad = 40;
        const xs = a.states.map((s) => s.x);
        const ys = a.states.map((s) => s.y);
        const minX = (xs.length ? Math.min(...xs) : 0) - R - pad - 40;
        const maxX = (xs.length ? Math.max(...xs) : 0) + R + pad;
        const minY = (ys.length ? Math.min(...ys) : 0) - R * 3.4 - pad;
        const maxY = (ys.length ? Math.max(...ys) : 0) + R + pad + 40;
        const header = caption ? 64 : 0;
        const w = Math.max(size?.w ?? 0, Math.ceil(maxX - minX), 320);
        const h = Math.max(size?.h ?? 0, Math.ceil(maxY - minY) + header);
        const out = document.createElement("canvas");
        out.width = w * scale;
        out.height = h * scale;
        const ctx = out.getContext("2d")!;
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, out.width, out.height);

        const prev = this.#ctx;
        const prevEdges = this.#edges;
        const prevAnim = this.anim;
        this.anim = highlightedEdges?.size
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
        this.#ctx = ctx;
        try {
            const ox = (w - (maxX - minX)) / 2 - minX;
            const oy = header + (h - header - (maxY - minY)) / 2 - minY;
            ctx.setTransform(scale, 0, 0, scale, ox * scale, oy * scale);
            this.#paint(a, active, color, false);
            ctx.setTransform(scale, 0, 0, scale, 0, 0);
            if (caption) this.#drawCaption(ctx, caption);
        } finally {
            this.#ctx = prev;
            this.#edges = prevEdges;
            this.anim = prevAnim;
        }
        return out;
    }

    snapshotAutomaton(
        automaton: Automaton,
        active: Set<string>,
        color: StateColor,
        caption: Caption | null,
        size?: { w: number; h: number },
        highlightedEdges?: Set<string>,
    ): HTMLCanvasElement {
        const previous = this.#a;
        this.#a = automaton;
        try {
            return this.snapshot(active, color, caption, size, highlightedEdges);
        } finally {
            this.#a = previous;
        }
    }

    #drawCaption(ctx: CanvasRenderingContext2D, c: Caption): void {
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.font = "16px ui-monospace, monospace";
        ctx.fillStyle = "#4b5563";
        ctx.fillText("Input:", 14, 22);
        let x = 14 + ctx.measureText("Input: ").width;
        if (c.chars.length === 0) {
            ctx.fillText("(empty string)", x, 22);
        }
        c.chars.forEach((ch, i) => {
            const cw = ctx.measureText(ch).width;
            if (i === c.pos) {
                ctx.fillStyle = "#fde68a";
                ctx.fillRect(x - 2, 11, cw + 4, 22);
            }
            ctx.fillStyle = i < c.pos ? "#9ca3af" : "#111827";
            ctx.fillText(ch, x, 22);
            x += cw + 4;
        });
        ctx.font = "14px system-ui, sans-serif";
        ctx.fillStyle = "#4b5563";
        ctx.fillText(c.info, 14, 48);
    }

    #drawEdge(e: Edge): void {
        const ctx = this.#ctx;
        const key = `${e.from}\u0000${e.to}`;
        const an = this.anim && this.anim.edges.has(key) ? this.anim : null;
        const untestedSymbols = this.highlightUntested
            ? new Set(
                  e.symbols.filter((symbol) =>
                      this.untestedTransitions.has(
                          `${e.from}\u0000${e.to}\u0000${symbol === EPSILON ? "" : symbol}`,
                      ),
                  ),
              )
            : new Set<string>();
        const untested = untestedSymbols.size > 0;
        const range: [number, number] | undefined =
            an && !an.reveal ? [clamp01((an.r - 0.9) / 0.1), clamp01((an.t - 0.9) / 0.1)] : undefined;
        if (!an?.reveal) {
            ctx.strokeStyle = untested ? "#d97706" : "#1f2937";
            ctx.lineWidth = 2;
            ctx.setLineDash(untested ? [5, 4] : []);
            ctx.beginPath();
            ctx.moveTo(e.p0.x, e.p0.y);
            if (e.loop) {
                const s = getState(this.#a!, e.from)!;
                const { c1, c2 } = loopGeometry(s, e.loopDirection ?? { x: 0, y: -1 });
                ctx.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, e.p2.x, e.p2.y);
                ctx.stroke();
                this.#arrow(c2, e.p2, false, range, untested ? "#d97706" : "#1f2937");
            } else {
                ctx.quadraticCurveTo(e.c.x, e.c.y, e.p2.x, e.p2.y);
                ctx.stroke();
                this.#arrow(e.c, e.p2, false, range, untested ? "#d97706" : "#1f2937");
            }
            ctx.setLineDash([]);
        }
        if (an && an.t > 0) this.#drawProgress(e, an.r, an.t);
        const commaWidth = ctx.measureText(",").width;
        const labelWidth = e.symbols.reduce((width, symbol) => width + ctx.measureText(symbol).width, 0) +
            Math.max(0, e.symbols.length - 1) * commaWidth;
        let labelX = e.labelPos.x - labelWidth / 2;
        for (let i = 0; i < e.symbols.length; i++) {
            const symbol = e.symbols[i];
            const symbolWidth = ctx.measureText(symbol).width;
            ctx.fillStyle = untestedSymbols.has(symbol) ? "#b45309" : "#b91c1c";
            ctx.fillText(symbol, labelX + symbolWidth / 2, e.labelPos.y);
            labelX += symbolWidth;
            if (i < e.symbols.length - 1) {
                ctx.fillStyle = "#b91c1c";
                ctx.fillText(",", labelX + commaWidth / 2, e.labelPos.y);
                labelX += commaWidth;
            }
        }
    }

    #pointAt(e: Edge, t: number): Pt {
        const u = 1 - t;
        if (e.loop) {
            const s = getState(this.#a!, e.from)!;
            const { c1, c2 } = loopGeometry(s, e.loopDirection ?? { x: 0, y: -1 });
            const [a, b, c, d] = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
            return {
                x: a * e.p0.x + b * c1.x + c * c2.x + d * e.p2.x,
                y: a * e.p0.y + b * c1.y + c * c2.y + d * e.p2.y,
            };
        }
        return {
            x: u * u * e.p0.x + 2 * u * t * e.c.x + t * t * e.p2.x,
            y: u * u * e.p0.y + 2 * u * t * e.c.y + t * t * e.p2.y,
        };
    }

    /** Overlays the part of the edge between parameters r and t in the highlight colour. */
    #drawProgress(e: Edge, r: number, t: number): void {
        const ctx = this.#ctx;
        if (r >= t) return;
        const n = Math.max(2, Math.ceil(40 * (t - r)));
        const p0 = this.#pointAt(e, r);
        ctx.strokeStyle = "#3b82f6";
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        for (let i = 1; i <= n; i++) {
            const p = this.#pointAt(e, r + ((t - r) * i) / n);
            ctx.lineTo(p.x, p.y);
        }
        ctx.stroke();
        ctx.lineWidth = 2;
        ctx.strokeStyle = "#1f2937";
    }

    /** Draws an arrowhead; `blue` = [from, to] fractions (base to tip) of the head shown in the highlight colour. */
    #arrow(from: Pt, to: Pt, shaft: boolean, blue?: [number, number], color = "#1f2937"): void {
        const ctx = this.#ctx;
        const ang = Math.atan2(to.y - from.y, to.x - from.x);
        if (shaft) {
            ctx.beginPath();
            ctx.moveTo(from.x, from.y);
            ctx.lineTo(to.x, to.y);
            ctx.stroke();
        }
        const len = 10 * Math.cos(0.4);
        const fill = (color: string, lo: number, hi: number) => {
            if (hi <= lo) return;
            ctx.save();
            ctx.translate(to.x, to.y);
            ctx.rotate(ang);
            ctx.beginPath();
            ctx.rect(-len + lo * len - 0.3, -12, (hi - lo) * len + 0.6, 24);
            ctx.clip();
            ctx.beginPath();
            ctx.moveTo(0, 0);
            ctx.lineTo(-10 * Math.cos(0.4), -10 * Math.sin(0.4));
            ctx.lineTo(-10 * Math.cos(0.4), 10 * Math.sin(0.4));
            ctx.closePath();
            ctx.fillStyle = color;
            ctx.fill();
            ctx.restore();
        };
        const [lo, hi] = blue && blue[1] > blue[0] ? blue : [0, 0];
        fill(color, 0, lo);
        fill("#3b82f6", lo, hi);
        fill(color, hi, 1);
    }
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));