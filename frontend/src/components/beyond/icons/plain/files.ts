import type { IconDrawing, Part } from "../drawing";
import { bold, circle, PLAIN, soft, softBox } from "./style";

// Wide things 3 to 21 across and 5 to 19 down, frames 4 to 20, a page 5 to 19 across and 3 to 21 down.
// Corner radius 4, on pages and small parts 3 or 2. Dots have a radius of 2.

const FOLDER = soft([[3, 5, 4], [9, 5, 2.5], [12, 8, 2.5], [21, 8, 4], [21, 19, 4], [3, 19, 4]]);

export const folder: IconDrawing = {
    name: "folder",
    style: PLAIN,
    words: ["directory", "files", "project", "open"],
    parts: [
        {
            move: { y: [0, -1.5, 0], at: [0, 0.45, 1], duration: 500 },
            parts: [{ line: FOLDER }, { on: "filled", away: { scale: 0.6 }, cut: [{ line: "M6 11H18" }], parts: [{ fill: FOLDER }] }],
        },
    ],
};

const PAGE = soft([[5, 3, 3], [13, 3, 2], [19, 9, 2], [19, 21, 3], [5, 21, 3]]);

const PAGE_FOLD = { line: soft([[13, 3.3], [13, 9, 2], [18.7, 9]], true) };

const TEXT: Part[] = [
    { line: "M9 13H15", move: { draw: [0, 1], duration: 350 } },
    { line: "M9 17H13", move: { draw: [0, 1], duration: 300, delay: 250 } },
];

export const file: IconDrawing = {
    name: "file",
    style: PLAIN,
    words: ["document", "page", "text", "paper", "note"],
    parts: [
        { line: PAGE },
        { on: "line", parts: [PAGE_FOLD, ...TEXT] },
        { on: "filled", away: { scale: 0.6 }, cut: [{ line: soft([[13, 5], [13, 9, 2], [17, 9]], true) }, ...TEXT], parts: [{ fill: PAGE }] },
    ],
};

const FRAME = softBox(4, 4, 20, 20, 4);

const VIEW: Part[] = [
    { line: soft([[7.2, 19.8], [15, 12, 2], [19.8, 16.8]], true) },
    { fill: circle(9, 9, 2), move: { y: [0, 3, 0], at: [0, 0.4, 1], duration: 650 } },
];

export const image: IconDrawing = {
    name: "image",
    style: PLAIN,
    words: ["picture", "photo", "gallery", "landscape"],
    parts: [
        { line: FRAME },
        { on: "line", parts: VIEW },
        { on: "filled", away: { scale: 0.6 }, cut: VIEW, parts: [{ fill: FRAME }] },
    ],
};

const CAMERA = soft([[3, 7, 3], [8, 7, 1], [9.5, 4, 1.5], [14.5, 4, 1.5], [16, 7, 1], [21, 7, 3], [21, 20, 4], [3, 20, 4]]);

const LENS = { line: circle(12, 13, 3.5), move: { scale: [1, 0.7, 1], at: [0, 0.4, 1], origin: [12, 13] as [number, number], duration: 500 } };

export const camera: IconDrawing = {
    name: "camera",
    style: PLAIN,
    words: ["photo", "picture", "shoot", "lens", "snapshot"],
    parts: [
        { line: CAMERA },
        { ...LENS, on: "line" },
        { on: "filled", away: { scale: 0.6 }, cut: [LENS], parts: [{ fill: CAMERA }] },
    ],
};

const RECORDER = softBox(3, 6, 15, 18, 4);

const HOOD = soft([[12, 12.5], [21, 6.5, 1.5], [21, 17.5, 1.5], [12, 11.5]], true);

// Solid, a gap of 1.5 parts the front from the body.
const BODY = softBox(3, 6, 14, 18, 4);

const FRONT = soft([[17.5, 10.6, 0.6], [21, 7.6, 0.8], [21, 16.4, 0.8], [17.5, 13.4, 0.6]]);

const ZOOM = { x: [0, 1.5, 0], at: [0, 0.45, 1], duration: 600 };

export const video: IconDrawing = {
    name: "video",
    style: PLAIN,
    words: ["film", "record", "movie", "call", "camcorder", "videocam"],
    parts: [
        {
            // The front runs on into the body, so it stays joined as it zooms.
            on: "line",
            cut: [{ fill: RECORDER }],
            parts: [
                {
                    move: ZOOM,
                    parts: [{ line: HOOD }],
                },
            ],
        },
        { line: RECORDER, on: "line" },
        { on: "filled", away: { scale: 0.6, origin: [8.5, 12] }, parts: [{ fill: BODY }, { line: BODY }] },
        { on: "filled", away: { scale: 0.6, origin: [15, 12] }, parts: [{ move: ZOOM, parts: [{ fill: FRONT }, { line: FRONT }] }] },
    ],
};

const TRIANGLE = soft([[6, 1.5, 3], [23, 12, 3], [6, 22.5, 3]]);

export const play: IconDrawing = {
    name: "play",
    style: PLAIN,
    words: ["start", "run", "watch", "begin", "arrow"],
    parts: [
        {
            move: { x: [0, -1, 1.5, 0], at: [0, 0.25, 0.65, 1], duration: 500 },
            parts: [{ line: TRIANGLE }, { fill: TRIANGLE, on: "filled", away: { scale: 0.5, origin: [11, 12] } }],
        },
    ],
};

/* @__NO_SIDE_EFFECTS__ */ const bar = (x: number, by: number): Part => ({
    move: { x: [0, by, 0], at: [0, 0.4, 1], duration: 500 },
    parts: [{ line: softBox(x - 2, 4, x + 2, 20, 2) }, { fill: softBox(x - 2, 4, x + 2, 20, 2), on: "filled", away: { scale: 0.5, origin: [x, 12] } }],
});

export const pause: IconDrawing = {
    name: "pause",
    style: PLAIN,
    words: ["stop", "hold", "wait", "break"],
    parts: [bar(7, 1), bar(17, -1)],
};

// Download and upload share the tray, and the arrow is one arrow turned.
const TRAY = bold(soft([[3, 16], [3, 21, 4], [21, 21, 4], [21, 16]], true));

/* @__NO_SIDE_EFFECTS__ */ const arrow = (down: boolean): Part => {
    const y = (n: number) => (down ? n : 18 - n);
    const by = down ? 1 : -1;
    return {
        move: { y: [0, 2 * by, 0], at: [0, 0.45, 1], duration: 550 },
        parts: [...bold(`M12 ${y(3)}V${y(14)}`), ...bold(soft([[7, y(10)], [12, y(15), 1], [17, y(10)]], true))],
    };
};

export const download: IconDrawing = {
    name: "download",
    style: PLAIN,
    words: ["save", "get", "import", "arrow down"],
    parts: [...TRAY, arrow(true)],
};

export const upload: IconDrawing = {
    name: "upload",
    style: PLAIN,
    words: ["send", "export", "publish", "arrow up"],
    parts: [...TRAY, arrow(false)],
};

const CLOUD = "M7 19A4 4 0 0 1 4.46 11.91A1.5 1.5 0 0 0 5 10.8A6 6 0 0 1 16.91 9.94A1.5 1.5 0 0 0 18.01 11.13A4 4 0 0 1 17 19z";

export const cloud: IconDrawing = {
    name: "cloud",
    style: PLAIN,
    words: ["weather", "sync", "storage", "online"],
    parts: [
        {
            move: { x: [0, 2, 0], at: [0, 0.45, 1], duration: 700 },
            parts: [{ line: CLOUD }, { on: "filled", away: { scale: 0.6, origin: [12, 14] }, cut: [{ line: "M8 11A3 3 0 0 1 11 8" }], parts: [{ fill: CLOUD }] }],
        },
    ],
};

/* @__NO_SIDE_EFFECTS__ */ const bracket = (left: boolean): Part => {
    const x = (n: number) => (left ? n : 24 - n);
    return { move: { x: [0, left ? -1.5 : 1.5, 0], at: [0, 0.4, 1], duration: 500 }, parts: bold(soft([[x(7), 8], [x(3), 12, 1], [x(7), 16]], true)) };
};

export const code: IconDrawing = {
    name: "code",
    style: PLAIN,
    words: ["developer", "programming", "source", "brackets", "html"],
    parts: [bracket(true), bracket(false), ...bold("M13.5 5L10.5 19")],
};

const BARS: Part[] = /* @__PURE__ */ [[8, 13], [12, 8], [16, 11]].map(([x, top], i) => ({ line: `M${x} 16V${top}`, move: { draw: [1, 0.3, 1], at: [0, 0.4, 1], duration: 500, delay: i * 70 } }));

export const chart: IconDrawing = {
    name: "chart",
    style: PLAIN,
    words: ["analytics", "statistics", "graph", "report", "bars"],
    parts: [
        { line: FRAME },
        { on: "line", parts: BARS },
        { on: "filled", away: { scale: 0.6 }, cut: BARS, parts: [{ fill: FRAME }] },
    ],
};

const files: IconDrawing[] = [folder, file, image, camera, video, play, pause, download, upload, cloud, code, chart];
export default files;
