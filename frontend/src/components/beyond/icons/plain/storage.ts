import type { IconDrawing, Move, Part } from "../drawing";
import { bold, circle, PLAIN, soft, softBox } from "./style";

const CLOUD = "M7 19A4 4 0 0 1 4.46 11.91A1.5 1.5 0 0 0 5 10.8A6 6 0 0 1 16.91 9.94A1.5 1.5 0 0 0 18.01 11.13A4 4 0 0 1 17 19z";

const FOLDER = soft([[3, 5, 4], [9, 5, 2.5], [12, 8, 2.5], [21, 8, 4], [21, 19, 4], [3, 19, 4]]);

const PAGE = soft([[5, 3, 3], [13, 3, 2], [19, 9, 2], [19, 21, 3], [5, 21, 3]]);

const PAGE_FOLD = { line: soft([[13, 3.3], [13, 9, 2], [18.7, 9]], true) };

// The strike keeps the upper right flush. The lower left stands off it, with round ends.
const UPPER = { fill: "M0 0L24 24H36V0z" };
const LOWER = { fill: "M0 0L24 24H0z" };

/* @__NO_SIDE_EFFECTS__ */ const struck = (name: string, words: string[], whole: string, rest: string): IconDrawing => ({
    name,
    style: PLAIN,
    words,
    parts: [
        { cut: [LOWER], parts: [{ line: whole }] },
        { line: rest },
        { on: "filled", away: { scale: 0.5 }, cut: [LOWER], parts: [{ fill: whole }] },
        { on: "filled", away: { scale: 0.5 }, cut: [UPPER], parts: [{ fill: `${rest}z` }, { line: `${rest}z` }] },
        { line: "M4 4L20 20", move: { x: [0, 1.5, 0], y: [0, 1.5, 0], duration: 500 } },
    ],
});

export const cloudOff = struck("cloud-off", ["cloud", "off", "offline", "disconnected", "no sync"], CLOUD, "M13.7 19H7A4 4 0 0 1 4.46 11.91A1.5 1.5 0 0 0 5 10.8");

/* @__NO_SIDE_EFFECTS__ */ const inside = (shape: string, sign: Part[]): Part[] => [
    { line: shape },
    { on: "line", parts: sign },
    { on: "filled", away: { scale: 0.6 }, cut: sign, parts: [{ fill: shape }] },
];

/* @__NO_SIDE_EFFECTS__ */ const framed = (name: string, words: string[], shape: string, sign: Part[]): IconDrawing => ({ name, style: PLAIN, words, parts: inside(shape, sign) });

const RISE: Move = { y: [0, -1.5, 0], at: [0, 0.45, 1], duration: 550 };

export const cloudUpload = framed("cloud-upload", ["cloud", "upload", "backup", "send", "sync"], CLOUD, [
    { move: RISE, parts: [{ line: "M12 16V11" }, { line: soft([[9.5, 13.5], [12, 11, 0.8], [14.5, 13.5]], true) }] },
]);

const COPY = softBox(10, 10, 21, 21, 3);

export const copyAll: IconDrawing = {
    name: "copy-all",
    style: PLAIN,
    words: ["copy", "all", "duplicate", "clone", "sheets"],
    parts: [
        { line: "M3 13.5V6A3 3 0 0 1 6 3H13.5" },
        { line: "M6.5 17V9.5A3 3 0 0 1 9.5 6.5H17" },
        { move: { x: [0, 1, 0], y: [0, 1, 0], duration: 500 }, parts: [{ line: COPY }, { fill: COPY, on: "filled", away: { scale: 0.6, origin: [15.5, 15.5] } }] },
    ],
};

const SHEET = softBox(11, 11, 21, 21, 2.5);
const BOARD = softBox(4, 4, 20, 20, 3);
const CLIP = softBox(9, 2.5, 15, 5.5, 1.2);
const DROP: Move = { y: [0, -1.5, 0.5, 0], at: [0, 0.4, 0.75, 1], duration: 600 };
const TEXT = { line: "M14 14.5H18M14 17.5H16" };

export const paste: IconDrawing = {
    name: "paste",
    style: PLAIN,
    words: ["paste", "content", "clipboard", "insert", "board"],
    parts: [
        { on: "line", parts: [{ line: "M8 20H7A3 3 0 0 1 4 17V7A3 3 0 0 1 7 4H9M15 4H17A3 3 0 0 1 20 7V8" }] },
        { line: CLIP },
        { fill: CLIP },
        {
            on: "filled",
            away: { scale: 0.6 },
            cut: [{ line: CLIP, weight: 2 }, { fill: CLIP }, { move: DROP, parts: [{ fill: SHEET }, { line: SHEET, weight: 2.75 }] }],
            parts: [{ fill: BOARD }, { line: BOARD }],
        },
        { on: "line", move: DROP, parts: [{ line: SHEET }, TEXT] },
        { on: "filled", away: { scale: 0.6, origin: [16, 16] }, parts: [{ move: DROP, parts: [{ cut: [TEXT], parts: [{ fill: SHEET }, { line: SHEET }] }] }] },
    ],
};

export const folderAdd = framed("folder-add", ["folder", "add", "create", "new", "directory"], FOLDER, [
    { move: { rotate: [0, 90], origin: [12, 13.5], duration: 500 }, parts: [{ line: "M9 13.5H15" }, { line: "M12 10.5V16.5" }] },
]);

export const folderMove = framed("folder-move", ["folder", "move", "drive", "file", "transfer"], FOLDER, [
    { move: { x: [0, 1.5, 0], at: [0, 0.45, 1], duration: 550 }, parts: [{ line: "M8 13.5H15" }, { line: soft([[12.5, 11], [15, 13.5, 0.8], [12.5, 16]], true) }] },
]);

export const folderRemove = framed("folder-remove", ["folder", "remove", "delete", "directory", "discard"], FOLDER, [
    { line: "M9 13.5H15", move: { x: [0, 1.2, 0], draw: [1, 0.6, 1], duration: 500 } },
]);

// A longer tab than the other folders, so it still reads beside the strike.
const LONG_TAB = soft([[3, 5, 3], [11.5, 5, 2], [14.5, 8, 2], [21, 8, 4], [21, 19, 4], [3, 19, 4]]);

export const folderOff = struck("folder-off", ["folder", "off", "disabled", "unavailable", "directory"], LONG_TAB, "M13.7 19H7A4 4 0 0 1 3 15V9A4 4 0 0 1 3.05 8.35");

// Back and front share the lower left corner.
const BACK = soft([[6, 19], [3, 19, 2], [3, 4, 3], [9, 4, 2], [11.5, 6.5, 2], [19, 6.5, 3], [19, 11]], true);
const FRONT = soft([[7, 11, 2], [22, 11, 1.5], [18.5, 19, 2.5], [3, 19, 2], [3, 16.5, 1]]);
const SWING: Move = { rotate: [0, 6, -1.5, 0], at: [0, 0.4, 0.75, 1], origin: [3, 19], duration: 650 };
const BEHIND = `${BACK}z`;

export const folderOpen: IconDrawing = {
    name: "folder-open",
    style: PLAIN,
    words: ["folder", "open", "directory", "browse", "files"],
    parts: [
        { line: BACK },
        { on: "line", move: SWING, parts: [{ line: FRONT }] },
        { on: "filled", away: { scale: 0.6, origin: [3, 19] }, cut: [{ move: SWING, parts: [{ fill: FRONT }, { line: FRONT, weight: 2.5 }] }], parts: [{ fill: BEHIND }, { line: BEHIND }] },
        { on: "filled", away: { scale: 0.6, origin: [3, 19] }, parts: [{ move: SWING, parts: [{ fill: FRONT }, { line: FRONT }] }] },
    ],
};

const DRUM = "M4 6.5A8 3.5 0 0 1 20 6.5V17.5A8 3.5 0 0 1 4 17.5z";
const DISCS: Part[] = [{ line: "M4 6.5A8 3.5 0 0 0 20 6.5", move: { y: [0, 1.25, 0], duration: 450 } }, { line: "M8 14.5V15.5", move: { y: [0, 1.25, 0], duration: 450, delay: 130 } }];

export const database = framed("database", ["database", "data", "storage", "server", "records"], DRUM, DISCS);

const RACKS = /* @__PURE__ */ [3, 14].map((top, i) => {
    const light: Part = { fill: circle(7.5, top + 3.5, 1.25), move: { opacity: [1, 0.1, 1], duration: 450, delay: i * 180 } };
    const slot: Part = { line: `M13 ${top + 3.5}H17` };
    return { box: softBox(3, top, 21, top + 7, 2.5), sign: [light, slot] };
});

export const server: IconDrawing = {
    name: "server",
    style: PLAIN,
    words: ["server", "dns", "rack", "hosting", "network"],
    parts: RACKS.flatMap(({ box, sign }, i): Part[] => [
        { line: box },
        { on: "line", parts: sign },
        { on: "filled", away: { scale: 0.6, origin: [12, 6.5 + i * 11] }, cut: sign, parts: [{ fill: box }] },
    ]),
};

const CAN = soft([[4.5, 8], [4.5, 20, 3], [12.5, 20, 3], [12.5, 8]], true);
const GRIP = soft([[6, 8], [6, 4, 1.5], [11, 4, 1.5], [11, 8]], true);

export const trashSweep: IconDrawing = {
    name: "trash-sweep",
    style: PLAIN,
    words: ["trash", "sweep", "delete", "clear", "clean up"],
    parts: [
        { line: CAN },
        { fill: `${CAN}z`, on: "filled", away: { scale: 0.5, origin: [8.5, 20] } },
        { line: "M3 8H14" },
        { line: GRIP },
        ...[[9, 21], [13.5, 20], [18, 19]].flatMap(([y, end], i) => bold(`M17 ${y}H${end}`, { x: [0, 1.5, 0], duration: 450, delay: i * 90 })),
    ],
};

const NIB = soft([[11.5, 20.5, 0.8], [12.5, 16.5, 1], [18, 11, 1.8], [21, 14, 1.8], [15.5, 19.5, 1]]);

export const noteEdit: IconDrawing = {
    name: "note-edit",
    style: PLAIN,
    words: ["note", "edit", "write", "pencil", "text"],
    parts: [
        ...bold("M4 5H18"),
        ...bold("M4 10H13"),
        ...bold("M4 15H8"),
        {
            move: { x: [0, -2, 0.5, 0], y: [0, 0.5, -0.5, 0], at: [0, 0.4, 0.75, 1], duration: 650 },
            parts: [{ line: NIB }, { fill: NIB, on: "filled", away: { scale: 0.5, origin: [16, 15.5] } }],
        },
    ],
};

const SEND: Part[] = [{ move: RISE, parts: [{ line: "M12 17.5V12.5" }, { line: soft([[9.5, 15], [12, 12.5, 0.8], [14.5, 15]], true) }] }];

export const fileUpload: IconDrawing = {
    name: "file-upload",
    style: PLAIN,
    words: ["file", "upload", "document", "send", "attach"],
    parts: [
        { line: PAGE },
        { on: "line", parts: [PAGE_FOLD, ...SEND] },
        { on: "filled", away: { scale: 0.6 }, cut: [{ line: soft([[13, 5], [13, 9, 2], [17, 9]], true) }, ...SEND], parts: [{ fill: PAGE }] },
    ],
};

const LIDDED = softBox(3, 4, 21, 9, 2);
const CRATE = soft([[5, 12.5, 0.5], [19, 12.5, 0.5], [19, 20, 3], [5, 20, 3]]);
const HOLD = { line: "M10 14.5H14" };

export const archive: IconDrawing = {
    name: "archive",
    style: PLAIN,
    words: ["archive", "inventory", "box", "store", "package"],
    parts: [
        { line: "M5 9V17A3 3 0 0 0 8 20H16A3 3 0 0 0 19 17V9", on: "line" },
        { ...HOLD, on: "line" },
        { on: "filled", away: { scale: 0.6, origin: [12, 20] }, cut: [HOLD], parts: [{ fill: CRATE }, { line: CRATE }] },
        { move: { y: [0, -1.5, 0.3, 0], at: [0, 0.4, 0.8, 1], duration: 600 }, parts: [{ line: LIDDED }, { fill: LIDDED, on: "filled", away: { scale: 0.6, origin: [12, 6.5] } }] },
    ],
};

const SILL = soft([[4, 13], [8.5, 13, 1], [10, 16, 1.5], [14, 16, 1.5], [15.5, 13, 1], [20, 13]], true);
const HOPPER = `${SILL}V16A4 4 0 0 1 16 20H8A4 4 0 0 1 4 16z`;

export const inbox: IconDrawing = {
    name: "inbox",
    style: PLAIN,
    words: ["inbox", "tray", "messages", "received", "incoming"],
    parts: [
        { line: softBox(4, 4, 20, 20, 4) },
        { line: SILL, on: "line" },
        { fill: HOPPER, on: "filled", away: { scale: 0.6, origin: [12, 20] } },
        { line: "M9 8.5H15", move: { y: [0, -1.5, 1, 0], at: [0, 0.35, 0.7, 1], duration: 600 } },
    ],
};

const SCREEN = softBox(3, 4, 21, 17, 3);
const FETCH: Part[] = [{ move: { y: [0, 1.5, 0], at: [0, 0.45, 1], duration: 550 }, parts: [{ line: "M12 7.5V13" }, { line: soft([[9.5, 10.5], [12, 13, 0.8], [14.5, 10.5]], true) }] }];

export const install: IconDrawing = {
    name: "install",
    style: PLAIN,
    words: ["install", "desktop", "setup", "computer", "download"],
    parts: [
        { line: SCREEN },
        ...bold("M8 21H16"),
        { on: "line", parts: FETCH },
        { on: "filled", away: { scale: 0.6, origin: [12, 10.5] }, cut: FETCH, parts: [{ fill: SCREEN }] },
    ],
};

const SINK: Move = { y: [0, 1.5, 0], at: [0, 0.45, 1], duration: 550 };

export const systemUpdate: IconDrawing = {
    name: "system-update",
    style: PLAIN,
    words: ["system", "update", "alt", "upgrade", "software", "download"],
    parts: [
        ...bold("M6.75 6H6A3 3 0 0 0 3 9V17A3 3 0 0 0 6 20H18A3 3 0 0 0 21 17V9A3 3 0 0 0 18 6H17.25"),
        { move: SINK, parts: [...bold("M12 3V13"), ...bold(soft([[9, 10], [12, 13, 1], [15, 10]], true))] },
    ],
};

const HANDHELD = softBox(14, 10, 21, 21, 2.5);
const LID = softBox(4, 4, 19, 16, 2.5);
const LIFT: Move = { y: [0, -1.5, 0.3, 0], at: [0, 0.4, 0.8, 1], duration: 600 };

export const devices: IconDrawing = {
    name: "devices",
    style: PLAIN,
    words: ["devices", "laptop", "phone", "screens", "responsive"],
    parts: [
        { line: "M4 15V6.5A2.5 2.5 0 0 1 6.5 4H16.5A2.5 2.5 0 0 1 19 6.5V7", on: "line" },
        { on: "filled", away: { scale: 0.6, origin: [10, 12] }, cut: [{ move: LIFT, parts: [{ fill: HANDHELD }, { line: HANDHELD, weight: 2.5 }] }], parts: [{ fill: LID }, { line: LID }] },
        ...bold("M3 20H10"),
        {
            move: LIFT,
            parts: [
                { line: HANDHELD },
                { line: "M17 17.5H18", on: "line" },
                { on: "filled", away: { scale: 0.6, origin: [17.5, 15.5] }, cut: [{ line: "M17 17.5H18" }], parts: [{ fill: HANDHELD }] },
            ],
        },
    ],
};

const DISPLAY = "M5 16V8A2.5 2.5 0 0 1 7.5 5.5H16.5A2.5 2.5 0 0 1 19 8V16";
const PANEL = soft([[5, 5.5, 2.5], [19, 5.5, 2.5], [19, 14.5], [5, 14.5]]);
// The deck has a thumb notch in its front edge.
const DECK = soft([[3, 16, 0.5], [8.5, 16, 0.5], [10, 17.25, 0.8], [14, 17.25, 0.8], [15.5, 16, 0.5], [21, 16, 0.5], [21, 18, 1], [3, 18, 1]]);
const SHUT: Move = { y: [0, 2.5, -0.4, 0], at: [0, 0.45, 0.8, 1], duration: 700 };

export const laptop: IconDrawing = {
    name: "laptop",
    style: PLAIN,
    words: ["laptop", "computer", "notebook", "device", "screen"],
    parts: [
        { on: "line", cut: [{ fill: "M0 16H24V24H0z" }], parts: [{ move: SHUT, parts: [{ line: DISPLAY }] }] },
        { on: "filled", away: { scale: 0.6, origin: [12, 10] }, cut: [{ fill: "M0 15.5H24V24H0z" }], parts: [{ move: SHUT, parts: [{ fill: PANEL }, { line: PANEL }] }] },
        { line: DECK },
        { fill: DECK },
    ],
};

const HANDY = softBox(6, 3, 18, 21, 3.5);
const HOMEBAR = { line: "M10.5 17.5H13.5" };

export const smartphone: IconDrawing = {
    name: "smartphone",
    style: PLAIN,
    words: ["smartphone", "mobile", "phone", "handset", "device"],
    parts: [{ move: { rotate: [0, -9, 7, -3, 0], duration: 600 }, parts: inside(HANDY, [HOMEBAR]) }],
};

const BOARDKEYS = softBox(3, 6, 21, 18, 3.5);
// Two rows: four keys, then a key, the space bar and a key.
const KEYS: Part[] = [
    ...[[6.75, 10], [10.25, 10], [13.75, 10], [17.25, 10], [6.75, 14], [17.25, 14]].map(([x, y], i): Part => ({
        fill: circle(x, y, 1.1),
        move: i === 1 || i === 3 ? { scale: [1, 0.5, 1], origin: [x, y], duration: 400, delay: i === 3 ? 160 : 0 } : undefined,
    })),
    { line: "M10.25 14H13.75" },
];

export const keyboard = framed("keyboard", ["keyboard", "type", "keys", "input", "typing"], BOARDKEYS, KEYS);

const DIE = softBox(6, 6, 18, 18, 3);
const CORE: Part = { line: softBox(10, 10, 14, 14, 1), move: { scale: [1, 0.6, 1.1, 1], at: [0, 0.4, 0.75, 1], duration: 600 } };

export const chip: IconDrawing = {
    name: "chip",
    style: PLAIN,
    words: ["chip", "memory", "processor", "cpu", "hardware"],
    parts: [
        ...inside(DIE, [CORE]),
        ...bold("M9.5 3V6M14.5 3V6M9.5 18V21M14.5 18V21M3 9.5H6M3 14.5H6M18 9.5H21M18 14.5H21"),
    ],
};

export const terminal = framed("terminal", ["terminal", "console", "command line", "shell", "prompt"], softBox(3, 4, 21, 20, 4), [
    { line: soft([[7, 9], [10, 12, 1], [7, 15]], true) },
    { line: "M13 15H17", move: { opacity: [1, 0, 0, 1, 0, 1], duration: 800 } },
]);

// Spokes from the rim of the centre to the outer dots.
const SPOKES = [["M12 10V4.5", 12, 4.5], ["M14.6 14.5L19.36 17.25", 19.36, 17.25], ["M9.4 14.5L4.64 17.25", 4.64, 17.25]] as const;

export const hub: IconDrawing = {
    name: "hub",
    style: PLAIN,
    words: ["hub", "network", "connect", "nodes", "center"],
    parts: [
        ...SPOKES.flatMap(([spoke, x, y], i): Part[] => [
            { line: spoke },
            { fill: circle(x, y, 2.5), move: { scale: [1, 1.2, 1], origin: [x, y], duration: 420, delay: i * 140 } },
        ]),
        { line: circle(12, 13, 3), on: "line" },
        { fill: circle(12, 13, 4), on: "filled", away: { scale: 0.5, origin: [12, 13] } },
    ],
};

export const signal: IconDrawing = {
    name: "signal",
    style: PLAIN,
    words: ["signal", "cellular", "alt", "reception", "network", "bars"],
    parts: /* @__PURE__ */ [[4.5, 16.5], [9.5, 13], [14.5, 9], [19.5, 4.5]].flatMap(([x, top], i) => bold(`M${x} 19.5V${top}`, { draw: [1, 0.5, 1], at: [0, 0.4, 1], duration: 500, delay: i * 80 })),
};

const PAD = "M8 5.5H16C19.5 5.5 21 8.5 21.7 14C22.3 18 21 20 19 20C16.8 20 16.5 16.5 14 16.5H10C7.5 16.5 7.2 20 5 20C3 20 1.7 18 2.3 14C3 8.5 4.5 5.5 8 5.5z";
const CONTROLS: Part[] = [{ line: "M8 9V13M6 11H10" }, { fill: circle(15, 12, 1.25) }, { fill: circle(17.25, 9.5, 1.25) }];

export const gamepad: IconDrawing = {
    name: "gamepad",
    style: PLAIN,
    words: ["gamepad", "sports", "esports", "controller", "games"],
    parts: [{ move: { rotate: [0, -10, 7, -3, 0], duration: 650 }, parts: inside(PAD, CONTROLS) }],
};

export const gamepadRetro = framed("gamepad-retro", ["gamepad", "retro", "videogame", "asset", "arcade", "console"], softBox(3, 6, 21, 18, 3), [
    { line: "M8 9.5V14.5M5.5 12H10.5" },
    { fill: circle(14.25, 13.25, 1.5) },
    { fill: circle(17.25, 10.25, 1.5), move: { scale: [1, 0.55, 1.1, 1], at: [0, 0.35, 0.7, 1], origin: [17.25, 10.25], duration: 500 } },
]);

const storage: IconDrawing[] = [
    cloudOff, cloudUpload, copyAll, paste, folderAdd, folderMove, folderRemove, folderOff, folderOpen, database, server, trashSweep, noteEdit, fileUpload,
    archive, inbox, install, systemUpdate, devices, laptop, smartphone, keyboard, chip, terminal, hub, signal, gamepad, gamepadRetro,
];
export default storage;
