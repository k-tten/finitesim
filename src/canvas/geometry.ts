import { Automaton, EPSILON, ensurePda, formatPdaTransition, getState } from "../automaton/model";
import type { Caption, Edge, Point, SnapshotBounds } from "./types";

export const STATE_RADIUS = 26;
export const MIN_ZOOM = 0.2;
export const MAX_ZOOM = 3;
export const WORLD_LIMIT = 2500;

const norm = (dx: number, dy: number): Point => {
    const d = Math.hypot(dx, dy) || 1;
    return { x: dx / d, y: dy / d };
};

export function convexHull(points: Point[]): Point[] {
    const sorted = points
        .slice()
        .sort((a, b) => a.x - b.x || a.y - b.y)
        .filter((point, index, all) => index === 0 || point.x !== all[index - 1].x || point.y !== all[index - 1].y);
    if (sorted.length < 3) return sorted;

    const cross = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
    const lower: Point[] = [];
    for (const point of sorted) {
        while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], point) <= 0) lower.pop();
        lower.push(point);
    }

    const upper: Point[] = [];
    for (const point of sorted.slice().reverse()) {
        while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], point) <= 0)
            upper.pop();
        upper.push(point);
    }

    return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

export function loopGeometry(
    state: Point,
    direction: Point,
): { p0: Point; c: Point; p2: Point; c1: Point; c2: Point } {
    const tangent = { x: -direction.y, y: direction.x };
    const c = { x: state.x + direction.x * STATE_RADIUS * 3.2, y: state.y + direction.y * STATE_RADIUS * 3.2 };
    return {
        p0: {
            x: state.x + direction.x * STATE_RADIUS * 0.83 - tangent.x * STATE_RADIUS * 0.55,
            y: state.y + direction.y * STATE_RADIUS * 0.83 - tangent.y * STATE_RADIUS * 0.55,
        },
        c,
        p2: {
            x: state.x + direction.x * STATE_RADIUS * 0.83 + tangent.x * STATE_RADIUS * 0.55,
            y: state.y + direction.y * STATE_RADIUS * 0.83 + tangent.y * STATE_RADIUS * 0.55,
        },
        c1: { x: c.x - tangent.x * STATE_RADIUS * 1.6, y: c.y - tangent.y * STATE_RADIUS * 1.6 },
        c2: { x: c.x + tangent.x * STATE_RADIUS * 1.6, y: c.y + tangent.y * STATE_RADIUS * 1.6 },
    };
}

function loopPoints(state: Point, direction: Point, steps: number): Point[] {
    const { p0, p2, c1, c2 } = loopGeometry(state, direction);
    const points: Point[] = [];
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

export function computeEdges(
    automaton: Automaton,
    previousEdges: Edge[] = [],
    movingStateId?: string,
    loopsAlwaysUpright = false,
): Edge[] {
    const groups = new Map<string, { from: string; to: string; symbols: string[]; labels: string[] }>();
    const center = automaton.states.length
        ? {
              x: automaton.states.reduce((sum, state) => sum + state.x, 0) / automaton.states.length,
              y: automaton.states.reduce((sum, state) => sum + state.y, 0) / automaton.states.length,
          }
        : { x: 0, y: 0 };
    const addToGroup = (from: string, to: string) => {
        const key = `${from}\u0000${to}`;
        if (!groups.has(key)) groups.set(key, { from, to, symbols: [], labels: [] });
        return groups.get(key)!;
    };
    if (automaton.type === "pushdown") {
        for (const transition of ensurePda(automaton).transitions) {
            addToGroup(transition.from, transition.to).labels.push(formatPdaTransition(transition));
        }
    } else {
        for (const transition of automaton.transitions) {
            const group = addToGroup(transition.from, transition.to);
            const label = transition.symbol === "" ? EPSILON : transition.symbol;
            group.symbols.push(label);
            group.labels.push(label);
        }
    }
    const previousByKey = new Map(previousEdges.map((edge) => [`${edge.from}\u0000${edge.to}`, edge]));
    const edges: Edge[] = [];
    for (const group of groups.values()) {
        const source = getState(automaton, group.from);
        const target = getState(automaton, group.to);
        if (!source || !target) continue;
        const symbols = group.symbols.sort();
        const labels = group.labels.sort();
        const label = labels.join(automaton.type === "pushdown" ? ", " : ",");
        const previous = previousByKey.get(`${group.from}\u0000${group.to}`);
        if (movingStateId && previous && group.from !== movingStateId && group.to !== movingStateId) {
            edges.push(previous);
            continue;
        }
        if (source === target) {
            const direction =
                movingStateId && !loopsAlwaysUpright ? (previous?.loopDirection ?? { x: 0, y: -1 }) : { x: 0, y: -1 };
            const geometry = loopGeometry(source, direction);
            edges.push({
                from: group.from,
                to: group.to,
                symbols,
                labels,
                label,
                loop: true,
                loopDirection: direction,
                p0: geometry.p0,
                c: geometry.c,
                p2: geometry.p2,
                labelPos: {
                    x: source.x + direction.x * (STATE_RADIUS * 2.6 + 10),
                    y: source.y + direction.y * (STATE_RADIUS * 2.6 + 10),
                },
            });
            continue;
        }
        const direction = norm(target.x - source.x, target.y - source.y);
        const perpendicular = { x: -direction.y, y: direction.x };
        const curved = groups.has(`${group.to}\u0000${group.from}`);
        const offset = curved ? 50 : 0;
        const control = {
            x: (source.x + target.x) / 2 + perpendicular.x * offset,
            y: (source.y + target.y) / 2 + perpendicular.y * offset,
        };
        const sourceDirection = norm(control.x - source.x, control.y - source.y);
        const targetDirection = norm(control.x - target.x, control.y - target.y);
        const p0 = { x: source.x + sourceDirection.x * STATE_RADIUS, y: source.y + sourceDirection.y * STATE_RADIUS };
        const p2 = { x: target.x + targetDirection.x * STATE_RADIUS, y: target.y + targetDirection.y * STATE_RADIUS };
        const mid = {
            x: 0.25 * p0.x + 0.5 * control.x + 0.25 * p2.x,
            y: 0.25 * p0.y + 0.5 * control.y + 0.25 * p2.y,
        };
        const outward = (mid.x - center.x) * perpendicular.x + (mid.y - center.y) * perpendicular.y >= 0 ? 1 : -1;
        edges.push({
            from: group.from,
            to: group.to,
            symbols,
            labels,
            label,
            loop: false,
            p0,
            c: control,
            p2,
            labelPos: {
                x: mid.x + perpendicular.x * outward * 16,
                y: mid.y + perpendicular.y * outward * 16,
            },
        });
    }

    if (loopsAlwaysUpright) return edges;

    const otherEdges = edges.filter((edge) => !edge.loop);
    const edgeSampleSteps = movingStateId ? 6 : 16;
    const edgePaths = otherEdges.map((otherEdge) => ({
        start: getState(automaton, otherEdge.from)!,
        end: getState(automaton, otherEdge.to)!,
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
        const state = getState(automaton, edge.from)!;
        const dragRouting = movingStateId !== undefined;
        const loopSampleSteps = dragRouting ? 10 : 16;
        const coarseSteps = dragRouting ? 12 : 32;
        const refinementSteps = dragRouting ? 8 : 12;
        const clearanceAt = (angle: number): number => {
            const direction = { x: Math.cos(angle), y: Math.sin(angle) };
            const points = loopPoints(state, direction, loopSampleSteps);
            points.push({
                x: state.x + direction.x * (STATE_RADIUS * 2.6 + 10),
                y: state.y + direction.y * (STATE_RADIUS * 2.6 + 10),
            });
            let clearance = Infinity;
            for (const point of points) {
                if (Math.hypot(point.x - state.x, point.y - state.y) < STATE_RADIUS + 8) continue;
                for (const other of automaton.states) {
                    if (other !== state) {
                        clearance = Math.min(clearance, Math.hypot(point.x - other.x, point.y - other.y) - STATE_RADIUS - 8);
                    }
                }
                for (const path of edgePaths) {
                    for (const pathPoint of path.points) {
                        if (
                            Math.hypot(pathPoint.x - state.x, pathPoint.y - state.y) < STATE_RADIUS + 8 &&
                            (path.start === state || path.end === state)
                        ) {
                            continue;
                        }
                        clearance = Math.min(clearance, Math.hypot(point.x - pathPoint.x, point.y - pathPoint.y) - 10);
                    }
                }
                if (state.id === automaton.start) {
                    const startArrowSteps = dragRouting ? 4 : 8;
                    for (let i = 0; i <= startArrowSteps; i++) {
                        const t = i / startArrowSteps;
                        const pathPoint = { x: state.x - STATE_RADIUS - 36 + t * 36, y: state.y };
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
        const geometry = loopGeometry(state, bestDirection);
        edge.loopDirection = bestDirection;
        edge.p0 = geometry.p0;
        edge.c = geometry.c;
        edge.p2 = geometry.p2;
        edge.labelPos = {
            x: state.x + bestDirection.x * (STATE_RADIUS * 2.6 + 10),
            y: state.y + bestDirection.y * (STATE_RADIUS * 2.6 + 10),
        };
    }
    return edges;
}

export function snapshotBounds(
    automaton: Automaton,
    caption: Caption | null,
    size?: { w: number; h: number },
): SnapshotBounds {
    const pad = 40;
    const xs = automaton.states.map((state) => state.x);
    const ys = automaton.states.map((state) => state.y);
    const minX = (xs.length ? Math.min(...xs) : 0) - STATE_RADIUS - pad - 40;
    const maxX = (xs.length ? Math.max(...xs) : 0) + STATE_RADIUS + pad;
    const minY = (ys.length ? Math.min(...ys) : 0) - STATE_RADIUS * 3.4 - pad;
    const maxY = (ys.length ? Math.max(...ys) : 0) + STATE_RADIUS + pad + 40;
    const header = caption ? 64 : 0;
    const width = Math.max(size?.w ?? 0, Math.ceil(maxX - minX), 320);
    const height = Math.max(size?.h ?? 0, Math.ceil(maxY - minY) + header);
    return {
        minX,
        maxX,
        minY,
        maxY,
        width,
        height,
        header,
        offsetX: (width - (maxX - minX)) / 2 - minX,
        offsetY: header + (height - header - (maxY - minY)) / 2 - minY,
    };
}
