// Turns the path and pressure of a pen or a brush into the plain outline an icon holds.

/* @__NO_SIDE_EFFECTS__ */ const round = (n: number) => Math.round(n * 100) / 100;

type InkPoint = [x: number, y: number, width: number];

const STEPS = 10;

/** Points along a smooth curve through `points`, with the width between them. */
/* @__NO_SIDE_EFFECTS__ */ function curve(points: InkPoint[]): InkPoint[] {
    const out: InkPoint[] = [];
    for (let i = 0; i < points.length - 1; i++) {
        const [p0, p1, p2, p3] = [points[Math.max(0, i - 1)], points[i], points[i + 1], points[Math.min(points.length - 1, i + 2)]];
        for (let s = 0; s < STEPS; s++) {
            const t = s / STEPS;
            const at = (k: 0 | 1 | 2) => 0.5 * (2 * p1[k] + (p2[k] - p0[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t * t + (3 * p1[k] - p0[k] - 3 * p2[k] + p3[k]) * t * t * t);
            out.push([at(0), at(1), Math.max(0.05, at(2))]);
        }
    }
    out.push(points[points.length - 1]);
    return out;
}

/** A closed smooth path through points, as quadratic curves between their middles. */
/* @__NO_SIDE_EFFECTS__ */ function smooth(points: [number, number][]): string {
    const mid = (a: [number, number], b: [number, number]) => `${round((a[0] + b[0]) / 2)} ${round((a[1] + b[1]) / 2)}`;
    const last = points[points.length - 1];
    let d = `M${mid(last, points[0])}`;
    points.forEach((p, i) => { d += `Q${round(p[0])} ${round(p[1])} ${mid(p, points[(i + 1) % points.length])}`; });
    return `${d}z`;
}

/**
 * One brush stroke through `points`, each with the brush's width there. Gives the filled outline and
 * the centre line a `draw` move reveals it along: spread it into a part.
 */
/* @__NO_SIDE_EFFECTS__ */ export function ink(points: InkPoint[]): { fill: string; spine: { d: string; width: number } } {
    const line = curve(points);
    const sides: [[number, number][], [number, number][]] = [[], []];
    line.forEach(([x, y, w], i) => {
        const a = line[Math.max(0, i - 1)], b = line[Math.min(line.length - 1, i + 1)];
        const long = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        const nx = (-(b[1] - a[1]) / long) * (w / 2), ny = ((b[0] - a[0]) / long) * (w / 2);
        sides[0].push([x + nx, y + ny]);
        sides[1].unshift([x - nx, y - ny]);
    });
    return {
        fill: smooth([...sides[0], ...sides[1]]),
        spine: { d: `M${line.map(([x, y]) => `${round(x)} ${round(y)}`).join("L")}`, width: round(Math.max(...points.map((p) => p[2])) * 1.6) },
    };
}

/** The outline of a closed shape through `points`, smooth, with the slightly uneven edge a wash of ink dries to. */
/* @__NO_SIDE_EFFECTS__ */ export function wash(points: [x: number, y: number][], rough = 0.12): string {
    const at = (i: number) => points[(i + points.length) % points.length];
    const out: [number, number][] = [];
    points.forEach((p1, i) => {
        const [p0, p2, p3] = [at(i - 1), at(i + 1), at(i + 2)];
        for (let s = 0; s < 6; s++) {
            const t = s / 6, n = out.length;
            const on = (k: 0 | 1) => 0.5 * (2 * p1[k] + (p2[k] - p0[k]) * t + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t * t + (3 * p1[k] - p0[k] - 3 * p2[k] + p3[k]) * t * t * t);
            out.push([on(0) + Math.sin(n * 0.8 + p1[1]) * rough, on(1) + Math.cos(n * 1.1 + p1[0]) * rough]);
        }
    });
    return smooth(out);
}

/**
 * An `ink` stroke with a real brush's marks: it is pressed down at a slant, its edges breathe a little, it lifts
 * to a point, and `dry` (0 to 1, how much of its length) runs out of ink into fine streaks toward that end.
 */
/* @__NO_SIDE_EFFECTS__ */ export function brush(points: InkPoint[], dry = 0, seed = points[0][0] + points[0][1]): ReturnType<typeof ink> {
    const line = curve(points), last = line.length - 1;
    let long = 0;
    const frame = line.map(([x, y, w], i) => {
        const a = line[Math.max(0, i - 1)], b = line[Math.min(last, i + 1)];
        const step = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        if (i) long += Math.hypot(x - a[0], y - a[1]);
        return { x, y, w, along: long, tx: (b[0] - a[0]) / step, ty: (b[1] - a[1]) / step };
    });
    // `u` across the stroke, -0.5 to 0.5 of its width, `k` along it.
    const spot = (i: number, u: number, k = 0): [number, number] => {
        const { x, y, w, tx, ty } = frame[i];
        return [x - ty * w * u + tx * w * k, y + tx * w * u + ty * w * k];
    };
    const left: [number, number][] = [], right: [number, number][] = [];
    frame.forEach(({ along }, i) => {
        left.push(spot(i, 0.5 + 0.03 * Math.sin(along * 0.9 + seed)));
        right.unshift(spot(i, -0.5 - 0.03 * Math.sin(along * 1.3 + seed * 2.3)));
    });
    // The tip of the brush comes down first, up and to the left, so every stroke starts at the same slant.
    const up = frame[0].ty - frame[0].tx > 0 ? 1 : -1;
    const press = [spot(0, -0.5 * up, 0.12), spot(0, -0.42 * up, -0.3), spot(0, 0.2 * up, -0.42), spot(0, 0.5 * up, -0.5), spot(0, 0.56 * up, -0.2)];
    let fill = smooth([...(up > 0 ? press : press.reverse()), ...left, spot(last, 0, 0.7), ...right]);
    // Streaks wind the other way round, so they stay open under a nonzero fill.
    const at = (share: number) => Math.min(last - 1, frame.filter(({ along }) => along < long * share).length);
    if (dry > 0) [[-0.3, 0.3, 0.85], [-0.08, 0, 0.7], [0.1, 0.42, 1], [0.29, 0.12, 0.9]].forEach(([u, from, to], n) => {
        const slip = 0.06 * Math.sin(seed * 3 + n * 2);
        const start = at(1 - dry * (1 - from - slip)), end = at(1 - dry * (1 - to - slip));
        if (end - start < 3) return;
        const top: [number, number][] = [], under: [number, number][] = [];
        for (let i = start; i <= end; i++) {
            const thick = 0.075 * Math.sin(Math.PI * ((i - start) / (end - start)) ** 0.7);
            top.push(spot(i, u - thick));
            under.unshift(spot(i, u + thick));
        }
        fill += smooth([...top, ...under]);
    });
    return { fill, spine: { d: `M${line.map(([x, y]) => `${round(x)} ${round(y)}`).join("L")}`, width: round(Math.max(...points.map((p) => p[2])) * 1.7) } };
}
