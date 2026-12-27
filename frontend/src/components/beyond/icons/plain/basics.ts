import type { IconDrawing } from "../drawing";
import { bold, PLAIN, soft } from "./style";

// Containers 16 to 18 on the centre line, corners 3. Bends in a stroke 1, tips of solid shapes 1.5.
// Open strokes have no inside: filled draws them 3 wide.
const HOUSE = soft([[12, 2.4, 2.5], [20, 9.8, 2.5], [20, 20, 3], [15, 20, 1], [15, 13, 2], [9, 13, 2], [9, 20, 1], [4, 20, 3], [4, 9.8, 2.5]]);

// The whole house makes one small hop and settles.
export const home: IconDrawing = {
    name: "home",
    style: PLAIN,
    words: ["house", "start", "main", "building"],
    parts: [
        {
            move: { y: [0, -1.5, 0, -0.3, 0], at: [0, 0.38, 0.68, 0.84, 1], duration: 650 },
            parts: [{ line: HOUSE }, { fill: HOUSE, on: "filled", away: { scale: 0.6, origin: [12, 13] } }],
        },
    ],
};

const LENS = "M3 11A8 8 0 0 1 19 11A8 8 0 0 1 3 11z";

export const search: IconDrawing = {
    name: "search",
    style: PLAIN,
    words: ["find", "magnifier", "lookup", "zoom"],
    parts: [
        {
            move: { rotate: [0, -10, 5, 0], origin: [21, 21], duration: 650 },
            parts: [
                { line: LENS },
                ...bold("M16.66 16.66L21 21"),
                { on: "filled", away: { scale: 0.5, origin: [11, 11] }, cut: [{ line: "M7 11A4 4 0 0 1 11 7" }], parts: [{ fill: LENS }] },
            ],
        },
    ],
};

// Six teeth: two outer and two inner corners each.
const GEAR = soft(/* @__PURE__ */ [0, 60, 120, 180, 240, 300].flatMap((turn) => [[-21, 6.7, 1.2], [-12.5, 9.3, 1.2], [12.5, 9.3, 1.2], [21, 6.7, 1.2]].map(([angle, far, r]): [number, number, number] => {
    const a = ((turn + angle - 90) * Math.PI) / 180;
    return [12 + far * Math.cos(a), 12 + far * Math.sin(a), r];
})));

const HUB = "M9 12A3 3 0 0 1 15 12A3 3 0 0 1 9 12z";

export const settings: IconDrawing = {
    name: "settings",
    style: PLAIN,
    words: ["gear", "cog", "options", "preferences", "configure"],
    parts: [
        {
            // One tooth on: it looks the same there as at rest.
            move: { rotate: [0, 60], duration: 600 },
            parts: [{ line: GEAR }, { on: "filled", away: { scale: 0.5 }, cut: [{ fill: HUB }], parts: [{ fill: GEAR }] }],
        },
        { line: HUB, on: "line" },
    ],
};

export const menu: IconDrawing = {
    name: "menu",
    style: PLAIN,
    words: ["navigation", "hamburger", "list", "lines", "sidebar"],
    // The outer lines open a little away from the middle one.
    parts: /* @__PURE__ */ [-1.5, 0, 1.5].flatMap((by, i) => bold(`M4 ${6 + i * 6}H20`, by ? { y: [0, by, 0], duration: 500 } : undefined)),
};

/* @__NO_SIDE_EFFECTS__ */ const dot = (x: number, r: number) => `M${x - r} 12A${r} ${r} 0 0 1 ${x + r} 12A${r} ${r} 0 0 1 ${x - r} 12z`;

export const more: IconDrawing = {
    name: "more",
    style: PLAIN,
    words: ["dots", "ellipsis", "options", "overflow", "actions", "horizontal"],
    // The outer dots spread a little.
    parts: /* @__PURE__ */ [5, 12, 19].map((x, i) => ({
        move: i === 1 ? undefined : { x: [0, (i - 1) * 1.5, 0], duration: 500 },
        parts: [{ fill: dot(x, 2) }, { fill: dot(x, 2.75), on: "filled", away: { scale: 0.7, origin: [x, 12] } }],
    })),
};

// A quarter turn lands on the same sign.
const QUARTER = { rotate: [0, 90], duration: 500 };

export const plus: IconDrawing = {
    name: "plus",
    style: PLAIN,
    words: ["add", "new", "create", "insert"],
    parts: [...bold("M4 12H20", QUARTER), ...bold("M12 4V20", QUARTER)],
};

// It draws in to its middle and back: the offset makes up for a stroke that shrinks from one end.
export const minus: IconDrawing = {
    name: "minus",
    style: PLAIN,
    words: ["remove", "subtract", "less", "reduce", "horizontal rule"],
    parts: bold("M4 12H20", { x: [0, 2.4, 0], draw: [1, 0.7, 1], duration: 500 }),
};

export const close: IconDrawing = {
    name: "close",
    style: PLAIN,
    words: ["cross", "x", "cancel", "dismiss", "exit"],
    parts: [...bold("M6 6L18 18", QUARTER), ...bold("M18 6L6 18", QUARTER)],
};

export const check: IconDrawing = {
    name: "check",
    style: PLAIN,
    words: ["done", "tick", "confirm", "ok", "success"],
    parts: bold(soft([[4, 12], [9, 17, 1], [20, 6]], true), { draw: [0, 1], duration: 450 }),
};

const EYE = "M3.12 11.42A9.63 9.63 0 0 1 20.88 11.42A1.5 1.5 0 0 1 20.88 12.58A9.63 9.63 0 0 1 3.12 12.58A1.5 1.5 0 0 1 3.12 11.42z";

const PUPIL = "M9 12A3 3 0 0 1 15 12A3 3 0 0 1 9 12z";

const IRIS = "M8.5 12A3.5 3.5 0 0 1 15.5 12A3.5 3.5 0 0 1 8.5 12z";

export const eye: IconDrawing = {
    name: "eye",
    style: PLAIN,
    words: ["show", "view", "visible", "watch", "preview", "visibility"],
    parts: (() => {
        const look = { x: [0, -2, 2, 0], at: [0, 0.3, 0.7, 1], duration: 700 };
        return [
            { line: EYE },
            { line: PUPIL, on: "line" as const, move: look },
            { on: "filled" as const, away: { scale: 0.5 }, cut: [{ line: IRIS, move: look }], parts: [{ fill: EYE }] },
        ];
    })(),
};

// The strike covers the straight edge of the lower half. The upper half stands 1.75 off it, with round ends.
const LOWER = { fill: "M0 0L24 24V-12H0z" };

const LID = "M10.87 5.57A9.63 9.63 0 0 1 20.88 11.42A1.5 1.5 0 0 1 20.88 12.58A9.63 9.63 0 0 1 19.81 14.5";

export const eyeOff: IconDrawing = {
    name: "eye-off",
    style: PLAIN,
    words: ["hide", "hidden", "invisible", "private", "blind", "visibility off"],
    parts: [
        { cut: [LOWER], parts: [{ line: EYE }, { fill: "M8 12A4 4 0 0 1 16 12A4 4 0 0 1 8 12z", on: "line" }] },
        { line: LID },
        { on: "filled", away: { scale: 0.5 }, cut: [LOWER, { line: IRIS }], parts: [{ fill: EYE }] },
        { on: "filled", parts: [{ fill: `${LID}z` }, { line: `${LID}z` }] },
        { line: "M4 4L20 20", move: { x: [0, 1.5, 0], y: [0, 1.5, 0], duration: 500 } },
    ],
};

const FUNNEL = soft([[1.5, 4, 2], [22.5, 4, 2], [14, 13, 1.5], [14, 20.5, 2], [10, 20.5, 2], [10, 13, 1.5]]);

export const filter: IconDrawing = {
    name: "filter",
    style: PLAIN,
    words: ["funnel", "narrow", "refine", "sort", "sift", "alt"],
    parts: [
        {
            move: { y: [0, 1.5, 0], duration: 500 },
            parts: [{ line: FUNNEL }, { on: "filled", away: { scale: 0.5, origin: [12, 6] }, cut: [{ line: "M8 7H16" }], parts: [{ fill: FUNNEL }] }],
        },
    ],
};

const basics: IconDrawing[] = [home, search, settings, menu, more, plus, minus, close, check, eye, eyeOff, filter];
export default basics;
