import type { IconDrawing, IconStyle, Move, Part } from "../drawing";

// Outer edges, stroke included: circle 20, square 18 by 18, wide 20 by 16, tall 16 by 20, all in 2 to 22.
// Soft: round line ends and joins, containers with a corner radius of 3 to 4 on the centre line, no sharp corner anywhere.
// Straight strokes of 2 lie on whole units, so they are crisp at 24 px. Gaps 2 or more, 1.5 between two solid parts.
export const PLAIN: IconStyle = { pack: "plain", box: 24, stroke: 2, cap: "round", join: "round", ease: "cubic-bezier(0.4, 0, 0.2, 1)", dash: [1.3, 1.65] };

/* @__NO_SIDE_EFFECTS__ */ export const icon = (name: string, words: string[], parts: Part[]): IconDrawing => ({ name, style: PLAIN, words, parts });

// The outline every shield of the pack has.
export const SHIELD = "M10.9 2.9Q12 2.5 13.1 2.9L18.9 5.1A1.8 1.8 0 0 1 20 6.8V11C20 16 16.8 19.6 12.8 21.3Q12 21.7 11.2 21.3C7.2 19.6 4 16 4 11V6.8A1.8 1.8 0 0 1 5.1 5.1z";

type Corner = [x: number, y: number, radius?: number];

/** A path through `corners`, each one rounded by its radius with an arc. Closed unless `open`. */
/* @__NO_SIDE_EFFECTS__ */ export function soft(corners: Corner[], open = false): string {
    const show = (n: number) => Math.round(n * 100) / 100;
    const last = corners.length - 1;
    const steps = corners.map(([x, y, r = 0], i) => {
        if (!r || (open && (i === 0 || i === last))) return `L${show(x)} ${show(y)}`;
        const [a, b] = [corners[(i + last) % (last + 1)], corners[(i + 1) % (last + 1)]].map(([px, py]) => {
            const far = Math.hypot(px - x, py - y);
            return [(px - x) / far, (py - y) / far];
        });
        const cut = r / Math.tan(Math.acos(a[0] * b[0] + a[1] * b[1]) / 2);
        const turn = a[0] * b[1] - a[1] * b[0] < 0 ? 1 : 0;
        return `L${show(x + a[0] * cut)} ${show(y + a[1] * cut)}A${r} ${r} 0 0 ${turn} ${show(x + b[0] * cut)} ${show(y + b[1] * cut)}`;
    });
    return `M${steps.join("").slice(1)}${open ? "" : "z"}`;
}

/** A rectangle from one corner to the other. */
/* @__NO_SIDE_EFFECTS__ */ export const softBox = (x1: number, y1: number, x2: number, y2: number, r: number) => soft([[x1, y1, r], [x2, y1, r], [x2, y2, r], [x1, y2, r]]);

/* @__NO_SIDE_EFFECTS__ */ export const circle = (x: number, y: number, r: number) => `M${x - r} ${y}A${r} ${r} 0 0 1 ${x + r} ${y}A${r} ${r} 0 0 1 ${x - r} ${y}z`;

/** An open stroke. It has no inside to fill, so filled draws it half as wide again. */
/* @__NO_SIDE_EFFECTS__ */ export const bold = (line: string, move?: Move): Part[] => [{ line, move }, { line, weight: 1.5, on: "filled", move }];
