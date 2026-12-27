import type { IconDrawing, Part } from "../drawing";
import { bold, circle, PLAIN, soft } from "./style";

const NOD = { y: [0, -1.5, 0.5, 0], at: [0, 0.4, 0.75, 1], duration: 550 };

const HEAD = circle(12, 7, 4);

const SHOULDERS = soft([[5, 15, 3.9], [19, 15, 3.9], [19, 21, 2], [5, 21, 2]]);

export const user: IconDrawing = {
    name: "user",
    style: PLAIN,
    words: ["person", "account", "profile", "people", "avatar"],
    parts: [
        { move: NOD, parts: [{ line: HEAD }, { fill: HEAD, on: "filled", away: { scale: 0.4, origin: [12, 7] } }] },
        { line: SHOULDERS },
        { fill: SHOULDERS, on: "filled", away: { scale: 0.5, origin: [12, 21] } },
    ],
};

const FRONT_HEAD = circle(8.5, 7.5, 3.5);

const FRONT = soft([[3, 15, 3.5], [14, 15, 3.5], [14, 21, 2], [3, 21, 2]]);

const BACK_HEAD = "M16 4A3.5 3.5 0 0 1 16 11";

const BACK = "M18 15A3 3 0 0 1 21 18V19A2 2 0 0 1 19 21H18";

export const users: IconDrawing = {
    name: "users",
    style: PLAIN,
    words: ["people", "team", "group", "members", "friends"],
    parts: [
        { move: NOD, parts: [{ line: FRONT_HEAD }, { fill: FRONT_HEAD, on: "filled", away: { scale: 0.4, origin: [8.5, 7.5] } }] },
        { line: FRONT },
        { fill: FRONT, on: "filled", away: { scale: 0.5, origin: [8.5, 21] } },
        { move: { ...NOD, delay: 120 }, parts: [{ line: BACK_HEAD }, { fill: `${BACK_HEAD}z`, on: "filled" }, { line: `${BACK_HEAD}z`, on: "filled" }] },
        { line: BACK },
        { fill: `${BACK}z`, on: "filled" },
        { line: `${BACK}z`, on: "filled" },
    ],
};

const ENVELOPE = soft([[3, 5, 3.5], [21, 5, 3.5], [21, 19, 3.5], [3, 19, 3.5]]);

const PRESS = { y: [0, 2, 0], at: [0, 0.45, 1], duration: 550 };

export const mail: IconDrawing = {
    name: "mail",
    style: PLAIN,
    words: ["email", "envelope", "message", "letter", "inbox"],
    parts: [
        { line: ENVELOPE },
        { line: soft([[4, 7], [12, 13.5, 2], [20, 7]], true), on: "line", move: PRESS },
        { on: "filled", away: { scale: 0.6 }, cut: [{ line: soft([[5.75, 8.5], [12, 13.5, 2], [18.25, 8.5]], true), move: PRESS }], parts: [{ fill: ENVELOPE }] },
    ],
};

const BUBBLE = soft([[3, 4, 4], [21, 4, 4], [21, 17, 4], [9, 17, 1.5], [3, 22.5, 1.5]]);

const typing = /* @__PURE__ */ [8, 12, 16].map((x, i) => ({ fill: circle(x, 10.5, 1.25), move: { y: [0, -1.75, 0], duration: 400, delay: i * 100 } }));

export const chat: IconDrawing = {
    name: "chat",
    style: PLAIN,
    words: ["message", "talk", "comment", "conversation", "bubble"],
    parts: [
        { line: BUBBLE },
        { on: "line", parts: typing },
        { on: "filled", away: { scale: 0.6 }, cut: typing, parts: [{ fill: BUBBLE }] },
    ],
};

const HANDSET = soft([[3, 3, 3], [8.5, 3, 1.5], [10.2, 8.8, 1.5], [7.8, 11, 1.2], [13, 16.2, 1.2], [15.2, 13.8, 1.5], [21, 15.5, 1.5], [21, 21, 3], [3, 21, 14]]);

export const phone: IconDrawing = {
    name: "phone",
    style: PLAIN,
    words: ["call", "telephone", "dial", "contact", "ring"],
    parts: [
        {
            move: { rotate: [0, -10, 6, 0], duration: 550 },
            parts: [{ line: HANDSET }, { fill: HANDSET, on: "filled", away: { scale: 0.5, origin: [8, 16] } }],
        },
    ],
};

const PLANE = soft([[2, 2.5, 1.5], [23, 12, 1.5], [2, 21.5, 1.5], [6, 12, 1]]);

// Solid, the fold is a slot that opens at the back, its corners rounded too.
const SPLIT = soft([[2, 2.5, 1.5], [23, 12, 1.5], [2, 21.5, 1.5], [5.16, 14, 0.6], [13, 14, 1.95], [13, 10, 1.95], [5.16, 10, 0.6]]);

export const send: IconDrawing = {
    name: "send",
    style: PLAIN,
    words: ["submit", "paper plane", "deliver", "message", "share"],
    parts: [
        {
            move: { x: [0, 1.5, 0], at: [0, 0.45, 1], duration: 550 },
            parts: [
                { line: PLANE, on: "line" },
                { line: "M6 12H12", on: "line" },
                { on: "filled", away: { scale: 0.5 }, parts: [{ fill: SPLIT }, { line: SPLIT }] },
            ],
        },
    ],
};

const BELL = soft([[6, 3, 5.9], [18, 3, 5.9], [18, 11.5, 2], [21, 16, 1.2], [3, 16, 1.2], [6, 11.5, 2]]);

const CLAPPER = "M10 20A2.5 2.5 0 0 0 14 20";

export const bell: IconDrawing = {
    name: "bell",
    style: PLAIN,
    words: ["notification", "alert", "alarm", "reminder", "ring", "notifications"],
    parts: [
        {
            move: { rotate: [0, -10, 8, -4, 0], origin: [12, 3], duration: 700 },
            parts: [
                { line: BELL },
                { fill: BELL, on: "filled", away: { scale: 0.5, origin: [12, 16] } },
                {
                    move: { x: [0, -1.5, 1.5, -0.75, 0], duration: 700 },
                    parts: [{ line: CLAPPER }, { on: "filled", parts: [{ fill: `${CLAPPER}z` }, { line: `${CLAPPER}z` }] }],
                },
            ],
        },
    ],
};

// Two circles and their 45 degree tangents, tip and cleft rounded.
const HEART = "M10.23 18.71L4.31 12.79A4.8 4.8 0 1 1 11.52 6.49A0.6 0.6 0 0 0 12.48 6.49A4.8 4.8 0 1 1 19.69 12.79L13.77 18.71A2.5 2.5 0 0 1 10.23 18.71z";

export const heart: IconDrawing = {
    name: "heart",
    style: PLAIN,
    words: ["like", "love", "favorite", "health"],
    parts: [
        {
            move: { scale: [1, 1.08, 1, 1.05, 1], origin: [12, 12], duration: 650 },
            parts: [{ line: HEART }, { fill: HEART, on: "filled", away: { scale: 0.4, origin: [12, 12] } }],
        },
    ],
};

const STAR = soft(/* @__PURE__ */ [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((i): [number, number, number] => {
    const a = (i * 36 - 90) * (Math.PI / 180), far = i % 2 ? 5.4 : 10.2;
    return [12 + far * Math.cos(a), 12.8 + far * Math.sin(a), 1];
}));

export const star: IconDrawing = {
    name: "star",
    style: PLAIN,
    words: ["favorite", "rating", "bookmark", "featured", "best"],
    parts: [
        {
            move: { rotate: [0, -12, 0], origin: [12, 12.8], duration: 550 },
            parts: [{ line: STAR }, { fill: STAR, on: "filled", away: { scale: 0.4, origin: [12, 12.8] } }],
        },
    ],
};

// A pulse goes from the first node on to the other two.
/* @__NO_SIDE_EFFECTS__ */ const node = (x: number, y: number, r: number, delay: number): Part => ({
    move: { scale: [1, 1.2, 1], origin: [x, y], duration: 420, delay },
    parts: [{ line: circle(x, y, r) }, { fill: circle(x, y, r), on: "filled", away: { scale: 0.4, origin: [x, y] } }],
});

export const share: IconDrawing = {
    name: "share",
    style: PLAIN,
    words: ["pass on", "spread", "nodes", "network", "publish"],
    parts: [node(7, 12, 4, 0), node(18.75, 5.25, 2.25, 200), node(18.75, 18.75, 2.25, 200), { line: "M10.47 10.01L16.8 6.37" }, { line: "M10.47 13.99L16.8 17.63" }],
};

export const link: IconDrawing = {
    name: "link",
    style: PLAIN,
    words: ["chain", "url", "connect", "hyperlink", "attach"],
    parts: [
        { move: { x: [0, -1.5, 0], duration: 500 }, parts: bold("M9 7H8A5 5 0 0 0 8 17H9") },
        { move: { x: [0, 1.5, 0], duration: 500 }, parts: bold("M15 7H16A5 5 0 0 1 16 17H15") },
        ...bold("M8 12H16"),
    ],
};

const BALL = circle(12, 12, 9);

const GRID = { line: "M12 3A4 9 0 0 1 12 21A4 9 0 0 1 12 3zM3 12H21", move: { rotate: [0, 14, 0], at: [0, 0.45, 1], duration: 600 } };

// The poles stay on the rim as it tilts on its axis.
export const globe: IconDrawing = {
    name: "globe",
    style: PLAIN,
    words: ["world", "web", "language", "internet", "earth", "public"],
    parts: [{ line: BALL }, { ...GRID, on: "line" }, { on: "filled", away: { scale: 0.5 }, cut: [GRID], parts: [{ fill: BALL }] }],
};

const people: IconDrawing[] = [user, users, mail, chat, phone, send, bell, heart, star, share, link, globe];
export default people;
