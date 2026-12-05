import { Automaton, separate } from "./model";

/** Nudge collinear positions off-axis so force layout can produce a 2D result. */
export function breakCollinearSymmetry(a: Automaton): void {
    const n = a.states.length;
    if (n < 3) return;

    const cx = a.states.reduce((sum, state) => sum + state.x, 0) / n;
    const cy = a.states.reduce((sum, state) => sum + state.y, 0) / n;
    let sxx = 0;
    let syy = 0;
    let sxy = 0;
    for (const state of a.states) {
        const dx = state.x - cx;
        const dy = state.y - cy;
        sxx += dx * dx;
        syy += dy * dy;
        sxy += dx * dy;
    }

    const spread = sxx + syy;
    if (spread < 1 || sxx * syy - sxy * sxy > spread * spread * 1e-4) return;

    const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    const perpendicular = { x: -Math.sin(theta), y: Math.cos(theta) };
    const amplitude = Math.min(36, Math.max(18, Math.sqrt(spread) / n * 0.75));
    a.states.forEach((state, index) => {
        const offset = Math.sin((index + 1) * 2.399963229728653) * amplitude;
        state.x += perpendicular.x * offset;
        state.y += perpendicular.y * offset;
    });
}

/** One force-directed (Fruchterman–Reingold) iteration; `temp` caps per-node movement. */
export function layoutStep(a: Automaton, temp: number): void {
    const k = 150;
    const n = a.states.length;
    if (n < 2) return;
    const disp = a.states.map(() => ({ x: 0, y: 0 }));
    const index = new Map(a.states.map((s, i) => [s.id, i]));

    for (let i = 0; i < n; i++) {
        for (let j = i + 1; j < n; j++) {
            let dx = a.states[i].x - a.states[j].x;
            let dy = a.states[i].y - a.states[j].y;
            let d = Math.hypot(dx, dy);
            if (d < 0.01) {
                dx = Math.random() - 0.5;
                dy = Math.random() - 0.5;
                d = Math.hypot(dx, dy);
            }
            const f = (k * k) / d;
            disp[i].x += (dx / d) * f;
            disp[i].y += (dy / d) * f;
            disp[j].x -= (dx / d) * f;
            disp[j].y -= (dy / d) * f;
        }
    }

    for (const t of a.transitions) {
        const i = index.get(t.from)!;
        const j = index.get(t.to)!;
        if (i === j) continue;
        const dx = a.states[i].x - a.states[j].x;
        const dy = a.states[i].y - a.states[j].y;
        const d = Math.max(Math.hypot(dx, dy), 0.01);
        const f = (d * d) / k;
        disp[i].x -= (dx / d) * f;
        disp[i].y -= (dy / d) * f;
        disp[j].x += (dx / d) * f;
        disp[j].y += (dy / d) * f;
    }

    let cx = 0,
        cy = 0;
    for (const s of a.states) {
        cx += s.x / n;
        cy += s.y / n;
    }
    a.states.forEach((s, i) => {
        disp[i].x -= (s.x - cx) * 0.3;
        disp[i].y -= (s.y - cy) * 0.3;
        const d = Math.max(Math.hypot(disp[i].x, disp[i].y), 0.01);
        const m = Math.min(d, temp);
        s.x += (disp[i].x / d) * m;
        s.y += (disp[i].y / d) * m;
        separate(a, s);
    });
}

/** Rotates the diagram so its principal axis is horizontal, with the start state on the left. */
export function levelLayout(a: Automaton): void {
    const n = a.states.length;
    if (n < 2) return;
    const cx = a.states.reduce((m, s) => m + s.x, 0) / n;
    const cy = a.states.reduce((m, s) => m + s.y, 0) / n;
    let sxx = 0,
        syy = 0,
        sxy = 0;
    for (const s of a.states) {
        sxx += (s.x - cx) ** 2;
        syy += (s.y - cy) ** 2;
        sxy += (s.x - cx) * (s.y - cy);
    }
    const theta = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    const cos = Math.cos(-theta);
    const sin = Math.sin(-theta);
    for (const s of a.states) {
        const dx = s.x - cx;
        const dy = s.y - cy;
        s.x = dx * cos - dy * sin;
        s.y = dx * sin + dy * cos;
    }
    const start = a.states.find((s) => s.id === a.start);
    if (start && start.x > 0) for (const s of a.states) s.x = -s.x;
}
