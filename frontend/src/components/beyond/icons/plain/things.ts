import type { IconDrawing, Part } from "../drawing";
import { circle, PLAIN, soft, softBox } from "./style";

// Circles have a radius of 9, frames go 4 to 20, a card 3 to 21 across and 5 to 19 down.
// Corner radius 4, on narrow and small parts 3 or 2.

const CAN = soft([[5.5, 7], [7, 21, 3], [17, 21, 3], [18.5, 7]], true);

const SLOTS = "M10.25 11.5L10.5 15.5M13.75 11.5L13.5 15.5";

const HANDLE = soft([[9, 7], [9, 3, 2], [15, 3, 2], [15, 7]], true);

export const trash: IconDrawing = {
    name: "trash",
    style: PLAIN,
    words: ["delete", "remove", "bin", "garbage", "discard"],
    parts: [
        { line: CAN },
        { line: SLOTS, on: "line" },
        { on: "filled", away: { scale: 0.5, origin: [12, 21] }, cut: [{ line: SLOTS }], parts: [{ fill: `${CAN}z` }] },
        {
            move: { rotate: [0, 12, 12, 0], at: [0, 0.35, 0.55, 1], origin: [20, 7], duration: 600 },
            parts: [{ line: "M4 7H20" }, { line: HANDLE }, { fill: `${HANDLE}z`, on: "filled", away: { scale: 0.6, origin: [12, 7] } }],
        },
    ],
};

const PENCIL = soft([[3.5, 20.5, 1], [5, 15, 1.5], [17, 3, 2], [21, 7, 2], [9, 19, 1.5]]);

// Solid, a gap of 1.5 parts the rubber from the rest.
const LEAD = soft([[3.5, 20.5, 1], [5, 15, 1.5], [11.76, 8.24, 0.4], [15.76, 12.24, 0.4], [9, 19, 1.5]]);

const RUBBER = soft([[14.24, 5.76, 0.4], [17, 3, 2], [21, 7, 2], [18.24, 9.76, 0.4]]);

export const edit: IconDrawing = {
    name: "edit",
    style: PLAIN,
    words: ["pencil", "write", "change", "rename", "modify"],
    parts: [
        {
            move: { rotate: [0, 7, -5, 0], origin: [4, 20], duration: 600 },
            parts: [
                { line: PENCIL, on: "line" },
                { line: "M13 7L17 11", on: "line" },
                { on: "filled", away: { scale: 0.6 }, parts: [{ fill: LEAD }, { line: LEAD }, { fill: RUBBER }, { line: RUBBER }] },
            ],
        },
    ],
};

const SHEET = softBox(9, 9, 20, 20, 3);

// Solid, only what shows of the back sheet, 2 off the front one.
const BEHIND = soft([[4, 4, 3], [15, 4, 0.4], [15, 5, 0.4], [5, 5, 7], [5, 15, 0.4], [4, 15, 0.4]]);

export const copy: IconDrawing = {
    name: "copy",
    style: PLAIN,
    words: ["duplicate", "clone", "clipboard", "sheets", "content"],
    parts: [
        { line: "M9 15H7A3 3 0 0 1 4 12V7A3 3 0 0 1 7 4H12A3 3 0 0 1 15 7V9", on: "line" },
        { on: "filled", away: { scale: 0.6, origin: [4, 4] }, parts: [{ fill: BEHIND }, { line: BEHIND }] },
        {
            move: { x: [0, 1.5, 0], y: [0, 1.5, 0], at: [0, 0.4, 1], duration: 500 },
            parts: [{ line: SHEET }, { fill: SHEET, on: "filled", away: { scale: 0.6, origin: [14.5, 14.5] } }],
        },
    ],
};

const CASE = softBox(5, 10, 19, 21, 4);

const KEYHOLE = { line: "M12 14V17" };

export const lock: IconDrawing = {
    name: "lock",
    style: PLAIN,
    words: ["secure", "password", "private", "security", "closed"],
    parts: [
        // The legs run on into the case, so they stay in it as the shackle pops.
        { cut: [{ fill: CASE }], parts: [{ line: "M8 14V7A4 4 0 0 1 16 7V14", move: { y: [0, -2, -2, 0], at: [0, 0.4, 0.6, 1], duration: 550 } }] },
        { line: CASE },
        { ...KEYHOLE, on: "line" },
        { on: "filled", away: { scale: 0.6, origin: [12, 16] }, cut: [KEYHOLE], parts: [{ fill: CASE }] },
    ],
};

const MONTH = softBox(4, 5, 20, 21, 4);

const DAY: Part = { fill: softBox(13, 14, 17, 18, 1.5), move: { x: [0, -3, -3, 0], at: [0, 0.4, 0.55, 1], duration: 650 } };

export const calendar: IconDrawing = {
    name: "calendar",
    style: PLAIN,
    words: ["date", "schedule", "event", "day", "month"],
    parts: [
        { line: MONTH },
        { line: "M8 3V5M16 3V5" },
        { on: "line", parts: [{ line: "M4 10H20" }, DAY] },
        { on: "filled", away: { scale: 0.6 }, cut: [{ line: "M6 10H18" }, DAY], parts: [{ fill: MONTH }] },
    ],
};

const RING = circle(12, 12, 9);

const HANDS: Part[] = [{ line: "M12 12V7", move: { rotate: [0, 360], duration: 700 } }, { line: "M12 12L15 14" }];

export const clock: IconDrawing = {
    name: "clock",
    style: PLAIN,
    words: ["time", "hour", "watch", "recent", "history", "schedule"],
    parts: [
        { line: RING },
        { on: "line", parts: HANDS },
        { on: "filled", away: { scale: 0.6 }, cut: HANDS, parts: [{ fill: RING }] },
    ],
};

const RIBBON = soft([[6, 3, 3], [18, 3, 3], [18, 22, 1.5], [12, 16, 1.5], [6, 22, 1.5]]);

export const bookmark: IconDrawing = {
    name: "bookmark",
    style: PLAIN,
    words: ["save", "favorite", "read later", "ribbon"],
    parts: [
        {
            move: { y: [0, -2, 0.5, 0], at: [0, 0.4, 0.8, 1], duration: 500 },
            parts: [{ line: RIBBON }, { fill: RIBBON, on: "filled", away: { scale: 0.6, origin: [12, 3] } }],
        },
    ],
};

const PIN = "M10.34 20.11L6.18 13.89A7 7 0 1 1 17.82 13.89L13.66 20.11A2 2 0 0 1 10.34 20.11z";

export const mapPin: IconDrawing = {
    name: "map-pin",
    style: PLAIN,
    words: ["location", "place", "address", "marker", "gps"],
    parts: [
        {
            move: { y: [0, -1.5, 0], at: [0, 0.45, 1], duration: 500 },
            parts: [
                { line: PIN },
                { line: circle(12, 10, 2.5), on: "line" },
                { on: "filled", away: { scale: 0.6, origin: [12, 10] }, cut: [{ fill: circle(12, 10, 3) }], parts: [{ fill: PIN }] },
            ],
        },
    ],
};

const BASKET = soft([[5.9, 7], [21, 7, 2], [19.4, 15, 3], [7.23, 15, 3]]);

export const cart: IconDrawing = {
    name: "cart",
    style: PLAIN,
    words: ["shopping", "buy", "basket", "checkout", "store"],
    parts: [
        {
            move: { x: [0, -1, 2, 0], at: [0, 0.25, 0.65, 1], duration: 650 },
            parts: [
                { line: soft([[2.5, 4], [5.4, 4, 1.5], [7.23, 15, 3], [19.4, 15, 3], [21, 7, 2], [5.9, 7]], true) },
                { fill: BASKET, on: "filled", away: { scale: 0.6, origin: [13, 11] } },
                { fill: circle(10, 20, 1.75) },
                { fill: circle(17, 20, 1.75) },
            ],
        },
    ],
};

const CARD = softBox(3, 5, 21, 19, 4);

const NUMBER: Part = { line: "M7 15H10", move: { x: [0, 3, 0], at: [0, 0.45, 1], duration: 600 } };

export const card: IconDrawing = {
    name: "card",
    style: PLAIN,
    words: ["payment", "credit", "debit", "billing", "pay"],
    parts: [
        { line: CARD },
        { on: "line", parts: [{ line: "M3 10H21" }, NUMBER] },
        { on: "filled", away: { scale: 0.6 }, cut: [{ line: "M5 10H19" }, NUMBER], parts: [{ fill: CARD }] },
    ],
};

const LETTER: Part[] = [{ line: "M12 12V16" }, { fill: circle(12, 7.75, 1.25), move: { y: [0, -1.5, 0], at: [0, 0.4, 1], duration: 450 } }];

export const info: IconDrawing = {
    name: "info",
    style: PLAIN,
    words: ["about", "help", "details", "information"],
    parts: [
        { line: RING },
        { on: "line", parts: LETTER },
        { on: "filled", away: { scale: 0.6 }, cut: LETTER, parts: [{ fill: RING }] },
    ],
};

const SIGN = soft([[12, 0.5, 3], [23.5, 20, 3], [0.5, 20, 3]]);

const MARK: Part[] = [{ move: { x: [0, -1, 1, -0.5, 0], duration: 500 }, parts: [{ line: "M12 9V12" }, { fill: circle(12, 16.25, 1.25) }] }];

export const warning: IconDrawing = {
    name: "warning",
    style: PLAIN,
    words: ["alert", "caution", "danger", "attention", "error"],
    parts: [
        { line: SIGN },
        { on: "line", parts: MARK },
        { on: "filled", away: { scale: 0.6, origin: [12, 14] }, cut: MARK, parts: [{ fill: SIGN }] },
    ],
};

const things: IconDrawing[] = [trash, edit, copy, lock, calendar, clock, bookmark, mapPin, cart, card, info, warning];
export default things;
