export interface Point {
    x: number;
    y: number;
}

export interface Edge {
    from: string;
    to: string;
    symbols: string[];
    labels: string[];
    label: string;
    p0: Point;
    c: Point;
    p2: Point;
    labelPos: Point;
    loop: boolean;
    loopDirection?: Point;
}

export interface Caption {
    chars: string[];
    pos: number;
    info: string;
}

export type Hit = { kind: "state"; id: string } | { kind: "edge"; from: string; to: string } | { kind: "none" };

export interface CanvasHost {
    onChange(): void;
    onContext(clientX: number, clientY: number, hit: Hit, world: Point): void;
    onLinkTarget(id: string): void;
}

export type StateColor = string | ((id: string) => string);

export interface CanvasAnimation {
    edges: Set<string>;
    t: number;
    r: number;
    drain: Set<string>;
    d: number;
    fill: Set<string>;
    f: number;
    fade?: Set<string>;
    fadeAmount?: number;
    reveal?: boolean;
}

export interface CanvasRenderOptions {
    active: Set<string>;
    color: StateColor;
    highlightDeadStates: boolean;
    highlightMissingTransitions: boolean;
    showEpsilonClosures: boolean;
    highlightUntested: boolean;
    untestedStates: Set<string>;
    untestedTransitions: Set<string>;
    animation: CanvasAnimation | null;
    linkFrom: string | null;
    mouse: Point;
}

export interface SnapshotBounds {
    minX: number;
    maxX: number;
    minY: number;
    maxY: number;
    width: number;
    height: number;
    header: number;
    offsetX: number;
    offsetY: number;
}

