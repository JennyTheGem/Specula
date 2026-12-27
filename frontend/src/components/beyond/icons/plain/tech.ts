import type { IconDrawing, Move, Part } from "../drawing";
import { bold, circle, icon, soft, softBox } from "./style";

// A solid shape as big as its outline, with real holes.
/* @__NO_SIDE_EFFECTS__ */ const solid = (d: string, cut: Part[] = [], x = 12, y = 12): Part => ({
    on: "filled",
    away: { scale: 0.5, origin: [x, y] },
    cut,
    parts: [{ fill: d }, { line: d }],
});

// Arcs of 43 degrees to each side of the dot.
const WAVES = /* @__PURE__ */ [4.5, 9, 13.5].map((r, i) => {
    const x = Math.round(r * 68.2) / 100, y = Math.round((18.5 - r * 0.731) * 100) / 100;
    const line = `M${12 - x} ${y}A${r} ${r} 0 0 1 ${12 + x} ${y}`;
    const move: Move = { opacity: [1, 0.2, 1], duration: 500, delay: 120 + i * 130 };
    return { parts: [{ line, move }, { line, weight: 1.4, on: "filled" as const, move }] };
});

export const wifi = icon("wifi", ["wifi", "wireless", "internet", "network", "signal", "online"], [
    ...WAVES,
    { fill: circle(12, 18.5, 1.75), move: { opacity: [1, 0.2, 1], duration: 500 } },
]);

const CELL = softBox(3, 7, 18, 17, 3);

// Three bars of charge. The first stays, the others run down and fill again.
const LEVEL: Part[] = /* @__PURE__ */ [7, 10.5, 14].map((x, i): Part => ({
    line: `M${x} 10.25V13.75`,
    weight: 0.9,
    move: i ? { opacity: [1, 0, 0, 1, 1], at: [0, 0.2, i * 0.3, i * 0.3 + 0.2, 1], duration: 900 } : undefined,
}));

export const battery = icon("battery", ["battery", "power", "charge", "energy", "level", "charging"], [
    { line: CELL, on: "line" },
    { on: "line", parts: LEVEL },
    solid(CELL, LEVEL, 10.5, 12),
    ...bold("M21.25 10.5V13.5"),
]);

const RUNE = soft([[7, 7], [17, 16.5, 0.8], [12, 21, 0.6], [12, 3, 0.6], [17, 7.5, 0.8], [7, 17]], true);

export const bluetooth = icon("bluetooth", ["bluetooth", "wireless", "pair", "connect", "device"], bold(RUNE, { scale: [1, 1.1, 0.97, 1], at: [0, 0.4, 0.75, 1], duration: 550 }));

const SOCKET = "M6 9.5Q6 8 7.5 8H16.5Q18 8 18 9.5V11A6 6 0 0 1 6 11z";

export const plug = icon("plug", ["plug", "power", "electric", "socket", "connect", "cable"], [
    {
        move: { y: [0, 1, -1.5, 0], at: [0, 0.3, 0.65, 1], duration: 650 },
        parts: [{ line: SOCKET }, solid(SOCKET, [], 12, 12), ...bold("M9 3V8M15 3V8"), ...bold("M12 17V21")],
    },
]);

const SCREEN = softBox(3, 4, 21, 16, 3);
const RISE: Move = { y: [0, -1.5, 0.3, 0], at: [0, 0.4, 0.75, 1], duration: 650 };

export const monitor = icon("monitor", ["monitor", "screen", "display", "desktop", "computer"], [
    // The neck runs on into the screen, so it stays joined as the screen is raised.
    { cut: [{ move: RISE, parts: [{ fill: SCREEN }] }], parts: bold("M12 13V21") },
    ...bold("M8 21H16"),
    { move: RISE, parts: [{ line: SCREEN }, { fill: SCREEN, on: "filled", away: { scale: 0.6, origin: [12, 10] } }] },
]);

const SLATE = softBox(4, 3, 20, 21, 3.5);
const BAR = { line: "M10 17.5H14" };

export const tablet = icon("tablet", ["tablet", "pad", "device", "screen", "mobile"], [
    {
        move: { rotate: [0, -7, 5, -2, 0], duration: 650 },
        parts: [{ line: SLATE }, { ...BAR, on: "line" }, solid(SLATE, [BAR])],
    },
]);

const SHELL = softBox(5.5, 3, 18.5, 21, 6.5);
const WHEEL: Part = { line: "M12 7V10", move: { y: [0, 2, -0.5, 0], at: [0, 0.4, 0.75, 1], duration: 650 } };

export const mouse = icon("mouse", ["mouse", "computer", "pointer", "scroll", "click", "device"], [
    { on: "line", parts: [{ line: SHELL }, WHEEL] },
    solid(SHELL, [WHEEL]),
]);

const FINDERS = /* @__PURE__ */ [[3, 3], [14, 3], [3, 14]].map(([x, y]) => ({ box: softBox(x, y, x + 7, y + 7, 1.5), x: x + 3.5, y: y + 3.5 }));

const MODULES = /* @__PURE__ */ [[13, 13], [18.4, 13], [15.7, 15.7], [13, 18.4], [18.4, 18.4]].map(([x, y], i): Part => ({
    fill: softBox(x, y, x + 2.7, y + 2.7, 0.4),
    move: { opacity: [1, 0.15, 1], duration: 400, delay: [0, 120, 200, 280, 400][i] },
}));

export const qrCode = icon("qr-code", ["qr-code", "qr", "scan", "barcode", "code", "link"], [
    ...FINDERS.flatMap(({ box, x, y }): Part[] => [
        { line: box },
        { fill: circle(x, y, 1.25), on: "line" },
        solid(box, [{ fill: circle(x, y, 1.6) }], x, y),
    ]),
    ...MODULES,
]);

// The three git icons share the node and its radius.
/* @__NO_SIDE_EFFECTS__ */ const node = (x: number, y: number, delay?: number): Part => {
    const d = circle(x, y, 2.5);
    return {
        move: delay === undefined ? undefined : { scale: [1, 1.2, 1], origin: [x, y], duration: 400, delay },
        parts: [{ line: d }, { fill: d, on: "filled", away: { scale: 0.4, origin: [x, y] } }],
    };
};

export const gitBranch = icon("git-branch", ["git-branch", "branch", "fork", "version", "repository"], [
    node(6, 5.5),
    node(6, 18.5),
    ...bold("M6 8V16"),
    ...bold("M18 9.5A9 9 0 0 1 9 18.5H8.5", { draw: [0, 1], duration: 600 }),
    node(18, 7, 500),
]);

const COMMIT = circle(12, 12, 4.5);

export const gitCommit = icon("git-commit", ["git-commit", "commit", "version", "history", "node"], [
    {
        move: { scale: [1, 1.18, 0.96, 1], at: [0, 0.4, 0.75, 1], duration: 550 },
        parts: [{ line: COMMIT }, { fill: COMMIT, on: "filled", away: { scale: 0.4 } }],
    },
    ...bold("M3 12H7.5M16.5 12H21"),
]);

export const pullRequest = icon("pull-request", ["pull-request", "merge", "review", "git", "branch"], [
    node(6, 5.5),
    node(6, 18.5),
    ...bold("M6 8V16"),
    node(18, 18.5, 0),
    ...bold("M18 16V10A4 4 0 0 0 14 6H11.5", { draw: [0, 1], duration: 600 }),
    { move: { x: [0, -1.5, 0], duration: 400, delay: 550 }, parts: bold(soft([[14, 3.5], [11.5, 6, 0.6], [14, 8.5]], true)) },
]);

export const hash = icon("hash", ["hash", "number", "hashtag", "channel", "pound", "tag"], [
    ...bold("M10 3.5L8 20.5M16 3.5L14 20.5"),
    ...bold("M5 8.5H20", { x: [0, 1.5, 0], duration: 500 }),
    ...bold("M4 15.5H19", { x: [0, -1.5, 0], duration: 500 }),
]);

const AT = "M16 8V13.5A2.5 2.5 0 0 0 21 13.5V12A9 9 0 1 0 16.5 19.79";

export const atSign = icon("at-sign", ["at-sign", "at", "email", "mention", "address"], [
    ...bold(circle(12, 12, 4)),
    ...bold(AT, { draw: [0.45, 1], duration: 550 }),
]);

const FACE = softBox(4, 8, 20, 21, 4);
const SMILE = { line: "M9.5 16.75Q12 18.25 14.5 16.75" };
const EYES: Part[] = [{ fill: circle(8.75, 13, 1.5) }, { fill: circle(15.25, 13, 1.5) }];

export const robot = icon("robot", ["robot", "bot", "assistant", "machine", "android", "agent"], [
    { line: FACE },
    { on: "line", parts: [...EYES, SMILE] },
    solid(FACE, [...EYES, SMILE], 12, 14.5),
    {
        move: { rotate: [0, 18, -12, 5, 0], origin: [12, 8], duration: 750 },
        parts: [...bold("M12 8V4.5"), { fill: circle(12, 3.75, 1.75) }],
    },
]);

// One half, and the other is it mirrored.
/* @__NO_SIDE_EFFECTS__ */ const half = (side: number) => {
    const x = (n: number) => 12 + side * n, turn = side < 0 ? 0 : 1;
    const arc = (r: number, to: number, y: number) => `A${r} ${r} 0 0 ${turn} ${x(to)} ${y}`;
    return {
        rim: `M12 5.5${arc(3.1, 6, 6.5)}${arc(3.5, 8.5, 12)}${arc(3.5, 6.5, 17.75)}${arc(3.2, 0, 18.5)}`,
        folds: `M${x(6)} 6.5Q${x(5.75)} 9.25 ${x(3)} 9.5M${x(6.5)} 17.75Q${x(6.25)} 15 ${x(3.5)} 14.5`,
    };
};

const LEFT = /* @__PURE__ */ half(-1);
const RIGHT = /* @__PURE__ */ half(1);
const RIMS = /* @__PURE__ */ `${LEFT.rim}${RIGHT.rim}`;
const BODY = /* @__PURE__ */ `${LEFT.rim}z${RIGHT.rim}z`;

/* @__NO_SIDE_EFFECTS__ */ const think = (d: string, delay: number): Part => ({ line: d, move: { draw: [1, 0, 1], at: [0, 0.2, 1], duration: 700, delay } });

export const brain = icon("brain", ["brain", "mind", "think", "intelligence", "smart", "memory"], [
    { on: "line", parts: [{ line: RIMS }, { line: "M12 5.5V18.5" }, think(LEFT.folds, 0), think(RIGHT.folds, 200)] },
    {
        on: "filled",
        away: { scale: 0.5 },
        cut: [{ line: "M12 3V22", weight: 0.75 }, { ...think(LEFT.folds, 0), weight: 0.75 }, { ...think(RIGHT.folds, 200), weight: 0.75 }],
        parts: [{ fill: BODY }, { line: RIMS }],
    },
]);

const WAND = "M4 20L14 10";

// The sparks stand around the tip, the same on both sides of the wand.
const SPARKS = "M15 3V5M19 9H21M18.25 5.75L19.75 4.25M11.25 5.25L9.75 3.75M18.75 12.75L20.25 14.25";

export const magicWand = icon("magic-wand", ["magic-wand", "magic", "wand", "sparkle", "auto", "wizard"], [
    {
        move: { rotate: [0, -7, 4, 0], at: [0, 0.35, 0.7, 1], origin: [4, 20], duration: 600 },
        parts: [
            { line: WAND, weight: 1.25 },
            { line: WAND, weight: 1.75, on: "filled" },
            { move: { scale: [1, 0.7, 1.1, 1], at: [0, 0.3, 0.7, 1], origin: [15, 9], duration: 600, delay: 200 }, parts: [{ line: SPARKS }] },
        ],
    },
]);

const tech: IconDrawing[] = [
    wifi, battery, bluetooth, plug, monitor, tablet, mouse, qrCode, gitBranch, gitCommit, pullRequest, hash, atSign, robot, brain, magicWand,
];
export default tech;
