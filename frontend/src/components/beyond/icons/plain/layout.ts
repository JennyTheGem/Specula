import type { IconDrawing, Move, Part, Pose } from "../drawing";
import { bold, circle as ring, PLAIN, soft, softBox } from "./style";

// Frames go 4 to 20, tiles 3 to 21. Text lines sit at 6, 12 and 18.
const FRAME = softBox(4, 4, 20, 20, 4);

/* @__NO_SIDE_EFFECTS__ */ const solid = (d: string, x: number, y: number, move?: Move): Part => ({
    move,
    parts: [{ line: d }, { fill: d, on: "filled", away: { scale: 0.5, origin: [x, y] } }],
});

// A dot that is a little bigger when filled.
/* @__NO_SIDE_EFFECTS__ */ const dot = (x: number, y: number, r: number, more: number, move?: Move): Part => ({
    move,
    parts: [{ fill: ring(x, y, r) }, { fill: ring(x, y, more), on: "filled", away: { scale: 0.7, origin: [x, y] } }],
});

export const apps: IconDrawing = {
    name: "apps",
    style: PLAIN,
    words: ["apps", "launcher", "menu", "dots", "all"],
    parts: /* @__PURE__ */ [5, 12, 19].flatMap((y) => [5, 12, 19].map((x): Part => {
        const move: Move | undefined = x === 12 && y === 12 ? { scale: [1, 1.4, 1], origin: [12, 12], duration: 500 } : undefined;
        const tile = softBox(x - 2.5, y - 2.5, x + 2.5, y + 2.5, 1.5);
        return { move, parts: [{ fill: ring(x, y, 2), on: "line" }, { fill: tile, on: "filled", away: { scale: 0.7, origin: [x, y] } }] };
    })),
};

export const grid: IconDrawing = {
    name: "grid",
    style: PLAIN,
    words: ["grid", "view", "tiles", "gallery", "dashboard"],
    parts: [
        solid(softBox(3, 3, 10, 10, 2.5), 6.5, 6.5),
        solid(softBox(14, 3, 21, 10, 2.5), 17.5, 6.5, { x: [0, 1, 0], y: [0, -1, 0], duration: 500 }),
        solid(softBox(3, 14, 10, 21, 2.5), 6.5, 17.5),
        solid(softBox(14, 14, 21, 21, 2.5), 17.5, 17.5),
    ],
};

const ROWS = [6, 12, 18];

export const list: IconDrawing = {
    name: "list",
    style: PLAIN,
    words: ["view", "list", "items", "bullets", "rows"],
    parts: ROWS.map((y, i) => ({
        move: i === 1 ? { x: [0, 1.5, 0], duration: 500 } : undefined,
        parts: [dot(4, y, 1.5, 2), ...bold(`M9 ${y}H20`)],
    })),
};

export const rows: IconDrawing = {
    name: "rows",
    style: PLAIN,
    words: ["view", "agenda", "rows", "stack", "cards"],
    parts: [solid(softBox(3, 3, 21, 10, 2.5), 12, 6.5, { y: [0, -1, 0], duration: 500 }), solid(softBox(3, 14, 21, 21, 2.5), 12, 17.5)],
};

export const columns: IconDrawing = {
    name: "columns",
    style: PLAIN,
    words: ["vertical", "split", "columns", "panes", "compare"],
    parts: [...ROWS.flatMap((y) => bold(`M3 ${y}H9`)), solid(softBox(14, 4, 21, 20, 2.5), 17.5, 12, { x: [0, -1, 0], duration: 500 })],
};

// The slides beside the middle one, open towards it.
const PEEK = /* @__PURE__ */ [false, true].map((right) => {
    const x = (n: number) => (right ? 24 - n : n);
    return {
        open: soft([[x(5.5), 7], [x(3), 7, 1.5], [x(3), 17, 1.5], [x(5.5), 17]], true),
        full: soft([[x(3), 7, 1.5], [x(5.5), 7, 0.5], [x(5.5), 17, 0.5], [x(3), 17, 1.5]]),
    };
});

export const carousel: IconDrawing = {
    name: "carousel",
    style: PLAIN,
    words: ["view", "carousel", "slides", "slider", "gallery"],
    parts: [{
        move: { x: [0, -1, 0], at: [0, 0.4, 1], duration: 550 },
        parts: [
            solid(softBox(9, 4, 15, 20, 2.5), 12, 12),
            ...PEEK.flatMap(({ open, full }): Part[] => [
                { line: open, on: "line" },
                { on: "filled", away: { scale: 0.6 }, parts: [{ fill: full }, { line: full }] },
            ]),
        ],
    }],
};

// Everything past the frame, so a panel can slide without leaving it.
const OUTSIDE = { fill: `M-12 -12H36V36H-12z${FRAME}` };

/* @__NO_SIDE_EFFECTS__ */ const panel = (area: string, away: Pose): Part => ({ on: "filled", away, cut: [OUTSIDE], parts: [{ fill: area }] });

const SLIDE: Move = { x: [0, 2, 0], at: [0, 0.45, 1], duration: 600 };

export const layoutSide: IconDrawing = {
    name: "layout-side",
    style: PLAIN,
    words: ["grid", "layout", "side", "sidebar", "panel"],
    parts: [
        { on: "filled", away: { scale: 0.6, origin: [4, 12] }, cut: [OUTSIDE], parts: [{ fill: "M-2 4H10V20H-2z", move: SLIDE }] },
        { line: "M10 4V20", move: SLIDE },
        { line: FRAME },
    ],
};

export const bottomPanelOpen: IconDrawing = {
    name: "bottom-panel-open",
    style: PLAIN,
    words: ["bottom", "panel", "open", "drawer", "dock", "show"],
    parts: [
        panel("M4 15H20V22H4z", { y: 5 }),
        { line: "M4 15H20" },
        { line: FRAME },
        ...bold(soft([[9, 11], [12, 8, 1], [15, 11]], true), { y: [0, -1.25, 0], duration: 500 }),
    ],
};

export const topPanelOpen: IconDrawing = {
    name: "top-panel-open",
    style: PLAIN,
    words: ["top", "panel", "open", "drawer", "header", "show"],
    parts: [
        panel("M4 2H20V9H4z", { y: -5 }),
        { line: "M4 9H20" },
        { line: FRAME },
        ...bold(soft([[9, 13], [12, 16, 1], [15, 13]], true), { y: [0, 1.25, 0], duration: 500 }),
    ],
};

export const alignLeft: IconDrawing = {
    name: "align-left",
    style: PLAIN,
    words: ["format", "align", "left", "text", "paragraph"],
    parts: [...bold("M3 6H21"), ...bold("M3 12H13", { x: [0, 3, 0], at: [0, 0.4, 1], duration: 550 }), ...bold("M3 18H17")],
};

export const alignCenter: IconDrawing = {
    name: "align-center",
    style: PLAIN,
    words: ["format", "align", "center", "text", "paragraph"],
    // The middle line draws in evenly: the offset makes up for a stroke that shrinks from one end.
    parts: [...bold("M3 6H21"), ...bold("M7 12H17", { x: [0, 2, 0], draw: [1, 0.6, 1], duration: 550 }), ...bold("M3 18H21")],
};

/* @__NO_SIDE_EFFECTS__ */ const toEdge = (top: boolean): Part[] => {
    const y = (n: number) => (top ? n : 24 - n);
    const move = { y: [0, top ? -1.5 : 1.5, 0], at: [0, 0.45, 1], duration: 550 };
    return [
        ...bold(`M4 ${y(3)}H20`),
        { move, parts: [...bold(`M12 ${y(21)}V${y(9)}`), ...bold(soft([[7, y(13.5)], [12, y(8.5), 1], [17, y(13.5)]], true))] },
    ];
};

export const alignTop: IconDrawing = {
    name: "align-top",
    style: PLAIN,
    words: ["vertical", "align", "top", "arrow up", "edge"],
    parts: toEdge(true),
};

export const alignBottom: IconDrawing = {
    name: "align-bottom",
    style: PLAIN,
    words: ["vertical", "align", "bottom", "arrow down", "edge"],
    parts: toEdge(false),
};

const ONE = soft([[3.5, 5], [5.5, 3.5, 0.3], [5.5, 9.5]], true);

const TWO = "M3.5 15.5A1.75 1.75 0 0 1 7 15.6C7 17 4.8 18.4 3.5 20.5H7";

export const listNumbered: IconDrawing = {
    name: "list-numbered",
    style: PLAIN,
    words: ["format", "list", "numbered", "ordered", "steps"],
    parts: [
        { line: ONE },
        { line: TWO },
        ...bold("M11 6H20", { x: [0, 1.5, 0], duration: 500 }),
        ...bold("M11 12H20", { x: [0, 1.5, 0], duration: 500 }),
        ...bold("M11 18H20", { x: [0, 1.5, 0], duration: 500 }),
    ],
};

export const text: IconDrawing = {
    name: "text",
    style: PLAIN,
    words: ["text", "fields", "type", "letter", "font", "input"],
    parts: [{
        move: { y: [0, -1.25, 0.25, 0], at: [0, 0.4, 0.75, 1], duration: 500 },
        parts: [...bold(soft([[4, 8], [4, 4, 1.5], [20, 4, 1.5], [20, 8]], true)), ...bold("M12 4V20"), ...bold("M8.5 20H15.5")],
    }],
};

export const textSize: IconDrawing = {
    name: "text-size",
    style: PLAIN,
    words: ["format", "size", "text", "font", "scale"],
    parts: [
        ...bold("M9 5H21"),
        ...bold("M15 5V19"),
        { move: { scale: [1, 1.25, 1], origin: [5.5, 19], duration: 600 }, parts: [...bold("M3 12H8"), ...bold("M5.5 12V19")] },
    ],
};

export const heading: IconDrawing = {
    name: "heading",
    style: PLAIN,
    words: ["title", "heading", "headline", "header", "text"],
    parts: [
        ...bold("M6 4V20"),
        ...bold("M18 4V20"),
        ...bold("M6 12H18", { y: [0, -3, 1, 0], at: [0, 0.4, 0.75, 1], duration: 650 }),
    ],
};

export const sort: IconDrawing = {
    name: "sort",
    style: PLAIN,
    words: ["sort", "order", "arrange", "ranking", "descending"],
    parts: [
        ...bold("M3 6H12"),
        ...bold("M3 12H10"),
        ...bold("M3 18H8"),
        { move: { y: [0, 1.5, 0], at: [0, 0.45, 1], duration: 550 }, parts: [...bold("M18 4V19"), ...bold(soft([[15, 16.5], [18, 20, 1], [21, 16.5]], true))] },
    ],
};

export const filterLines: IconDrawing = {
    name: "filter-lines",
    style: PLAIN,
    words: ["filter", "list", "narrow", "refine", "lines"],
    parts: [
        ...bold("M3 6H21"),
        ...bold("M6.5 12H17.5", { x: [0, 2.2, 0], draw: [1, 0.6, 1], duration: 550 }),
        ...bold("M10 18H14"),
    ],
};

export const reorder: IconDrawing = {
    name: "reorder",
    style: PLAIN,
    words: ["reorder", "move", "arrange", "drag", "priority"],
    parts: [
        ...bold(soft([[8.5, 6], [12, 3, 1], [15.5, 6]], true)),
        { move: { y: [0, -0.75, 0.75, 0], duration: 600 }, parts: [...bold("M4 10H20"), ...bold("M4 14H20")] },
        ...bold(soft([[8.5, 18], [12, 21, 1], [15.5, 18]], true)),
    ],
};

export const grip: IconDrawing = {
    name: "grip",
    style: PLAIN,
    words: ["drag", "indicator", "handle", "grab", "move"],
    parts: [{
        move: { y: [0, -1.5, 0.5, 0], at: [0, 0.4, 0.75, 1], duration: 550 },
        parts: /* @__PURE__ */ [5, 12, 19].flatMap((y) => [dot(8.5, y, 2, 2.6), dot(15.5, y, 2, 2.6)]),
    }],
};

export const moreVertical: IconDrawing = {
    name: "more-vertical",
    style: PLAIN,
    words: ["more", "vert", "dots", "options", "overflow", "kebab"],
    parts: /* @__PURE__ */ [5, 12, 19].map((y, i) => dot(12, y, 2, 2.75, i === 1 ? undefined : { y: [0, (i - 1) * 1.5, 0], duration: 500 })),
};

const PRESS: Move = { scale: [1, 0.88, 1.03, 1], at: [0, 0.4, 0.75, 1], duration: 500 };

export const square: IconDrawing = {
    name: "square",
    style: PLAIN,
    words: ["chrome", "maximize", "crop", "square", "window", "box"],
    parts: [solid(FRAME, 12, 12, PRESS)],
};

export const circle: IconDrawing = {
    name: "circle",
    style: PLAIN,
    words: ["circle", "round", "ring", "shape"],
    parts: [solid(ring(12, 12, 9), 12, 12, PRESS)],
};

const TICK: Part = { line: soft([[8, 12], [11, 15, 0.8], [16, 9.5]], true), move: { draw: [0, 1], duration: 450 } };

export const checkbox: IconDrawing = {
    name: "checkbox",
    style: PLAIN,
    words: ["check", "box", "checked", "tick", "task", "select"],
    parts: [
        { line: FRAME },
        { ...TICK, on: "line" },
        { on: "filled", away: { scale: 0.6 }, cut: [TICK], parts: [{ fill: FRAME }] },
    ],
};

const CHOSEN: Move = { scale: [1, 0.5, 1.15, 1], at: [0, 0.3, 0.7, 1], duration: 500 };

export const radioButton: IconDrawing = {
    name: "radio-button",
    style: PLAIN,
    words: ["radio", "button", "checked", "option", "choice"],
    parts: [
        { line: ring(12, 12, 9) },
        { fill: ring(12, 12, 4), on: "line", move: CHOSEN },
        { on: "filled", away: { scale: 0.6 }, parts: [{ fill: `${ring(12, 12, 10)}${ring(12, 12, 5.75)}` }] },
        { fill: ring(12, 12, 2.75), on: "filled", away: { scale: 0.6 }, move: CHOSEN },
    ],
};

const PILL = softBox(3, 6, 21, 18, 6);

const KNOB: Move = { x: [0, -6, -6, 0], at: [0, 0.35, 0.6, 1], duration: 750 };

export const toggle: IconDrawing = {
    name: "toggle",
    style: PLAIN,
    words: ["toggle", "on", "switch", "enable", "setting"],
    parts: [
        { line: PILL },
        { fill: ring(15, 12, 3), on: "line", move: KNOB },
        { on: "filled", away: { scale: 0.6 }, cut: [{ fill: ring(15, 12, 3.5), move: KNOB }], parts: [{ fill: PILL }] },
    ],
};

const BUTTON = softBox(3, 5, 21, 19, 5);

const SPARK: Part = {
    fill: soft([[12, 7.5, 0.5], [13.4, 10.6, 0.8], [16.5, 12, 0.5], [13.4, 13.4, 0.8], [12, 16.5, 0.5], [10.6, 13.4, 0.8], [7.5, 12, 0.5], [10.6, 10.6, 0.8]]),
    move: { rotate: [0, 90], duration: 600 },
};

export const smartButton: IconDrawing = {
    name: "smart-button",
    style: PLAIN,
    words: ["smart", "button", "sparkle", "action", "magic"],
    parts: [
        { line: BUTTON },
        { ...SPARK, on: "line" },
        { on: "filled", away: { scale: 0.6 }, cut: [SPARK], parts: [{ fill: BUTTON }] },
    ],
};

const STAIRS = soft([[3, 21, 2], [3, 15, 1.5], [9, 15, 1], [9, 9, 1], [15, 9, 1], [15, 3, 1.5], [21, 3, 2], [21, 21, 2]]);

export const steps: IconDrawing = {
    name: "steps",
    style: PLAIN,
    words: ["linear", "scale", "steps", "progress", "stages", "timeline"],
    parts: [solid(STAIRS, 3, 21, { x: [0, 1, 0], y: [0, -1, 0], at: [0, 0.45, 1], duration: 550 })],
};

/* @__NO_SIDE_EFFECTS__ */ const slider = (x: number, y: number, by: number, delay: number): Part[] => {
    const move: Move = { x: [0, by, 0], at: [0, 0.45, 1], duration: 650, delay };
    return [
        { on: "line", cut: [{ fill: ring(x, y, 4), move }], parts: [{ line: `M3 ${y}H21` }] },
        { line: ring(x, y, 2.75), on: "line", move },
        { line: `M3 ${y}H21`, on: "filled" },
        { fill: ring(x, y, 4), on: "filled", away: { scale: 0.6, origin: [x, y] }, move },
    ];
};

export const sliders: IconDrawing = {
    name: "sliders",
    style: PLAIN,
    words: ["tune", "sliders", "adjust", "controls", "settings"],
    parts: [...slider(15, 7, -5, 0), ...slider(9, 17, 5, 0)],
};

const CORNERS = [[1, 1], [-1, 1], [1, -1], [-1, -1]];

// One corner drawn for the top left, then mirrored into the other three.
/* @__NO_SIDE_EFFECTS__ */ const corners = (points: [number, number, number?][], step: number): Part[] => CORNERS.flatMap(([h, v]) => {
    const flip = ([x, y, r]: [number, number, number?]): [number, number, number?] => [h > 0 ? x : 24 - x, v > 0 ? y : 24 - y, r];
    const move = step ? { x: [0, h * step, 0], y: [0, v * step, 0], at: [0, 0.45, 1], duration: 550 } : undefined;
    return bold(soft(points.map(flip), true), move);
});

export const fitScreen: IconDrawing = {
    name: "fit-screen",
    style: PLAIN,
    words: ["fit", "screen", "scale", "zoom", "resize"],
    parts: [...corners([[3, 8], [3, 4, 3], [7.5, 4]], 0), solid(softBox(8, 9, 16, 15, 2), 12, 12, { scale: [1, 1.25, 1], duration: 550 })],
};

export const fullscreen: IconDrawing = {
    name: "fullscreen",
    style: PLAIN,
    words: ["fullscreen", "maximize", "enlarge", "corners", "view"],
    parts: corners([[4, 9], [4, 4, 4], [9, 4]], -1.25),
};

export const fullscreenExit: IconDrawing = {
    name: "fullscreen-exit",
    style: PLAIN,
    words: ["fullscreen", "exit", "minimize", "corners", "leave"],
    parts: corners([[9, 4], [9, 9, 2.5], [4, 9]], 0.75),
};

/* @__NO_SIDE_EFFECTS__ */ const diagonal = (out: boolean): Part[] => [false, true].map((low) => {
    const at = ([x, y, r]: [number, number, number?]): [number, number, number?] => (low ? [24 - x, 24 - y, r] : [x, y, r]);
    const head: [number, number, number?][] = out ? [[14, 4], [20, 4, 1.5], [20, 10]] : [[14, 5], [14, 10, 1.5], [19, 10]];
    const shaft = out ? [at([19.5, 4.5]), at([14, 10])] : [at([14.5, 9.5]), at([20, 4])];
    const way = (low ? -1 : 1) * (out ? 1 : -1);
    return {
        move: { x: [0, way, 0], y: [0, -way, 0], at: [0, 0.45, 1], duration: 550 },
        parts: bold(`${soft(head.map(at), true)}${soft(shaft, true)}`),
    };
});

export const expand: IconDrawing = {
    name: "expand",
    style: PLAIN,
    words: ["expand", "content", "enlarge", "grow", "arrows"],
    parts: diagonal(true),
};

export const shrink: IconDrawing = {
    name: "shrink",
    style: PLAIN,
    words: ["zoom", "in", "map", "shrink", "collapse", "arrows"],
    parts: diagonal(false),
};

const layout: IconDrawing[] = [
    apps, grid, list, rows, columns, carousel, layoutSide, bottomPanelOpen, topPanelOpen, alignLeft, alignCenter, alignTop,
    alignBottom, listNumbered, text, textSize, heading, sort, filterLines, reorder, grip, moreVertical, square, circle,
    checkbox, radioButton, toggle, smartButton, steps, sliders, fitScreen, fullscreen, fullscreenExit, expand, shrink,
];
export default layout;
