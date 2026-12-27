import type { IconDrawing, Move, Part } from "../drawing";
import { bold, circle, PLAIN, soft, softBox } from "./style";

/* @__NO_SIDE_EFFECTS__ */ const pour = (d: string, x = 12, y = 12): Part => ({ fill: d, on: "filled", away: { scale: 0.5, origin: [x, y] } });

// Filled with real holes.
/* @__NO_SIDE_EFFECTS__ */ const carved = (d: string, cut: Part[], x = 12, y = 12): Part => ({ on: "filled", away: { scale: 0.5, origin: [x, y] }, cut, parts: [{ fill: d }] });

// The roof stops short of the plus: both ends of the outline sit on the circle that is cleared for it.
const HOUSE = "M19 11.7V17A3 3 0 0 1 16 20H14V15A2 2 0 0 0 12 13H10A2 2 0 0 0 8 15V20H6A3 3 0 0 1 3 17V10.5Q3 9.5 3.8 8.8L9.4 3.9Q11 2.6 12.4 4.1";

const HOUSE_SOLID = `${HOUSE}A6.7 6.7 0 0 0 19 11.7z`;

const ADD_TURN = { rotate: [0, 90], origin: [19, 5] as [number, number], duration: 500 };

export const homeAdd: IconDrawing = {
    name: "home-add",
    style: PLAIN,
    words: ["add", "home", "house", "new", "property"],
    parts: [
        { line: HOUSE, on: "line" },
        { on: "filled", away: { scale: 0.5, origin: [11, 13] }, parts: [{ fill: HOUSE_SOLID }, { line: HOUSE_SOLID }] },
        ...bold("M16.5 5H21.5", ADD_TURN),
        ...bold("M19 2.5V7.5", ADD_TURN),
    ],
};

/* @__NO_SIDE_EFFECTS__ */ const spark = (x: number, y: number, r: number) => {
    const k = r * 0.16;
    return `M${x} ${y - r}Q${x + k} ${y - k} ${x + r} ${y}Q${x + k} ${y + k} ${x} ${y + r}Q${x - k} ${y + k} ${x - r} ${y}Q${x - k} ${y - k} ${x} ${y - r}z`;
};

/* @__NO_SIDE_EFFECTS__ */ const glint = (x: number, y: number, r: number, delay: number): Part => ({
    move: { scale: [1, 0.45, 1.1, 1], origin: [x, y], duration: 550, delay },
    parts: [{ fill: spark(x, y, r) }, { line: spark(x, y, r), weight: 0.5 }],
});

export const sparkles: IconDrawing = {
    name: "sparkles",
    style: PLAIN,
    words: ["auto", "awesome", "magic", "stars", "shine", "generate"],
    parts: [{ line: spark(9.5, 13.5, 8) }, pour(spark(9.5, 13.5, 8), 9.5, 13.5), glint(18.5, 5.5, 3.75, 0), glint(19, 18.5, 2.5, 140)],
};

// The charts stand on one base line, their columns 6 apart.
const BASE = bold("M3 21H21");

/* @__NO_SIDE_EFFECTS__ */ const column = (x: number, top: number, i: number): Part => {
    const move = { draw: [1, 0.3, 1], at: [0, 0.4, 1], duration: 500, delay: i * 80 };
    const line = `M${x} 17V${top}`;
    return { parts: [{ line, move }, { line, weight: 2, on: "filled", move }] };
};

export const barChart: IconDrawing = {
    name: "bar-chart",
    style: PLAIN,
    words: ["bar", "chart", "bars", "equalizer", "statistics", "analytics"],
    parts: [...BASE, column(6, 12, 0), column(12, 4, 1), column(18, 8.5, 2)],
};

// The columns of the bar chart, `half` wide each way, split once: round at the ends, flat at the split.
/* @__NO_SIDE_EFFECTS__ */ const shares = (x: number, top: number, split: number, i: number): Part[] =>
    [1, 2].map((half): Part => {
        const upper = `M${x - half} ${top - half + 1}a${half} ${half} 0 0 1 ${half} ${-half}a${half} ${half} 0 0 1 ${half} ${half}V${split}H${x - half}z`;
        const lower = `M${x - half} ${split + 1.5}H${x + half}V${18 - half}a${half} ${half} 0 0 1 ${-half} ${half}a${half} ${half} 0 0 1 ${-half} ${-half}z`;
        const move = { y: [0, -1, 0], at: [0, 0.45, 1], duration: 500, delay: i * 100 };
        return { on: half === 1 ? "line" : "filled", parts: [{ fill: lower }, { move, parts: [{ fill: upper }] }] };
    });

export const barChartStacked: IconDrawing = {
    name: "bar-chart-stacked",
    style: PLAIN,
    words: ["stacked", "bar", "chart", "segments", "breakdown", "statistics"],
    parts: [...BASE, ...shares(6, 10, 12.5, 0), ...shares(12, 4, 9, 1), ...shares(18, 7.5, 11.5, 2)],
};

/* @__NO_SIDE_EFFECTS__ */ const bubble = (x: number, y: number, r: number, delay: number): Part => ({
    move: { scale: [1, 1.12, 0.97, 1], origin: [x, y], duration: 500, delay },
    parts: [{ line: circle(x, y, r) }, pour(circle(x, y, r), x, y)],
});

export const bubbleChart: IconDrawing = {
    name: "bubble-chart",
    style: PLAIN,
    words: ["bubble", "chart", "circles", "scatter", "data"],
    parts: [...BASE, bubble(15.5, 8, 4.5, 0), bubble(6, 13.5, 3, 100), { fill: circle(15, 16.75, 1.75), move: { scale: [1, 1.3, 1], origin: [15, 16.75], duration: 450, delay: 200 } }],
};

const SERIES = soft([[3.5, 13], [8.5, 8, 1.5], [13.5, 12.5, 1.5], [20.5, 4.5]], true);

const AREA = soft([[3.5, 13, 0.5], [8.5, 8, 1.5], [13.5, 12.5, 1.5], [20.5, 4.5, 0.5], [20.5, 17, 1.5], [3.5, 17, 1.5]]);

export const lineChart: IconDrawing = {
    name: "line-chart",
    style: PLAIN,
    words: ["show", "line", "chart", "graph", "analytics"],
    parts: [
        ...BASE,
        { move: { y: [0, -1.5, 0.3, 0], at: [0, 0.4, 0.75, 1], duration: 600 }, parts: [{ line: SERIES, on: "line" }, pour(AREA, 12, 17), { line: AREA, on: "filled" }] },
    ],
};

const STEPS = [[4.5, 16.5], [9.5, 7.5], [14.5, 15], [19.5, 7]];

export const timeline: IconDrawing = {
    name: "timeline",
    style: PLAIN,
    words: ["timeline", "schedule", "roadmap", "gantt", "plan"],
    parts: [
        ...bold(`M${STEPS.map((p) => p.join(" ")).join("L")}`),
        ...STEPS.map(([x, y], i): Part => ({
            move: { scale: [1, 1.2, 1], origin: [x, y], duration: 400, delay: i * 110 },
            parts: [{ fill: circle(x, y, 2.6) }, { fill: circle(x, y, 3), on: "filled", away: { scale: 0.7, origin: [x, y] } }],
        })),
    ],
};

export const trendingUp: IconDrawing = {
    name: "trending-up",
    style: PLAIN,
    words: ["trending", "up", "growth", "rise", "increase"],
    parts: [
        ...BASE,
        {
            move: { x: [0, 1.25, 0], y: [0, -1.25, 0], at: [0, 0.45, 1], duration: 550 },
            parts: bold(`${soft([[3.5, 15.5], [9, 10, 1.25], [13, 13.5, 1.25], [20, 6]], true)}${soft([[14.5, 5.5], [20.5, 5.5, 1], [20.5, 11.5]], true)}`),
        },
    ],
};

const DIAL = "M4.21 18.5A9 9 0 1 1 19.79 18.5";

const NEEDLE: Part[] = [
    { move: { rotate: [0, -60, 12, -4, 0], at: [0, 0.3, 0.65, 0.84, 1], origin: [12, 14], duration: 750 }, parts: [{ line: "M12 14L16 10" }] },
    { fill: circle(12, 14, 2) },
];

export const gauge: IconDrawing = {
    name: "gauge",
    style: PLAIN,
    words: ["speed", "gauge", "meter", "dashboard", "performance"],
    parts: [{ line: DIAL }, { on: "line", parts: NEEDLE }, carved(`${DIAL}z`, NEEDLE, 12, 18), { line: `${DIAL}z`, on: "filled" }],
};

const MOON = "M11.5 3A9 9 0 1 0 21 12.5A7 7 0 0 1 11.5 3z";

export const moon: IconDrawing = {
    name: "moon",
    style: PLAIN,
    words: ["bedtime", "dark", "mode", "nightlight", "night", "sleep"],
    parts: [{ move: { rotate: [0, -16, 7, 0], at: [0, 0.4, 0.75, 1], duration: 700 }, parts: [{ line: MOON }, pour(MOON, 10, 14)] }],
};

// A strike like eye-off's, set low so it clears the hollow of the moon. The gap is under it.
const BENEATH = { fill: "M-3 0L24 27H19.5L-7.5 0z" };

export const moonOff: IconDrawing = {
    name: "moon-off",
    style: PLAIN,
    words: ["bedtime", "off", "dark", "mode", "disabled", "night"],
    parts: [
        { cut: [BENEATH], parts: [{ line: MOON }, pour(MOON, 10, 14)] },
        { line: "M3 6L18 21", move: { x: [0, 1.5, 0], y: [0, 1.5, 0], duration: 500 } },
    ],
};

const RAYS = [0, 45, 90, 135, 180, 225, 270, 315]
    .map((turn) => {
        const a = (turn * Math.PI) / 180;
        const at = (far: number) => `${Math.round((12 + far * Math.cos(a)) * 100) / 100} ${Math.round((12 + far * Math.sin(a)) * 100) / 100}`;
        return `M${at(8)}L${at(9.5)}`;
    })
    .join("");

export const sun: IconDrawing = {
    name: "sun",
    style: PLAIN,
    words: ["light", "mode", "sunny", "day", "brightness"],
    parts: [{ line: circle(12, 12, 4) }, pour(circle(12, 12, 4.5)), { line: circle(12, 12, 4.5), on: "filled" }, ...bold(RAYS, { rotate: [0, 45], duration: 600 })],
};

const BOLT = soft([[13.5, 2.5, 1], [4.5, 13.5, 1.5], [11, 13.5, 1], [10.5, 21.5, 1], [19.5, 10.5, 1.5], [13, 10.5, 1]]);

export const bolt: IconDrawing = {
    name: "bolt",
    style: PLAIN,
    words: ["bolt", "lightning", "flash", "power", "energy"],
    parts: [{ move: { y: [0, -1.5, 1, 0], at: [0, 0.35, 0.6, 1], duration: 450 }, parts: [{ line: BOLT }, pour(BOLT)] }],
};

const SHELL = softBox(7, 10, 17, 21, 4.5);

const LEGS = "M7 13L3.5 11M7 15.5H3M7 18L3.5 20.5M17 13L20.5 11M17 15.5H21M17 18L20.5 20.5";

const SEAM = "M12 10V21";

// Solid, it stands a seam above the back.
const HEAD = "M9 8.75A3 3 0 0 1 15 8.75z";

const BACK_SOLID = softBox(6, 11, 18, 22, 5.5);

/* @__NO_SIDE_EFFECTS__ */ const feeler = (side: number): Part => ({
    line: `M${12 + side * 1.75} 6L${12 + side * 3.5} 3`,
    move: { rotate: [0, side * 16, side * -10, side * 6, 0], origin: [12 + side * 1.75, 6], duration: 650 },
});

export const bug: IconDrawing = {
    name: "bug",
    style: PLAIN,
    words: ["bug", "report", "error", "insect", "debug"],
    parts: [
        { on: "line", parts: [{ line: SHELL }, { line: SEAM }, { fill: HEAD }, { line: HEAD }] },
        { line: LEGS },
        feeler(-1),
        feeler(1),
        carved(BACK_SOLID, [{ line: SEAM, weight: 0.75 }, { line: "M12 20V23", weight: 0.75 }], 12, 16),
        { on: "filled", away: { scale: 0.5, origin: [12, 8] }, parts: [{ fill: "M9 8.5A3 3 0 0 1 15 8.5z" }, { line: "M9 8.5A3 3 0 0 1 15 8.5z" }] },
    ],
};

const DIE = softBox(4, 4, 20, 20, 4);

const PIPS: Part[] = /* @__PURE__ */ [[8.5, 8.5], [15.5, 8.5], [12, 12], [8.5, 15.5], [15.5, 15.5]].map(([x, y]) => ({ fill: circle(x, y, 1.4) }));

export const dice: IconDrawing = {
    name: "dice",
    style: PLAIN,
    words: ["casino", "dice", "random", "game", "luck"],
    parts: [{ move: { rotate: [0, 90], duration: 550 }, parts: [{ line: DIE }, { on: "line", parts: PIPS }, carved(DIE, PIPS)] }],
};

const PIECE = "M6 7H8.5A2.75 2.75 0 1 1 13.5 7H15A2 2 0 0 1 17 9V11.5A2.75 2.75 0 1 1 17 16.5V19A2 2 0 0 1 15 21H6A2 2 0 0 1 4 19V16.5A2.75 2.75 0 1 0 4 11.5V9A2 2 0 0 1 6 7z";

export const puzzle: IconDrawing = {
    name: "puzzle",
    style: PLAIN,
    words: ["extension", "puzzle", "plugin", "addon", "piece"],
    parts: [{ move: { x: [0, 1, -0.5, 0], y: [0, -1, 0.5, 0], rotate: [0, 8, -3, 0], at: [0, 0.4, 0.75, 1], duration: 600 }, parts: [{ line: PIECE }, pour(PIECE, 11, 13)] }],
};

const DIAMOND = soft([[16.3, 7.7, 0.6], [13.2, 13.2, 1], [7.7, 16.3, 0.6], [10.8, 10.8, 1]]);

const POINTER: Part[] = [{ move: { rotate: [0, -40, 22, -9, 0], at: [0, 0.3, 0.6, 0.82, 1], duration: 800 }, parts: [{ fill: DIAMOND }, { line: DIAMOND, weight: 0.5 }] }];

export const compass: IconDrawing = {
    name: "compass",
    style: PLAIN,
    words: ["explore", "compass", "navigate", "direction", "discover"],
    parts: [{ line: circle(12, 12, 9) }, { on: "line", parts: POINTER }, carved(circle(12, 12, 9), POINTER)],
};

const SIGHT = circle(12, 12, 7);

export const crosshair: IconDrawing = {
    name: "crosshair",
    style: PLAIN,
    words: ["my", "location", "crosshair", "target", "locate"],
    parts: [
        { line: SIGHT },
        carved(SIGHT, [{ fill: circle(12, 12, 4.25) }]),
        ...bold("M12 2V5M12 19V22M2 12H5M19 12H22", { rotate: [0, 90], duration: 600 }),
        { fill: circle(12, 12, 2.25), move: { scale: [1, 0.5, 1.2, 1], duration: 600 } },
    ],
};

const GLASS_TOP = "M7 3V6.5Q7 7.5 8 8.3L12 12L16 8.3Q17 7.5 17 6.5V3";

const GLASS_BOTTOM = "M7 21V17.5Q7 16.5 8 15.7L12 12L16 15.7Q17 16.5 17 17.5V21";

const SAND = "M8 20V18L12 16L16 18V20z";

export const hourglass: IconDrawing = {
    name: "hourglass",
    style: PLAIN,
    words: ["hourglass", "bottom", "wait", "time", "loading"],
    parts: [
        {
            move: { rotate: [0, 13, -5, 0], at: [0, 0.4, 0.75, 1], duration: 700 },
            parts: [
                ...bold("M5 3H19"),
                ...bold("M5 21H19"),
                { line: GLASS_TOP },
                { line: GLASS_BOTTOM },
                { fill: SAND, on: "line" },
                carved(`${GLASS_TOP}z`, [{ fill: "M9.3 5H14.7V6.6L12 9.1L9.3 6.6z" }], 12, 12),
                pour(`${GLASS_BOTTOM}z`, 12, 21),
            ],
        },
    ],
};

const BOW = circle(8, 16, 5);

export const key: IconDrawing = {
    name: "key",
    style: PLAIN,
    words: ["key", "password", "access", "unlock", "login"],
    parts: [
        {
            move: { rotate: [0, -14, 9, -3, 0], origin: [8, 16], duration: 650 },
            parts: [
                { line: BOW },
                carved(BOW, [{ fill: circle(8, 16, 1.9) }], 8, 16),
                ...bold("M11.6 12.4L20 4M17 7L20 10M14 10L16 12"),
            ],
        },
    ],
};

const LABEL = soft([[3, 3, 3], [11.5, 3, 2], [21, 12.5, 2.5], [12.5, 21, 2.5], [3, 11.5, 2]]);

export const tag: IconDrawing = {
    name: "tag",
    style: PLAIN,
    words: ["label", "tag", "price", "category", "sale"],
    parts: [
        {
            move: { rotate: [0, 9, -6, 2, 0], origin: [8, 8], duration: 700 },
            parts: [{ line: LABEL }, { fill: circle(8, 8, 1.6), on: "line" }, carved(LABEL, [{ fill: circle(8, 8, 2) }], 8, 8)],
        },
    ],
};

const BULB = "M9 17V16C9 14.5 5.5 13 5.5 9A6.5 6.5 0 0 1 18.5 9C18.5 13 15 14.5 15 16V17z";

const SHINE: Part[] = [{ line: "M9 9A3 3 0 0 1 12 6", move: { draw: [1, 0, 1], at: [0, 0.3, 1], duration: 650 } }];

export const lightbulb: IconDrawing = {
    name: "lightbulb",
    style: PLAIN,
    words: ["lightbulb", "idea", "light", "tip", "hint"],
    parts: [{ line: BULB }, { on: "line", parts: SHINE }, carved(BULB, SHINE, 12, 10), ...bold("M10 21H14")],
};

const FIRE = "M12 2.5C13 6.5 19.5 9 19.5 14.5C19.5 18.8 16.1 21.5 12 21.5C7.9 21.5 4.5 18.8 4.5 14.5C4.5 11.5 6 9.3 7.5 8C7.8 10 8.8 11 10 11C9.8 7.5 10.3 4.8 12 2.5z";

const CORE = "M12 12.5C13 14 15 15.3 15 17.3C15 19 13.7 20 12 20C10.3 20 9 19 9 17.3C9 15.3 11 14 12 12.5z";

const FLICKER: Move = { scale: [1, 0.78, 1.08, 0.9, 1], origin: [12, 19], duration: 700 };

export const flame: IconDrawing = {
    name: "flame",
    style: PLAIN,
    words: ["local", "fire", "department", "mode", "heat", "flame"],
    parts: [
        { line: FIRE },
        { fill: CORE, on: "line", move: FLICKER },
        carved(FIRE, [{ fill: CORE, move: FLICKER }], 12, 19),
    ],
};

const PETALS = /* @__PURE__ */ (() => {
    const at = (turn: number) => {
        const a = ((turn * 72 - 126) * Math.PI) / 180;
        return `${Math.round((12 + 5.6 * Math.cos(a)) * 100) / 100} ${Math.round((12 + 5.6 * Math.sin(a)) * 100) / 100}`;
    };
    return `M${at(0)}${[1, 2, 3, 4, 5].map((i) => `A3.6 3.6 0 1 1 ${at(i)}`).join("")}z`;
})();

export const flower: IconDrawing = {
    name: "flower",
    style: PLAIN,
    words: ["local", "florist", "flower", "blossom", "plant"],
    parts: [{ move: { rotate: [0, 72], duration: 700 }, parts: [{ line: PETALS }, { line: circle(12, 12, 2.25), on: "line" }, carved(PETALS, [{ fill: circle(12, 12, 3) }])] }],
};

/* @__NO_SIDE_EFFECTS__ */ const arc = (r: number) => `M${12 - r} 17A${r} ${r} 0 0 1 ${12 + r} 17`;

/* @__NO_SIDE_EFFECTS__ */ const sweep = (i: number): Move => ({ draw: [1, 0.55, 1], at: [0, 0.4, 1], duration: 600, delay: i * 80 });

export const rainbow: IconDrawing = {
    name: "rainbow",
    style: PLAIN,
    words: ["looks", "rainbow", "colors", "arc", "weather"],
    parts: [
        { line: arc(9.5), on: "line", move: sweep(2) },
        { line: arc(6), on: "line", move: sweep(1) },
        { line: arc(2.5), on: "line", move: sweep(0) },
        { line: arc(9.25), weight: 1.25, on: "filled", move: sweep(2) },
        { line: arc(5.25), weight: 1.25, on: "filled", move: sweep(1) },
        { fill: "M9.5 17.5A2.5 2.5 0 0 1 14.5 17.5z", on: "filled" },
        { line: "M10 17.25H14", weight: 0.75, on: "filled" },
    ],
};

const WATER = "M12 3C12 3 5.5 9.8 5.5 14.5A6.5 6.5 0 0 0 18.5 14.5C18.5 9.8 12 3 12 3z";

export const drop: IconDrawing = {
    name: "drop",
    style: PLAIN,
    words: ["water", "drop", "liquid", "rain", "humidity"],
    parts: [{ move: { y: [0, -1.5, 1, 0], at: [0, 0.35, 0.7, 1], duration: 600 }, parts: [{ line: WATER }, carved(WATER, [{ line: "M9 14.5A3 3 0 0 0 12 17.5" }], 12, 15)] }],
};

export const waves: IconDrawing = {
    name: "waves",
    style: PLAIN,
    words: ["waves", "water", "sea", "ocean", "swim"],
    parts: /* @__PURE__ */ [5.5, 12, 18.5].map((y, i) => ({
        move: { x: [0, i === 1 ? -1.5 : 1.5, 0], at: [0, 0.5, 1], duration: 700 },
        parts: /* @__PURE__ */ [1, 1.35].map((weight): Part => ({ line: `M3.5 ${y}Q5.625 ${y - 2.25} 7.75 ${y}T12 ${y}T16.25 ${y}T20.5 ${y}`, weight, on: weight > 1 ? "filled" : undefined })),
    })),
};

const PAD = "M12 11.5C15.2 11.5 18.5 15.2 18.5 18C18.5 20.5 16.3 21.3 14.5 20.6C12.8 20 11.2 20 9.5 20.6C7.7 21.3 5.5 20.5 5.5 18C5.5 15.2 8.8 11.5 12 11.5z";

/* @__NO_SIDE_EFFECTS__ */ const toe = (x: number, y: number, i: number): Part => ({
    move: { y: [0, -1.25, 0], at: [0, 0.45, 1], duration: 400, delay: i * 80 },
    parts: [{ fill: circle(x, y, 2.25) }, { fill: circle(x, y, 2.6), on: "filled", away: { scale: 0.7, origin: [x, y] } }],
});

export const paw: IconDrawing = {
    name: "paw",
    style: PLAIN,
    words: ["pets", "paw", "animal", "dog", "cat"],
    parts: [{ line: PAD }, pour(PAD, 12, 17), toe(4.5, 11, 0), toe(8.75, 5, 1), toe(15.25, 5, 2), toe(19.5, 11, 3)],
};

const WORLD = circle(12, 12, 7.75);

const FRONT = "M21.87 7.41A10.5 2.75 -20 0 1 2.13 14.59";

const BACK = "M2.13 14.59A10.5 2.75 -20 0 1 21.87 7.41";

const TILT: Move = { rotate: [0, -10, 6, -2, 0], origin: [12, 11], duration: 800 };

export const planet: IconDrawing = {
    name: "planet",
    style: PLAIN,
    words: ["planet", "saturn", "space", "orbit", "astronomy"],
    parts: [
        { cut: [{ line: FRONT, weight: 2.5, move: TILT }], parts: [{ line: WORLD }, pour(WORLD)] },
        { cut: [{ fill: circle(12, 12, 8.75) }], parts: [{ line: BACK, move: TILT }] },
        { line: FRONT, move: TILT },
    ],
};

const VESSEL = soft([[9.5, 3], [9.5, 9.5, 1.5], [3.5, 21, 2.5], [20.5, 21, 2.5], [14.5, 9.5, 1.5], [14.5, 3]], true);

const LIQUID = soft([[7.1, 14.2, 0.5], [16.9, 14.2, 0.5], [20.5, 21, 2.5], [3.5, 21, 2.5]]);

const RISE: Move = { y: [0, -3, 0, 0], opacity: [1, 0, 0, 1], at: [0, 0.45, 0.7, 1], duration: 750 };

const FIZZ: Part[] = [{ fill: circle(10, 18, 1.25), move: RISE }, { fill: circle(14, 17, 1), move: { ...RISE, delay: 150 } }];

export const flask: IconDrawing = {
    name: "flask",
    style: PLAIN,
    words: ["science", "flask", "lab", "experiment", "chemistry"],
    parts: [
        { line: VESSEL },
        ...bold("M8 3H16"),
        { line: "M7 14.5H17", on: "line" },
        { on: "line", parts: FIZZ },
        carved(LIQUID, FIZZ, 12, 21),
        { line: LIQUID, on: "filled" },
    ],
};

const PAGES = "M12 6.5C10 4.8 7.5 4 5 4.2Q3 4.4 3 6.4V16.5Q3 18.5 5 18.5C8 18.4 10.3 19 12 20.5C13.7 19 16 18.4 19 18.5Q21 18.5 21 16.5V6.4Q21 4.4 19 4.2C16.5 4 14 4.8 12 6.5z";

const PRINT: Part[] = /* @__PURE__ */ [9, 12.5].map((y, i) => ({ line: `M15 ${y}L18 ${y - 0.4}`, move: { draw: [1, 0, 1], at: [0, 0.3, 1], duration: 550, delay: i * 180 } }));

export const bookOpen: IconDrawing = {
    name: "book-open",
    style: PLAIN,
    words: ["menu", "book", "open", "read", "docs"],
    parts: [
        { line: PAGES },
        { line: "M12 6.5V20", on: "line" },
        { on: "line", parts: PRINT },
        carved(PAGES, [{ line: "M12 7V20", weight: 0.75 }, ...PRINT]),
    ],
};

const PAPER = softBox(7, 4, 21, 20, 3);

const COLUMNS: Part[] = [
    { line: "M11.5 8.5H17", weight: 1.25 },
    ...[12.5, 16].map((y, i) => ({ line: `M11.5 ${y}H${17.5 - i * 3}`, move: { draw: [1, 0, 1], at: [0, 0.3, 1], duration: 550, delay: i * 180 } })),
];

const FLAP = "M7 9H5Q3 9 3 11V17.5A2.5 2.5 0 0 0 5.5 20H9";

// Solid, sheet and fold are one shape, parted by an even seam.
const PRESS = soft([[7, 4, 3], [21, 4, 3], [21, 20, 3], [3, 20, 2.5], [3, 9, 2], [7, 9]]);

export const newspaper: IconDrawing = {
    name: "newspaper",
    style: PLAIN,
    words: ["newspaper", "news", "article", "press", "blog"],
    parts: [
        { on: "line", parts: [{ line: PAPER }, { line: FLAP }, ...COLUMNS] },
        { on: "filled", away: { scale: 0.5, origin: [12, 12] }, cut: [...COLUMNS, { line: "M7 9V16.5", weight: 0.75 }], parts: [{ fill: PRESS }, { line: PRESS }] },
    ],
};

// The pin leans, its needle down to the left.
/* @__NO_SIDE_EFFECTS__ */ const lean = (x: number, y: number): [number, number] => [12 + (x - y + 12 - 12) * Math.SQRT1_2, 12 + (x + y - 24) * Math.SQRT1_2];

const TACK = soft(
    ([[7, 2.5, 1.5], [17, 2.5, 1.5], [17, 5.5, 1], [14.8, 6, 0.5], [15.3, 10.5, 1], [19, 14, 1.2], [19, 15.5, 1], [5, 15.5, 1], [5, 14, 1.2], [8.7, 10.5, 1], [9.2, 6, 0.5], [7, 5.5, 1]] as const).map(([x, y, r]): [number, number, number] => [...lean(x, y), r]),
);

const NEEDLE_LINE = `M${lean(12, 15.5).join(" ")}L${lean(12, 23).join(" ")}`;

export const pin: IconDrawing = {
    name: "pin",
    style: PLAIN,
    words: ["push", "pin", "pinned", "stick", "keep"],
    parts: [{ move: { x: [0, 1.5, -0.75, 0], y: [0, -1.5, 0.75, 0], at: [0, 0.4, 0.7, 1], duration: 550 }, parts: [{ line: TACK }, pour(TACK, 14, 10), ...bold(NEEDLE_LINE)] }],
};

const HEART = "M10.23 18.71L4.31 12.79A4.8 4.8 0 1 1 11.52 6.49A0.6 0.6 0 0 0 12.48 6.49A4.8 4.8 0 1 1 19.69 12.79L13.77 18.71A2.5 2.5 0 0 1 10.23 18.71z";

const PULSE: Part[] = [{ line: soft([[6.5, 12], [9, 12, 0.8], [11, 8.8, 0.5], [13.2, 14.8, 0.5], [15, 12, 0.8], [17.5, 12]], true), weight: 0.85, move: { draw: [1, 0, 1], at: [0, 0.15, 1], duration: 800 } }];

export const heartPulse: IconDrawing = {
    name: "heart-pulse",
    style: PLAIN,
    words: ["ecg", "heart", "pulse", "health", "heartbeat"],
    parts: [{ line: HEART }, { on: "line", parts: PULSE }, carved(HEART, PULSE)],
};

const world: IconDrawing[] = [
    homeAdd, sparkles, barChart, barChartStacked, bubbleChart, lineChart, timeline, trendingUp, gauge, moon, moonOff, sun,
    bolt, bug, dice, puzzle, compass, crosshair, hourglass, key, tag, lightbulb, flame, flower,
    rainbow, drop, waves, paw, planet, flask, bookOpen, newspaper, pin, heartPulse,
];
export default world;
