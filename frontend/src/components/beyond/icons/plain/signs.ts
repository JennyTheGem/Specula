import type { IconDrawing, Move, Part } from "../drawing";
import { bold, circle, icon, SHIELD, soft, softBox } from "./style";

const QUARTER: Move = { rotate: [0, 90], duration: 500 };

// The user of the pack, moved left to make room for a sign.
const HEAD = circle(9, 7, 4);

const SHOULDERS = soft([[3, 15, 3.9], [15, 15, 3.9], [15, 21, 2], [3, 21, 2]]);

const NOD: Move = { y: [0, -1.5, 0.5, 0], at: [0, 0.4, 0.75, 1], duration: 550 };

/* @__NO_SIDE_EFFECTS__ */ const person = (name: string, words: string[], sign: Part[]) => icon(name, words, [
    { move: NOD, parts: [{ line: HEAD }, { fill: HEAD, on: "filled", away: { scale: 0.4, origin: [9, 7] } }] },
    { line: SHOULDERS },
    { fill: SHOULDERS, on: "filled", away: { scale: 0.5, origin: [9, 21] } },
    ...sign,
]);

// Lighter than bold in filled, so it stays clear of the head.
/* @__NO_SIDE_EFFECTS__ */ const badge = (line: string): Part[] => [{ line }, { line, weight: 1.25, on: "filled" }];

export const userAdd = person("user-add", ["user", "add", "person", "invite", "new", "member"], [
    { move: { ...QUARTER, origin: [19, 10] }, parts: badge("M17 10H21M19 8V12") },
]);

export const userRemove = person("user-remove", ["user", "remove", "person", "delete", "member", "kick"], [
    { move: { x: [0, 0.75, -0.25, 0], duration: 500 }, parts: badge("M17 10H21") },
]);

const CASE = softBox(5, 10, 19, 21, 4);

const KEYHOLE = { line: "M12 14V17" };

export const lockOpen = icon("lock-open", ["lock", "open", "unlock", "unlocked", "access", "security"], [
    // The left leg runs on into the case, the right one ends in the air.
    { cut: [{ fill: CASE }], parts: [{ line: "M8 14V7A4 4 0 0 1 15.87 6", move: { y: [0, -1.5, 0.5, 0], at: [0, 0.4, 0.75, 1], duration: 550 } }] },
    { line: CASE },
    { ...KEYHOLE, on: "line" },
    { on: "filled", away: { scale: 0.6, origin: [12, 16] }, cut: [KEYHOLE], parts: [{ fill: CASE }] },
]);

// Ridges round one core, 4.5 apart.
const RIDGES = [
    "M3 14.5V12A9 9 0 0 1 14.33 3.31",
    "M18.36 5.64A9 9 0 0 1 21 12V15.5",
    "M5.75 19.5C7 17.5 7.5 15 7.5 12A4.5 4.5 0 0 1 16.5 12C16.5 15.75 16 18.5 15 21",
    "M12 12C12 15.75 11.5 18.5 10 21",
];

// A scan runs from the core outwards: each ridge dims and returns, none is ever missing.
// Lighter than bold in filled, so the gaps between the ridges stay open.
/* @__NO_SIDE_EFFECTS__ */ const ridge = (line: string, delay: number): Part => ({
    move: { opacity: [1, 0.35, 1], duration: 500, delay },
    parts: [{ line }, { line, weight: 1.25, on: "filled" }],
});

export const fingerprint = icon("fingerprint", ["fingerprint", "biometric", "identity", "scan", "sign in", "security"], [
    ridge(RIDGES[0], 300),
    ridge(RIDGES[1], 300),
    ridge(RIDGES[2], 150),
    ridge(RIDGES[3], 0),
]);

const TICK: Part = { line: soft([[8.5, 11.5], [11, 14, 1], [15.5, 9.5]], true), move: { draw: [0, 1], duration: 450 } };

export const shieldCheck = icon("shield-check", ["shield", "check", "secure", "protected", "safe", "verified"], [
    { line: SHIELD },
    { ...TICK, on: "line" },
    { on: "filled", away: { scale: 0.6 }, cut: [TICK], parts: [{ fill: SHIELD }] },
]);

const MONTH = softBox(4, 5, 20, 21, 4);

/* @__NO_SIDE_EFFECTS__ */ const month = (name: string, words: string[], sign: Part) => icon(name, words, [
    { line: MONTH },
    { line: "M8 3V5M16 3V5" },
    { on: "line", parts: [{ line: "M4 10H20" }, sign] },
    { on: "filled", away: { scale: 0.6 }, cut: [{ line: "M6 10H18" }, sign], parts: [{ fill: MONTH }] },
]);

export const calendarAdd = month("calendar-add", ["calendar", "add", "new", "event", "date", "schedule"], {
    line: "M9.75 15.5H14.25M12 13.25V17.75",
    move: { ...QUARTER, origin: [12, 15.5] },
});

export const calendarCheck = month("calendar-check", ["calendar", "check", "booked", "event", "date", "done"], {
    line: soft([[9, 15.5], [11, 17.5, 1], [15, 13.5]], true),
    move: { draw: [0, 1], duration: 450 },
});

const WATCH = circle(12, 13.5, 7.5);

const HAND: Part = { line: "M12 13.5L15 10.5", move: { rotate: [0, 360], origin: [12, 13.5], duration: 800 } };

export const stopwatch = icon("stopwatch", ["stopwatch", "timer", "time", "speed", "measure", "chronometer"], [
    { move: { y: [0, 1, 0], duration: 350 }, parts: bold("M9.5 3H14.5") },
    ...bold("M12 3V6"),
    { line: WATCH },
    { ...HAND, on: "line" },
    { on: "filled", away: { scale: 0.6, origin: [12, 13.5] }, cut: [HAND], parts: [{ fill: WATCH }] },
]);

// The bell of the pack, struck as eye-off is: the upper right side stands off the line.
const BELL = soft([[6, 3, 5.9], [18, 3, 5.9], [18, 11.5, 2], [21, 16, 1.2], [3, 16, 1.2], [6, 11.5, 2]]);

const DOME = "M8.86 3.84A5.9 5.9 0 0 1 11.9 3H12.1A5.9 5.9 0 0 1 18 8.9V10.89A2 2 0 0 0 18.34 12L20 14.5";

const CLAPPER = "M10 20A2.5 2.5 0 0 0 14 20";

const UPPER = { fill: "M0 0L24 24V-12H0z" };

export const bellOff = icon("bell-off", ["bell", "off", "mute", "silent", "notifications", "snooze"], [
    { cut: [UPPER], parts: [{ line: BELL }] },
    { line: DOME },
    { on: "filled", away: { scale: 0.5 }, cut: [UPPER], parts: [{ fill: BELL }] },
    { on: "filled", parts: [{ fill: `${DOME}z` }, { line: `${DOME}z` }] },
    { line: CLAPPER },
    { on: "filled", parts: [{ fill: `${CLAPPER}z` }, { line: `${CLAPPER}z` }] },
    { line: "M4 4L20 20", move: { x: [0, 1.5, 0], y: [0, 1.5, 0], duration: 500 } },
]);

// The mouth is at the right, the same above and below the middle, with a rim that stands over it.
const HORN = soft([[3, 8, 2.5], [9, 8, 1], [19, 4, 0.5], [19, 18, 0.5], [9, 14, 1], [3, 14, 2.5]]);

// Where the back end meets the cone.
const SEAM = "M9 8V14";

const GRIP = "M5.5 14L6.5 19.5A1.75 1.75 0 0 0 10 19.25L9.5 14";

// Solid, the grip hangs from the back end alone.
const STUB = "M4.75 14L5.6 19.6A1 1 0 0 0 7.5 19.6V14";

export const megaphone = icon("megaphone", ["megaphone", "announce", "announcement", "campaign", "loud", "marketing"], [
    {
        move: { rotate: [0, -8, 5, 0], origin: [8, 18], duration: 600 },
        parts: [
            { on: "line", parts: [{ line: HORN }, { line: SEAM }] },
            {
                on: "filled",
                away: { scale: 0.5, origin: [6, 11] },
                cut: [{ line: "M9.35 3V23", weight: 0.75 }],
                parts: [{ fill: HORN }, { line: HORN }, { fill: `${STUB}z` }, { line: `${STUB}z` }],
            },
            ...bold("M19 3V19"),
            { line: GRIP, on: "line" },
        ],
    },
]);

// The lens and handle of search.
const LENS = "M3 11A8 8 0 0 1 19 11A8 8 0 0 1 3 11z";

/* @__NO_SIDE_EFFECTS__ */ const zoom = (name: string, words: string[], line: string, by: number) => {
    const sign: Part = { line, move: { scale: [1, by, 1], origin: [11, 11], duration: 500 } };
    return icon(name, words, [
        { line: LENS },
        ...bold("M16.66 16.66L21 21"),
        { ...sign, on: "line" },
        { on: "filled", away: { scale: 0.5, origin: [11, 11] }, cut: [sign], parts: [{ fill: LENS }] },
    ]);
};

export const zoomIn = zoom("zoom-in", ["zoom", "in", "magnify", "enlarge", "closer", "lens"], "M8 11H14M11 8V14", 1.3);

export const zoomOut = zoom("zoom-out", ["zoom", "out", "shrink", "reduce", "farther", "lens"], "M8 11H14", 0.6);

// Its last side runs down the pole.
const CLOTH = "M5 4.5C7.5 3 10 3 12.25 4.25S17 5.5 19.5 4.25V13.75C17 15 14.5 15 12.25 13.75S7.5 12.5 5 14z";

export const flag = icon("flag", ["flag", "report", "mark", "goal", "country", "milestone"], [
    {
        move: { rotate: [0, 9, -5, 2, 0], origin: [5, 21], duration: 700 },
        parts: [
            { line: CLOTH },
            { fill: CLOTH, on: "filled", away: { scale: 0.5, origin: [5, 9] } },
            { line: "M5 4.5V21" },
            { line: "M5 5V21", weight: 1.5, on: "filled" },
        ],
    },
]);

const RING = circle(12, 12, 9);

// The face of smile: only the mouth tells them apart.
/* @__NO_SIDE_EFFECTS__ */ const face = (name: string, words: string[], look: Move, mouth: Part[]) => {
    const mark: Part[] = [{ move: look, parts: [{ fill: circle(9, 9.75, 1.4) }, { fill: circle(15, 9.75, 1.4) }] }, ...mouth];
    return icon(name, words, [
        { line: RING },
        { on: "line", parts: mark },
        { on: "filled", away: { scale: 0.6 }, cut: mark, parts: [{ fill: RING }] },
    ]);
};

export const sad = face("sad", ["sad", "unhappy", "frown", "face", "emoji", "mood"], { y: [0, 1, 0], duration: 600 }, [
    { line: "M8.25 16.5Q12 12.5 15.75 16.5", move: { y: [0, 0.75, 0], duration: 600 } },
]);

export const neutral = face("neutral", ["neutral", "meh", "okay", "face", "emoji", "mood"], { x: [0, -1, 1, 0], at: [0, 0.3, 0.7, 1], duration: 700 }, [
    { line: "M8.5 15H15.5" },
]);

const GRIN = "M8 13.75H16A4 4 0 0 1 8 13.75z";

export const laugh = face("laugh", ["laugh", "grin", "joy", "face", "emoji", "mood"], { y: [0, -1, 0, -1, 0], duration: 700 }, [
    { move: { y: [0, -0.75, 0, -0.75, 0], duration: 700 }, parts: [{ line: GRIN }, { fill: GRIN }] },
]);

const signs: IconDrawing[] = [
    userAdd, userRemove, lockOpen, fingerprint, shieldCheck, calendarAdd, calendarCheck, stopwatch,
    bellOff, megaphone, zoomIn, zoomOut, flag, sad, neutral, laugh,
];
export default signs;
