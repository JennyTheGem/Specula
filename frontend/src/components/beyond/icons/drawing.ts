// What an icon is made of, as plain data: no React, so a file export or another framework can draw it too.

/** One part's animation. Each list is a track of keyframes, spread evenly unless `at` places them. */
export type Move = {
    /** Offsets from rest in box units. With both, `x` and `y` need the same length. */
    x?: number[];
    y?: number[];
    /** Degrees, clockwise. */
    rotate?: number[];
    scale?: number[];
    scaleX?: number[];
    scaleY?: number[];
    /** 0 to 1. For a part with a `shade` it starts and ends there. */
    opacity?: number[];
    /** How much of a stroke is drawn, from its start: 0 none, 1 all. */
    draw?: number[];
    /** Where each keyframe sits, 0 to 1. For the tracks that have as many. */
    at?: number[];
    /** The point it turns and scales around, in box units. Default the centre of the box. */
    origin?: [x: number, y: number];
    /** Milliseconds. */
    duration?: number;
    /** Milliseconds before it starts. */
    delay?: number;
    /** CSS easing between two keyframes. Default the style's. */
    ease?: string;
};

/** Where a part that belongs to one version waits while the other one shows. */
export type Pose = { x?: number; y?: number; rotate?: number; scale?: number; origin?: [x: number, y: number] };

export type Part = {
    /** A stroked path. */
    line?: string;
    /** A filled path, evenodd, so a path inside another is a hole. */
    fill?: string;
    /** Parts that move as one. */
    parts?: Part[];
    /** Cut out of `parts`: real holes, the background shows through. */
    cut?: Part[];
    /** The icon's own colour, or its second one. */
    paint?: "main" | "accent";
    /** How strong the colour is, 0 to 1. For a filled or stroked path. Default 1. */
    shade?: number;
    /** Times the style's stroke width. */
    weight?: number;
    /** The centre line of a filled brush stroke and its widest width, so `draw` can reveal it. */
    spine?: { d: string; width: number };
    /** Only in this version. Left out, in both. */
    on?: "line" | "filled";
    /** The pose it takes while its version is off. It fades either way. */
    away?: Pose;
    move?: Move;
};

/** What the icons of one pack share. */
export type IconStyle = {
    pack: string;
    /** The side of the square every path is drawn in. */
    box: number;
    /** Stroke width in box units. */
    stroke: number;
    cap: "butt" | "round" | "square";
    join: "miter" | "round" | "bevel";
    /** Default easing between keyframes. */
    ease: string;
    /** Hard pixels, no smoothing. */
    crisp?: boolean;
    /** Dash and gap of the dashed look, in stroke widths. Without it the pack has none. */
    dash?: [dash: number, gap: number];
};

export type IconDrawing = {
    name: string;
    style: IconStyle;
    /** What people type to find it, beside its name. */
    words: string[];
    parts: Part[];
};

/** The stroke-dasharray of a line `width` wide in the dashed look. */
export const dashesOf = (style: IconStyle, width: number) => style.dash?.map((n) => Math.round(n * width * 1000) / 1000).join(" ");

const DURATION = 600;

export type Track = { frames: Record<string, string | number>[]; offsets: number[] };

const even = (n: number) => Array.from({ length: n }, (_, i) => (n === 1 ? 1 : i / (n - 1)));

/** The keyframes of a move, one track per CSS property. */
export function tracksOf(move: Move): Track[] {
    const { x, y, rotate, scale, scaleX, scaleY, opacity, draw, at } = move;
    const tracks: Track[] = [];
    const add = (count: number, frame: (i: number) => Record<string, string | number>) => {
        tracks.push({ frames: Array.from({ length: count }, (_, i) => frame(i)), offsets: at?.length === count ? at : even(count) });
    };
    // A shorter list holds its last value.
    const of = (list: number[] | undefined, i: number, rest: number) => (list?.length ? list[Math.min(i, list.length - 1)] : rest);
    if (x || y) add(Math.max(x?.length ?? 0, y?.length ?? 0), (i) => ({ translate: `${of(x, i, 0)}px ${of(y, i, 0)}px` }));
    if (rotate) add(rotate.length, (i) => ({ rotate: `${rotate[i]}deg` }));
    if (scale || scaleX || scaleY) {
        add(Math.max(scale?.length ?? 0, scaleX?.length ?? 0, scaleY?.length ?? 0), (i) => ({ scale: `${of(scaleX ?? scale, i, 1)} ${of(scaleY ?? scale, i, 1)}` }));
    }
    if (opacity) add(opacity.length, (i) => ({ opacity: opacity[i] }));
    // The path counts as 1 long. A dash that starts past the end leaves no dot from a round cap.
    if (draw) add(draw.length, (i) => ({ strokeDasharray: "1 2", strokeDashoffset: draw[i] <= 0 ? 1.01 : 1 - draw[i] }));
    return tracks;
}

export const durationOf = (move: Move) => move.duration ?? DURATION;

/** Every part with a move, under the key its element carries in `data-move`. */
export function movesOf(parts: Part[], key = ""): [key: string, move: Move][] {
    return parts.flatMap((part, i) => {
        const own = `${key}${i}`;
        return [
            ...(part.move ? [[own, part.move] as [string, Move]] : []),
            ...movesOf(part.parts ?? [], `${own}.`),
            ...movesOf(part.cut ?? [], `${own}-`),
        ];
    });
}
