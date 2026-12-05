import { Automaton, getState, separate } from "../automaton/model";
import { CanvasRenderer } from "./CanvasRenderer";
import { computeEdges, MAX_ZOOM, MIN_ZOOM, STATE_RADIUS, WORLD_LIMIT } from "./geometry";
import { SvgRenderer } from "./SvgRenderer";
import type { CanvasAnimation, CanvasHost, CanvasRenderOptions, Caption, Edge, Hit, Point, StateColor } from "./types";

export type { CanvasHost, Caption, Hit, StateColor } from "./types";

export class FsmCanvas {
    #ctx: CanvasRenderingContext2D;
    #canvas: HTMLCanvasElement;
    #host: CanvasHost;
    #renderer = new CanvasRenderer();
    #svgRenderer = new SvgRenderer();
    #automaton: Automaton | null = null;
    #edges: Edge[] = [];
    #edgeLayoutKey = "";
    #drag:
        | { kind: "state"; id: string; dx: number; dy: number }
        | { kind: "pan"; sx: number; sy: number }
        | null = null;
    #mouse: Point = { x: 0, y: 0 };

    active = new Set<string>();
    activeColor: StateColor = "#3b82f6";
    loopsAlwaysUpright = false;
    highlightDeadStates = false;
    highlightMissingTransitions = false;
    showEpsilonClosures = false;
    highlightUntested = false;
    untestedStates = new Set<string>();
    untestedTransitions = new Set<string>();
    anim: CanvasAnimation | null = null;
    linkFrom: string | null = null;

    constructor(canvas: HTMLCanvasElement, host: CanvasHost) {
        this.#canvas = canvas;
        this.#host = host;
        this.#ctx = canvas.getContext("2d")!;
        new ResizeObserver(() => this.render()).observe(canvas.parentElement!);
        canvas.addEventListener("contextmenu", (event) => {
            event.preventDefault();
            if (!this.#automaton) return;
            const world = this.#toWorld(event);
            this.#host.onContext(event.clientX, event.clientY, this.#hitTest(world), world);
        });
        canvas.addEventListener("pointerdown", (event) => this.#onDown(event));
        canvas.addEventListener("pointermove", (event) => this.#onMove(event));
        canvas.addEventListener("pointerup", (event) => this.#onUp(event));
        canvas.addEventListener("wheel", (event) => this.#onWheel(event), { passive: false });
    }

    setAutomaton(automaton: Automaton | null): void {
        this.#automaton = automaton;
        this.#drag = null;
        this.#edgeLayoutKey = "";
        this.render();
    }

    #toWorld(event: { clientX: number; clientY: number }): Point {
        const rect = this.#canvas.getBoundingClientRect();
        const view = this.#automaton!.view;
        return {
            x: (event.clientX - rect.left - view.x) / view.zoom,
            y: (event.clientY - rect.top - view.y) / view.zoom,
        };
    }

    #hitTest(point: Point): Hit {
        if (!this.#automaton) return { kind: "none" };
        for (let i = this.#automaton.states.length - 1; i >= 0; i--) {
            const state = this.#automaton.states[i];
            if (Math.hypot(state.x - point.x, state.y - point.y) <= STATE_RADIUS) {
                return { kind: "state", id: state.id };
            }
        }
        for (const edge of this.#edges) {
            if (Math.hypot(edge.labelPos.x - point.x, edge.labelPos.y - point.y) <= 14) {
                return { kind: "edge", from: edge.from, to: edge.to };
            }
        }
        return { kind: "none" };
    }

    #onDown(event: PointerEvent): void {
        if (!this.#automaton || event.button !== 0) return;
        const world = this.#toWorld(event);
        const hit = this.#hitTest(world);
        this.#canvas.setPointerCapture(event.pointerId);
        if (hit.kind === "state") {
            if (this.linkFrom !== null) {
                this.#host.onLinkTarget(hit.id);
                return;
            }
            const state = getState(this.#automaton, hit.id)!;
            this.#drag = { kind: "state", id: hit.id, dx: state.x - world.x, dy: state.y - world.y };
        } else {
            this.#drag = {
                kind: "pan",
                sx: event.clientX - this.#automaton.view.x,
                sy: event.clientY - this.#automaton.view.y,
            };
        }
    }

    #onMove(event: PointerEvent): void {
        if (!this.#automaton) return;
        const world = this.#toWorld(event);
        this.#mouse = world;
        if (this.#drag?.kind === "state") {
            const state = getState(this.#automaton, this.#drag.id)!;
            state.x = Math.max(-WORLD_LIMIT, Math.min(WORLD_LIMIT, world.x + this.#drag.dx));
            state.y = Math.max(-WORLD_LIMIT, Math.min(WORLD_LIMIT, world.y + this.#drag.dy));
            separate(this.#automaton, state);
        } else if (this.#drag?.kind === "pan") {
            this.#automaton.view.x = event.clientX - this.#drag.sx;
            this.#automaton.view.y = event.clientY - this.#drag.sy;
            this.clampView();
        } else {
            const hit = this.#hitTest(world);
            this.#canvas.style.cursor = hit.kind === "state" ? (this.linkFrom ? "crosshair" : "grab") : "default";
        }
        this.render();
    }

    #onUp(event: PointerEvent): void {
        if (!this.#drag) return;
        this.#drag = null;
        this.#canvas.releasePointerCapture(event.pointerId);
        this.render();
        this.#host.onChange();
    }

    #onWheel(event: WheelEvent): void {
        event.preventDefault();
        if (!this.#automaton) return;
        const view = this.#automaton.view;
        const rect = this.#canvas.getBoundingClientRect();
        const mouseX = event.clientX - rect.left;
        const mouseY = event.clientY - rect.top;
        const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, view.zoom * Math.exp(-event.deltaY * 0.0015)));
        view.x = mouseX - ((mouseX - view.x) / view.zoom) * zoom;
        view.y = mouseY - ((mouseY - view.y) / view.zoom) * zoom;
        view.zoom = zoom;
        this.clampView();
        this.#host.onChange();
        this.render();
    }

    /** Keeps the world point at the screen centre within WORLD_LIMIT. */
    clampView(): void {
        if (!this.#automaton) return;
        const view = this.#automaton.view;
        const width = this.#canvas.clientWidth;
        const height = this.#canvas.clientHeight;
        const centerX = Math.max(-WORLD_LIMIT, Math.min(WORLD_LIMIT, (width / 2 - view.x) / view.zoom));
        const centerY = Math.max(-WORLD_LIMIT, Math.min(WORLD_LIMIT, (height / 2 - view.y) / view.zoom));
        view.x = width / 2 - centerX * view.zoom;
        view.y = height / 2 - centerY * view.zoom;
    }

    fit(): void {
        if (!this.#automaton) return;
        this.fitView();
        this.#host.onChange();
        this.render();
    }

    /** Updates the view to fit the automaton without notifying or rendering. */
    fitView(): void {
        if (!this.#automaton) return;
        const width = this.#canvas.clientWidth;
        const height = this.#canvas.clientHeight;
        if (this.#automaton.states.length === 0) {
            this.#automaton.view = { x: width / 2, y: height / 2, zoom: 1 };
        } else {
            const xs = this.#automaton.states.map((state) => state.x);
            const ys = this.#automaton.states.map((state) => state.y);
            const pad = 90;
            const minX = Math.min(...xs) - pad;
            const maxX = Math.max(...xs) + pad;
            const minY = Math.min(...ys) - pad;
            const maxY = Math.max(...ys) + pad;
            const zoom = Math.max(MIN_ZOOM, Math.min(1.5, width / (maxX - minX), height / (maxY - minY)));
            this.#automaton.view = {
                zoom,
                x: width / 2 - ((minX + maxX) / 2) * zoom,
                y: height / 2 - ((minY + maxY) / 2) * zoom,
            };
        }
        this.clampView();
    }

    edgeLabelScreenPosition(
        from: string,
        to: string,
        symbol: string,
    ): { x: number; y: number; fontSize: number } | null {
        if (!this.#automaton) return null;
        const edge = this.#edges.find((item) => item.from === from && item.to === to);
        if (!edge) return null;

        const rect = this.#canvas.getBoundingClientRect();
        const view = this.#automaton.view;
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
        const canvas = this.#canvas;
        const ratio = window.devicePixelRatio || 1;
        const width = canvas.clientWidth;
        const height = canvas.clientHeight;
        if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
            canvas.width = Math.round(width * ratio);
            canvas.height = Math.round(height * ratio);
        }
        const ctx = this.#ctx;
        ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
        ctx.clearRect(0, 0, width, height);
        if (!this.#automaton) return;
        this.#updateEdges();
        const view = this.#automaton.view;
        ctx.setTransform(ratio * view.zoom, 0, 0, ratio * view.zoom, ratio * view.x, ratio * view.y);
        this.#renderer.render(ctx, this.#automaton, this.#edges, this.#renderOptions(true));
    }

    #updateEdges(): void {
        const automaton = this.#automaton;
        if (!automaton) return;
        const movingStateId = this.#drag?.kind === "state" ? this.#drag.id : undefined;
        const key = JSON.stringify([
            automaton.id,
            automaton.start,
            automaton.states.map((state) => [state.id, state.x, state.y]),
            automaton.transitions.map((transition) => [transition.from, transition.to, transition.symbol]),
            automaton.pda?.transitions.map((transition) => [
                transition.from,
                transition.to,
                transition.inputSymbol,
                transition.popSymbol,
                transition.pushString,
            ]),
            movingStateId,
            this.loopsAlwaysUpright,
        ]);
        if (key === this.#edgeLayoutKey) return;
        this.#edges = computeEdges(automaton, this.#edges, movingStateId, this.loopsAlwaysUpright);
        this.#edgeLayoutKey = key;
    }

    #renderOptions(withLink: boolean): CanvasRenderOptions {
        return {
            active: this.active,
            color: this.activeColor,
            highlightDeadStates: this.highlightDeadStates,
            highlightMissingTransitions: this.highlightMissingTransitions,
            showEpsilonClosures: this.showEpsilonClosures,
            highlightUntested: this.highlightUntested,
            untestedStates: this.untestedStates,
            untestedTransitions: this.untestedTransitions,
            animation: this.anim,
            linkFrom: withLink ? this.linkFrom : null,
            mouse: this.#mouse,
        };
    }

    snapshot(
        active: Set<string>,
        color: StateColor,
        caption: Caption | null,
        size?: { w: number; h: number },
        highlightedEdges?: Set<string>,
    ): HTMLCanvasElement {
        const automaton = this.#automaton!;
        this.#updateEdges();
        return this.#renderer.snapshot(
            automaton,
            this.#edges,
            this.#renderOptions(false),
            active,
            color,
            caption,
            size,
            highlightedEdges,
        );
    }

    snapshotAutomaton(
        automaton: Automaton,
        active: Set<string>,
        color: StateColor,
        caption: Caption | null,
        size?: { w: number; h: number },
        highlightedEdges?: Set<string>,
    ): HTMLCanvasElement {
        const edges = computeEdges(automaton, this.#edges, undefined, this.loopsAlwaysUpright);
        return this.#renderer.snapshot(
            automaton,
            edges,
            this.#renderOptions(false),
            active,
            color,
            caption,
            size,
            highlightedEdges,
        );
    }

    snapshotSvg(active: Set<string>, color: StateColor, caption: Caption | null): SVGSVGElement {
        const automaton = this.#automaton!;
        this.#updateEdges();
        return this.#svgRenderer.render(automaton, this.#edges, this.#renderOptions(false), active, color, caption);
    }
}
