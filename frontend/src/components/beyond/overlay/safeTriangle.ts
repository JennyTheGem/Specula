export type Point = { x: number; y: number };

// How far behind the exit point the triangle starts, so a jitter at the trigger's edge stays inside.
const SAFE_BACK = 4;

/** The triangle from where the pointer left a trigger to the near edge of the panel it opened: a side edge for a panel beside it, else the top or bottom. */
export function safeTriangle(exit: Point, panel: { left: number; right: number; top: number; bottom: number }): Point[] {
    if (exit.x <= panel.left || exit.x >= panel.right) {
        const after = panel.left >= exit.x;
        const edge = after ? panel.left : panel.right;
        return [
            { x: exit.x + (after ? -SAFE_BACK : SAFE_BACK), y: exit.y },
            { x: edge, y: panel.top },
            { x: edge, y: panel.bottom },
        ];
    }
    const below = panel.top >= exit.y;
    const edge = below ? panel.top : panel.bottom;
    return [
        { x: exit.x, y: exit.y + (below ? -SAFE_BACK : SAFE_BACK) },
        { x: panel.left, y: edge },
        { x: panel.right, y: edge },
    ];
}

/** Whether p lies inside (or on the edge of) the triangle. */
export function inTriangle(p: Point, [a, b, c]: Point[]) {
    const cross = (u: Point, v: Point) => (v.x - u.x) * (p.y - u.y) - (v.y - u.y) * (p.x - u.x);
    const d = [cross(a, b), cross(b, c), cross(c, a)];
    return !(d.some((n) => n < 0) && d.some((n) => n > 0));
}
