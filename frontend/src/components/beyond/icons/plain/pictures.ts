import type { IconDrawing, Move, Part } from "../drawing";
import { bold, circle, PLAIN, soft, softBox } from "./style";

// Frames as the image icon: 4 to 20, wide 3 to 21 by 5 to 19, corner radius 4, small parts 3 or 2.

/* @__NO_SIDE_EFFECTS__ */ const solid = (d: string): Part[] => [{ fill: d }, { line: d }];

// A frame with a view in it: filled cuts the view out.
/* @__NO_SIDE_EFFECTS__ */ const framed = (frame: string, view: Part[]): Part[] => [
    { line: frame },
    { on: "line", parts: view },
    { on: "filled", away: { scale: 0.6 }, cut: view, parts: [{ fill: frame }] },
];

const FRAME = softBox(4, 4, 20, 20, 4);

const THUMB = softBox(3, 6, 12, 18, 2.5);

const THUMB_VIEW: Part[] = [{ fill: circle(6.25, 9.5, 1.25) }, { line: soft([[4.5, 17.3], [8.5, 13, 1], [12, 16.5]], true) }];

const LINES: Part[] = /* @__PURE__ */ ["M16 8H21", "M16 12H21", "M16 16H19"].flatMap((d, i) => bold(d, { draw: [0, 1], duration: 350, delay: i * 140 }));

export const imageText: IconDrawing = {
    name: "image-text",
    style: PLAIN,
    words: ["art", "track", "picture", "caption", "article", "media"],
    parts: [...framed(THUMB, THUMB_VIEW), ...LINES],
};

const SUN = circle(9, 9, 2);

const HILL = soft([[7.2, 19.8], [15, 12, 2], [19.8, 16.8]], true);

const OPEN = "M12 4H8A4 4 0 0 0 4 8V16A4 4 0 0 0 8 20H16A4 4 0 0 0 20 16V12";

export const imageAdd: IconDrawing = {
    name: "image-add",
    style: PLAIN,
    words: ["add", "photo", "alternate", "picture", "upload", "insert"],
    parts: [
        { line: OPEN },
        { on: "line", parts: [{ fill: SUN }, { line: HILL }] },
        { on: "filled", away: { scale: 0.6 }, cut: [{ fill: SUN }, { line: HILL }, { fill: circle(18.5, 5.5, 6) }], parts: [{ fill: FRAME }] },
        ...["M15.5 5.5H21.5", "M18.5 2.5V8.5"].flatMap((d) => bold(d, { rotate: [0, 90], origin: [18.5, 5.5], duration: 500 })),
    ],
};

const PHOTO = softBox(7, 3, 21, 17, 3);

const PHOTO_VIEW: Part[] = [{ fill: circle(11.5, 7.5, 1.75) }, { line: soft([[9.5, 16.8], [16, 10.5, 1.5], [20.8, 15.3]], true) }];

export const images: IconDrawing = {
    name: "images",
    style: PLAIN,
    words: ["photo", "library", "gallery", "pictures", "collection"],
    parts: [
        ...bold("M3 8V17A4 4 0 0 0 7 21H16"),
        { move: { x: [0, 1, 0], y: [0, -1, 0], at: [0, 0.45, 1], duration: 550 }, parts: framed(PHOTO, PHOTO_VIEW) },
    ],
};

const WIDE_VIEW = "M3 6Q3 3.8 5.2 4.6Q12 7.4 18.8 4.6Q21 3.8 21 6V18Q21 20.2 18.8 19.4Q12 16.6 5.2 19.4Q3 20.2 3 18z";

const PAN: Part[] = [
    { fill: circle(8.25, 10.25, 1.6), move: { x: [0, 2.5, 0], at: [0, 0.5, 1], duration: 750 } },
    { line: soft([[7.5, 17.9], [14.5, 11.5, 1.5], [20, 16.5]], true) },
];

export const panorama: IconDrawing = {
    name: "panorama",
    style: PLAIN,
    words: ["panorama", "wide", "view", "photo", "scenery"],
    parts: framed(WIDE_VIEW, PAN),
};

const WIDE = softBox(3, 4, 21, 20, 4);

const RANGE: Part[] = [
    { fill: circle(15.75, 8.75, 1.9), move: { y: [0, 2.5, 0], at: [0, 0.45, 1], duration: 700 } },
    { line: soft([[4, 18.5], [9, 11.5, 1.5], [13, 16.5, 0.8], [15.5, 14, 1], [20.5, 18.5]], true) },
];

export const landscape: IconDrawing = {
    name: "landscape",
    style: PLAIN,
    words: ["mountains", "scenery", "nature", "outdoors", "orientation"],
    parts: framed(WIDE, RANGE),
};

// A sheet with a pattern, its lower right corner coming off the wall.
const SHEET = soft([[4, 4, 3.5], [20, 4, 3.5], [20, 13.5, 1], [13.5, 20, 1], [4, 20, 3.5]]);

const CURL = soft([[19.5, 14], [14, 14, 2.5], [14, 19.5]], true);

const PRINT: Part[] = /* @__PURE__ */ [[8.75, 8.75], [15, 8.75], [8.75, 15]].map(([x, y], i) => ({
    fill: soft([[x, y - 2, 0.5], [x + 2, y, 0.5], [x, y + 2, 0.5], [x - 2, y, 0.5]]),
    move: { scale: [1, 1.3, 1], origin: [x, y], duration: 400, delay: i * 120 },
}));

export const wallpaper: IconDrawing = {
    name: "wallpaper",
    style: PLAIN,
    words: ["wallpaper", "background", "backdrop", "pattern", "decor"],
    parts: [
        { line: SHEET },
        { on: "line", parts: [{ line: CURL }, { parts: PRINT }] },
        { on: "filled", away: { scale: 0.6 }, cut: [{ line: CURL, weight: 0.75 }, { parts: PRINT }], parts: [{ fill: SHEET }] },
    ],
};

const CLAP: Move = { rotate: [0, -10, 0, -3, 0], at: [0, 0.4, 0.65, 0.82, 1], origin: [3, 10], duration: 650 };

const STICK = softBox(3, 4, 21, 10, 1.5);

const STICK_DOWN = softBox(3, 4, 21, 8, 1.5);

const STRIPES = "M8.5 4L11.5 10M14.5 4L17.5 10";

const BOARD = soft([[3, 10], [21, 10], [21, 20, 3], [3, 20, 3]]);

const BOARD_LOW = soft([[3, 11.5, 0.8], [21, 11.5, 0.8], [21, 20, 3], [3, 20, 3]]);

export const movie: IconDrawing = {
    name: "movie",
    style: PLAIN,
    words: ["film", "clapperboard", "cinema", "video", "scene"],
    parts: [
        { line: BOARD, on: "line" },
        { on: "line", move: CLAP, parts: [{ line: STICK }, { line: STRIPES }] },
        { on: "filled", away: { scale: 0.6, origin: [12, 16] }, parts: solid(BOARD_LOW) },
        { on: "filled", away: { scale: 0.6, origin: [12, 6] }, parts: [{ move: CLAP, cut: [{ line: "M8.5 3L11.5 9M14.5 3L17.5 9" }], parts: solid(STICK_DOWN) }] },
    ],
};

const SCREEN = softBox(3, 5, 21, 19, 4);

const LETTERS: Part[] = /* @__PURE__ */ ["M10.5 10.25A2.5 2.5 0 1 0 10.5 13.75", "M17.5 10.25A2.5 2.5 0 1 0 17.5 13.75"].map((line, i) => ({ line, move: { draw: [0, 1], duration: 400, delay: i * 250 } }));

export const closedCaption: IconDrawing = {
    name: "closed-caption",
    style: PLAIN,
    words: ["closed", "caption", "captions", "cc", "video", "accessibility"],
    parts: framed(SCREEN, LETTERS),
};

const SPOKEN: Part[] = /* @__PURE__ */ ["M7 11.5H9", "M12.5 11.5H17", "M7 15H12", "M15.5 15H17"].map((line, i) => ({ line, move: { draw: [0, 1], duration: 250, delay: i * 140 } }));

export const subtitles: IconDrawing = {
    name: "subtitles",
    style: PLAIN,
    words: ["subtitles", "captions", "text", "video", "translation"],
    parts: framed(SCREEN, SPOKEN),
};

const RING = circle(12, 12, 9);

const BARS: Part[] = /* @__PURE__ */ [10, 14].map((x, i) => ({ line: `M${x} 9V15`, move: { x: [0, i ? -0.5 : 0.5, 0], at: [0, 0.4, 1], duration: 500 } }));

export const pauseCircle: IconDrawing = {
    name: "pause-circle",
    style: PLAIN,
    words: ["pause", "circle", "hold", "wait", "video"],
    parts: framed(RING, BARS),
};

// The triangle of the play icon, `h` high before its corners are rounded, its weight on (x, y).
/* @__NO_SIDE_EFFECTS__ */ const playHead = (x: number, y: number, h: number) => {
    const k = h / 21;
    const at = (px: number, py: number): [number, number, number] => [x + (px - 13) * k, y + (py - 12) * k, 2.4 * k];
    return soft([at(6, 1.5), at(23, 12), at(6, 22.5)]);
};

const NUDGE: Move = { x: [0, -0.8, 1.2, 0], at: [0, 0.25, 0.65, 1], duration: 500 };

export const playCircle: IconDrawing = {
    name: "play-circle",
    style: PLAIN,
    words: ["play", "circle", "start", "watch", "video"],
    parts: framed(RING, [{ fill: playHead(12, 12, 11), move: NUDGE }]),
};

// Dots along the left half, bigger when filled.
const TRAIL: Part = {
    move: { rotate: [0, 360], duration: 800 },
    parts: [
        ...bold("M12 3A9 9 0 0 1 12 21"),
        ...[210, 240, 270, 300, 330].flatMap((deg): Part[] => {
            const a = (deg * Math.PI) / 180;
            const [x, y] = [Math.round((12 + 9 * Math.sin(a)) * 100) / 100, Math.round((12 - 9 * Math.cos(a)) * 100) / 100];
            return [{ fill: circle(x, y, 1.15) }, { fill: circle(x, y, 1.5), on: "filled", away: { scale: 0.6, origin: [x, y] } }];
        }),
    ],
};

export const slowMotion: IconDrawing = {
    name: "slow-motion",
    style: PLAIN,
    words: ["slow", "motion", "video", "speed", "playback"],
    parts: [
        TRAIL,
        { fill: playHead(12, 12, 10), on: "line" },
        { fill: playHead(12, 12, 13), on: "filled", away: { scale: 0.7 } },
    ],
};

const INNER: [number, number][] = [[8.75, 8.75], [15.25, 8.75], [15.25, 15.25], [8.75, 15.25]];

const OUTER: [number, number][] = [[8.75, 3], [15.25, 3], [21, 8.75], [21, 15.25], [15.25, 21], [8.75, 21], [3, 15.25], [3, 8.75]];

/* @__NO_SIDE_EFFECTS__ */ const dots = (at: [number, number][], r: number, more: number, move?: (i: number) => Move): Part[] =>
    at.map(([x, y], i) => ({ move: move && { ...move(i), origin: [x, y] }, parts: [{ fill: circle(x, y, r) }, { fill: circle(x, y, r + more), on: "filled", away: { scale: 0.6, origin: [x, y] } }] }));

const GRID: Part[] = [...dots(INNER, 2.15, 0.5, (i) => ({ scale: [1, 0.7, 1], duration: 450, delay: i * 80 })), ...dots(OUTER, 1.25, 0.3)];

export const blurOn: IconDrawing = {
    name: "blur-on",
    style: PLAIN,
    words: ["blur", "on", "soft", "dots", "effect"],
    parts: GRID,
};

const STRIKE: Move = { x: [0, 1.2, 0], y: [0, 1.2, 0], duration: 500 };

// Three dots above the slash, mirrored below it.
const SHARP: Part[] = /* @__PURE__ */ ([[11.5, 4, 1.4], [16.75, 7.25, 2.15], [20, 12.5, 1.4]] as [number, number, number][]).flatMap(([x, y, r]) => [
    ...dots([[x, y]], r, 0.4),
    ...dots([[y, x]], r, 0.4),
]);

export const blurOff: IconDrawing = {
    name: "blur-off",
    style: PLAIN,
    words: ["blur", "off", "sharp", "dots", "disable"],
    parts: [...SHARP, { line: "M4 4L20 20", move: STRIKE }],
};

const HALF = "M12 7A5 5 0 0 1 12 17z";

export const contrast: IconDrawing = {
    name: "contrast",
    style: PLAIN,
    words: ["light", "dark", "theme", "half", "circle", "adjust"],
    parts: [
        {
            move: { rotate: [0, 360], duration: 700 },
            parts: [
                { line: RING },
                { on: "line", parts: solid(HALF) },
                { on: "filled", away: { scale: 0.6 }, cut: [{ fill: "M11.5 6A6 6 0 0 0 11.5 18z" }], parts: [{ fill: RING }] },
            ],
        },
    ],
};

const LEFT_HALF = "M12 3A9 9 0 0 0 12 21z";

const TONES: Part[] = /* @__PURE__ */ ["M15.5 8.5H16.5", "M15.5 12H17.5", "M15.5 15.5H16.5"].map((line, i) => ({ line, move: { draw: [0, 1], duration: 350, delay: i * 130 } }));

export const tonality: IconDrawing = {
    name: "tonality",
    style: PLAIN,
    words: ["tone", "shade", "filter", "half", "stripes"],
    parts: [{ line: RING }, { line: "M12 3V21" }, ...TONES, { fill: LEFT_HALF, on: "filled", away: { scale: 0.5, origin: [3, 12] } }],
};

// The fill thins out upwards: a solid part, then bands that get thinner and further apart.
/* @__NO_SIDE_EFFECTS__ */ const fading = (delay: number): Move => ({ opacity: [1, 0.25, 1], duration: 450, delay });

const BANDS: Part[] = [
    { fill: soft([[4, 13.5], [20, 13.5], [20, 20, 4], [4, 20, 4]]) },
    { line: "M4 10.6H20", weight: 1.1, move: fading(0) },
    { line: "M4 7.4H20", weight: 0.55, move: fading(130) },
];

const SOLID_BANDS: Part[] = [
    ...solid(soft([[4, 14, 0.5], [20, 14, 0.5], [20, 20, 3], [4, 20, 3]])),
    { move: fading(0), parts: solid(softBox(4, 9, 20, 10, 0.5)) },
    { move: fading(130), parts: [{ line: "M5 4H19" }] },
];

export const gradient: IconDrawing = {
    name: "gradient",
    style: PLAIN,
    words: ["fade", "blend", "color", "dither", "fill"],
    parts: [
        { on: "line", parts: [{ line: FRAME }, ...BANDS] },
        { on: "filled", away: { scale: 0.6 }, parts: SOLID_BANDS },
    ],
};

// Points on the slant: u goes up from the tip at (x, y), v across.
/* @__NO_SIDE_EFFECTS__ */ const slant = (x: number, y: number) => (u: number, v: number, r = 0): [number, number, number] => [x + 0.7071 * (u + v), y - 0.7071 * (u - v), r];

const drop = slant(3.5, 20.5);

const TUBE = soft([drop(14, -2.6), drop(4, -2.6, 2), drop(0, 0, 0.8), drop(4, 2.6, 2), drop(14, 2.6)], true);

const BULB = soft([drop(14, -3, 1), drop(22.5, -3, 3), drop(22.5, 3, 3), drop(14, 3, 1)]);

const COLLAR = soft([drop(14, -4.8), drop(14, 4.8)], true);

const LIQUID = soft([drop(7, -2.6), drop(4, -2.6, 2), drop(0, 0, 0.8), drop(4, 2.6, 2), drop(7, 2.6)]);

export const colorize: IconDrawing = {
    name: "colorize",
    style: PLAIN,
    words: ["colorize", "eyedropper", "pipette", "pick", "color", "sample"],
    parts: [
        {
            move: { x: [0, -1.2, 0.3, 0], y: [0, 1.2, -0.3, 0], at: [0, 0.4, 0.75, 1], duration: 600 },
            parts: [{ line: TUBE }, { line: COLLAR }, { line: BULB }, { on: "filled", away: { scale: 0.6 }, parts: [{ fill: BULB }, ...solid(LIQUID)] }],
        },
    ],
};

const PAIL = soft([[9.5, 4, 2], [17.5, 12, 1.5], [10, 19.5, 2.5], [2.5, 12, 2.5]]);

const PAINT = soft([[3, 12, 0.5], [17, 12, 0.5], [10, 19, 2.5]]);

const DRIP = "M19.75 14.5C21 16.2 21.75 17.4 21.75 18.75A2 2 0 0 1 17.75 18.75C17.75 17.4 18.5 16.2 19.75 14.5z";

export const paintBucket: IconDrawing = {
    name: "paint-bucket",
    style: PLAIN,
    words: ["format", "color", "fill", "paint", "bucket", "pour"],
    parts: [
        { line: PAIL },
        { line: "M9.5 4.5L7 2" },
        { on: "line", parts: solid(PAINT) },
        { on: "filled", away: { scale: 0.6, origin: [10, 12] }, cut: [{ line: "M5.5 11H14.5" }], parts: [{ fill: PAIL }] },
        { move: { y: [0, 1.5, 0], at: [0, 0.55, 1], duration: 600 }, parts: [{ fill: DRIP }] },
    ],
};

const BOARD_ROUND = "M12 3C7 3 3 7 3 12S7 21 12 21C13.8 21 14.5 19.8 14 18.5C13.3 16.8 14.3 15 16.2 15H18C19.8 15 21 13.8 21 12C21 7 17 3 12 3z";

const BLOBS: Part[] = /* @__PURE__ */ ([[7.5, 13], [8.5, 8.5], [13, 7], [16.75, 10]] as [number, number][]).map(([x, y]) => ({ fill: circle(x, y, 1.4) }));

export const palette: IconDrawing = {
    name: "palette",
    style: PLAIN,
    words: ["palette", "color", "paint", "art", "theme"],
    parts: [{ move: { rotate: [0, -12, 7, 0], at: [0, 0.35, 0.7, 1], duration: 650 }, parts: framed(BOARD_ROUND, BLOBS) }],
};

const pen = slant(3, 19);

const BARREL = soft([pen(7, -3.5, 1.5), pen(20.5, -3.5, 2), pen(20.5, 3.5, 2), pen(7, 3.5, 1.5)]);

const NIB = soft([pen(7, -2, 0.3), pen(3.5, -2, 0.8), pen(1.5, 2, 0.8), pen(7, 2, 0.3)]);

// Filled, a seam parts the tip from the body.
const SEAM = soft([pen(8, -6), pen(8, 6)], true);

export const highlighter: IconDrawing = {
    name: "highlighter",
    style: PLAIN,
    words: ["ink", "highlighter", "marker", "pen", "annotate"],
    parts: [
        {
            move: { x: [0, -1.5, 1.5, 0], at: [0, 0.25, 0.7, 1], duration: 700 },
            parts: [
                { on: "line", parts: [{ line: BARREL }, ...solid(NIB)] },
                { on: "filled", away: { scale: 0.6 }, cut: [{ line: SEAM, weight: 0.8 }], parts: [...solid(BARREL), ...solid(NIB)] },
            ],
        },
        ...bold("M11 21H21", { draw: [1, 0.1, 1, 1], at: [0, 0.25, 0.7, 1], duration: 700 }),
    ],
};

/* @__NO_SIDE_EFFECTS__ */ const onRing = (deg: number, r = 9) => {
    const a = (deg * Math.PI) / 180;
    return `${Math.round((12 + r * Math.sin(a)) * 100) / 100} ${Math.round((12 - r * Math.cos(a)) * 100) / 100}`;
};

const DASHES = /* @__PURE__ */ [0, 45, 90, 135, 180, 225, 270, 315].map((deg) => `M${onRing(deg - 11)}A9 9 0 0 1 ${onRing(deg + 11)}`).join("");

export const filterTiltShift: IconDrawing = {
    name: "filter-tilt-shift",
    style: PLAIN,
    words: ["filter", "tilt", "shift", "miniature", "focus", "blur"],
    parts: [
        { move: { rotate: [0, 90], duration: 700 }, parts: [{ line: DASHES }, { line: DASHES, weight: 1.25, on: "filled" }] },
        { fill: circle(12, 12, 3) },
        { fill: circle(12, 12, 5), on: "filled", away: { scale: 0.6 } },
    ],
};

const LONG = "M12 6V2.5M18 12H21.5M12 18V21.5M6 12H2.5";

const SHORT = "M16.6 7.4L17.3 6.7M16.6 16.6L17.3 17.3M7.4 16.6L6.7 17.3M7.4 7.4L6.7 6.7";

export const flare: IconDrawing = {
    name: "flare",
    style: PLAIN,
    words: ["shine", "burst", "light", "glare", "star", "rays"],
    parts: [
        { move: { scale: [1, 1.1, 1], duration: 600 }, parts: [...bold(LONG), ...bold(SHORT)] },
        { fill: circle(12, 12, 2.25), on: "line" },
        { fill: circle(12, 12, 3.5), on: "filled", away: { scale: 0.5 } },
    ],
};

const CORNERS: [string, number, number][] = [
    ["M4 8.5V7.5A3.5 3.5 0 0 1 7.5 4H8.5", 1, 1],
    ["M15.5 4H16.5A3.5 3.5 0 0 1 20 7.5V8.5", -1, 1],
    ["M20 15.5V16.5A3.5 3.5 0 0 1 16.5 20H15.5", -1, -1],
    ["M8.5 20H7.5A3.5 3.5 0 0 1 4 16.5V15.5", 1, -1],
];

export const focus: IconDrawing = {
    name: "focus",
    style: PLAIN,
    words: ["center", "focus", "strong", "target", "scan", "aim"],
    parts: [
        ...CORNERS.flatMap(([d, x, y]) => bold(d, { x: [0, x, 0], y: [0, y, 0], at: [0, 0.45, 1], duration: 550 })),
        { fill: circle(12, 12, 3) },
        { fill: circle(12, 12, 4), on: "filled", away: { scale: 0.6 } },
    ],
};

const MOULD = softBox(3, 7, 21, 21, 3);

const WINDOW = softBox(7.5, 11, 16.5, 17, 1);

export const frame: IconDrawing = {
    name: "frame",
    style: PLAIN,
    words: ["filter", "frames", "picture", "border", "hanging", "portrait"],
    parts: [
        {
            move: { rotate: [0, -6, 4, -2, 0], origin: [12, 3], duration: 750 },
            parts: [
                { line: soft([[8, 7], [12, 3, 1.2], [16, 7]], true) },
                { line: MOULD },
                { line: WINDOW, on: "line" },
                { on: "filled", away: { scale: 0.6, origin: [12, 14] }, cut: [{ fill: WINDOW }], parts: [{ fill: MOULD }] },
            ],
        },
    ],
};

const BEND = "M4 4H11A9 9 0 0 1 20 13V20";

const TRACE: Move = { draw: [0, 1], duration: 550 };

/* @__NO_SIDE_EFFECTS__ */ const sides = (r: number): Part[] => [[4, 9.33], [4, 14.67], [4, 20], [9.33, 20], [14.67, 20]].map(([x, y]) => ({ fill: circle(x, y, r) }));

export const roundedCorner: IconDrawing = {
    name: "rounded-corner",
    style: PLAIN,
    words: ["rounded", "corner", "radius", "border", "shape"],
    parts: [
        { line: BEND, move: TRACE },
        { on: "line", parts: sides(1.15) },
        { on: "filled", parts: [{ line: BEND, weight: 1.75, move: TRACE }, { parts: sides(1.7) }] },
    ],
};

const UPPER = softBox(3, 3, 15, 15, 2);

const LOWER = softBox(9, 9, 21, 21, 2);

// What the front square covers of the back one, with a gap.
const COVER = softBox(7, 7, 23, 23, 3);

const UPPER_DASHES = "M3 6V5A2 2 0 0 1 5 3H6M12 3H13A2 2 0 0 1 15 5V6M6 15H5A2 2 0 0 1 3 13V12";

const LOWER_DASHES = "M9 12V11A2 2 0 0 1 11 9H12M18 9H19A2 2 0 0 1 21 11V12M21 18V19A2 2 0 0 1 19 21H18M12 21H11A2 2 0 0 1 9 19V18";

const BACKWARD: Move = { x: [0, -1, 0], y: [0, -1, 0], at: [0, 0.45, 1], duration: 550 };

export const flipToBack: IconDrawing = {
    name: "flip-to-back",
    style: PLAIN,
    words: ["flip", "to", "back", "send", "behind", "order"],
    parts: [
        { cut: [{ fill: COVER }], parts: [{ move: BACKWARD, parts: [{ line: UPPER }, { fill: UPPER, on: "filled", away: { scale: 0.6, origin: [9, 9] } }] }] },
        ...bold(LOWER_DASHES),
    ],
};

const FORWARD: Move = { x: [0, 1, 0], y: [0, 1, 0], at: [0, 0.45, 1], duration: 550 };

export const flipToFront: IconDrawing = {
    name: "flip-to-front",
    style: PLAIN,
    words: ["flip", "to", "front", "bring", "forward", "order"],
    parts: [
        { cut: [{ fill: COVER }], parts: bold(UPPER_DASHES) },
        { move: FORWARD, parts: [{ line: LOWER }, { fill: LOWER, on: "filled", away: { scale: 0.6, origin: [15, 15] } }] },
    ],
};

const PLATE = soft([[12, 3, 1.5], [21, 8, 1.2], [12, 13, 1.5], [3, 8, 1.2]]);

/* @__NO_SIDE_EFFECTS__ */ const lift = (by: number): Move => ({ y: [0, -by, 0], at: [0, 0.45, 1], duration: 550 });

export const layers: IconDrawing = {
    name: "layers",
    style: PLAIN,
    words: ["layers", "stacks", "levels", "sheets", "arrange"],
    parts: [
        { move: lift(1.5), parts: [{ line: PLATE }, { fill: PLATE, on: "filled", away: { scale: 0.5, origin: [12, 8] } }] },
        ...bold(soft([[3, 12], [12, 17, 1.5], [21, 12]], true), lift(0.75)),
        ...bold(soft([[3, 16], [12, 21, 1.5], [21, 16]], true)),
    ],
};

const HEXAGON = soft([[12, 2.5, 2], [20.5, 7.25, 1.5], [20.5, 16.75, 1.5], [12, 21.5, 2], [3.5, 16.75, 1.5], [3.5, 7.25, 1.5]]);

const EDGES: Part[] = [{ line: "M4 7.5L12 12L20 7.5M12 12V21" }];

export const cube: IconDrawing = {
    name: "cube",
    style: PLAIN,
    words: ["view", "in", "ar", "3d", "box", "model"],
    parts: [{ move: { y: [0, -1.2, 0.4, 0], at: [0, 0.4, 0.75, 1], duration: 600 }, parts: framed(HEXAGON, EDGES) }],
};

/* @__NO_SIDE_EFFECTS__ */ const tip = (u: number, v: number, r: number): [number, number, number] => [12 + 0.7071 * (u + v), 12 + 0.7071 * (u - v), r];

const HANDSET = soft([tip(-5.75, -3.1, 1.8), tip(5.75, -3.1, 1.8), tip(5.75, 3.1, 1.8), tip(-5.75, 3.1, 1.8)]);

const SPEAKER: Part[] = [{ line: soft([tip(2.75, -0.6, 0), tip(2.75, 0.6, 0)], true) }];

const SWEEP = `M14.5 2.75A7.5 7.5 0 0 1 21.25 9.5${soft([[18.9, 8], [21.25, 9.7, 0.5], [22, 6.9]], true)}`;

const SWEEP_BACK = `M9.5 21.25A7.5 7.5 0 0 1 2.75 14.5${soft([[5.1, 16], [2.75, 14.3, 0.5], [2, 17.1]], true)}`;

export const screenRotation: IconDrawing = {
    name: "screen-rotation",
    style: PLAIN,
    words: ["screen", "rotation", "rotate", "phone", "orientation", "turn"],
    parts: [{ move: { rotate: [0, 180], duration: 750 }, parts: framed(HANDSET, SPEAKER) }, ...bold(SWEEP), ...bold(SWEEP_BACK)],
};

const pictures: IconDrawing[] = [
    imageText, imageAdd, images, panorama, landscape, wallpaper, movie, closedCaption, subtitles, pauseCircle, playCircle, slowMotion,
    blurOn, blurOff, contrast, tonality, gradient, colorize, paintBucket, palette, highlighter, filterTiltShift, flare, focus,
    frame, roundedCorner, flipToBack, flipToFront, layers, cube, screenRotation,
];
export default pictures;
