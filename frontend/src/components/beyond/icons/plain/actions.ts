import type { IconDrawing, Move, Part } from "../drawing";
import { bold, circle, icon, SHIELD, soft, softBox } from "./style";

// Arrow heads are the one of arrows.ts: 45 degrees, the tip rounded by 1.
/* @__NO_SIDE_EFFECTS__ */ const head = (a: [number, number], tip: [number, number], b: [number, number]) => soft([a, [...tip, 1], b], true);

const OUTWARD = `${head([7.1, 7], [17, 7], [17, 16.9])}M16.5 7.5L7 17`;

export const arrowOutward = icon("arrow-outward", ["arrow", "outward", "diagonal", "up", "right", "external"], [
    { move: { x: [0, 1.5, 0], y: [0, -1.5, 0], duration: 500 }, parts: bold(OUTWARD) },
]);

// Small heads, so the shaft between them shows and they never close into a diamond.
const RANGE = `${head([9.25, 9.75], [7, 12], [9.25, 14.25])}${head([14.75, 9.75], [17, 12], [14.75, 14.25])}M7.5 12H16.5`;

/* @__NO_SIDE_EFFECTS__ */ const post = (x: number, by: number): Part => ({
    move: { x: [0, by, 0], duration: 550 },
    parts: [{ line: `M${x} 5V19` }, { line: `M${x} 5V19`, weight: 1.25, on: "filled" }],
});

export const arrowRange = icon("arrow-range", ["arrow", "range", "between", "width", "span", "both"], [
    post(3, -0.75),
    post(21, 0.75),
    { line: RANGE },
    { line: RANGE, weight: 1.25, on: "filled" },
]);

export const chevronsDown = icon("chevrons-down", ["keyboard", "double", "arrow", "down", "chevrons", "expand"], [
    { move: { y: [0, 2, 0], duration: 450 }, parts: bold(head([5, 4.5], [12, 11.5], [19, 4.5])) },
    { move: { y: [0, 2, 0], duration: 450, delay: 100 }, parts: bold(head([5, 12.5], [12, 19.5], [19, 12.5])) },
]);

/* @__NO_SIDE_EFFECTS__ */ function swap(name: string, words: string[], up: boolean): IconDrawing {
    const turn = (x: number, y: number): [number, number] => (up ? [y, x] : [x, y]);
    const move = (by: number): Move => ({ ...(up ? { y: [0, by, 0] } : { x: [0, by, 0] }), duration: 550 });
    const one = `${head(turn(16.25, 3.25), turn(20, 7), turn(16.25, 10.75))}${soft([turn(4, 7), turn(19.5, 7)], true)}`;
    const two = `${head(turn(7.75, 13.25), turn(4, 17), turn(7.75, 20.75))}${soft([turn(20, 17), turn(4.5, 17)], true)}`;
    return icon(name, words, [{ move: move(1.25), parts: bold(one) }, { move: move(-1.25), parts: bold(two) }]);
}

export const swapHorizontal = swap("swap-horizontal", ["swap", "horiz", "horizontal", "exchange", "transfer", "switch"], false);
export const swapVertical = swap("swap-vertical", ["swap", "vert", "vertical", "exchange", "sort", "switch"], true);

/* @__NO_SIDE_EFFECTS__ */ function door(name: string, words: string[], out: boolean): IconDrawing {
    const x = (n: number) => (out ? n : 24 - n);
    const frame = soft([[x(9), 4], [x(4), 4, 3], [x(4), 20, 3], [x(9), 20]], true);
    const arrow = out ? `${head([16, 7], [21, 12], [16, 17])}M20.5 12H10` : `${head([10, 7], [15, 12], [10, 17])}M14.5 12H3`;
    return icon(name, words, [...bold(frame), { move: { x: [0, 2, 0], at: [0, 0.45, 1], duration: 550 }, parts: bold(arrow) }]);
}

export const login = door("login", ["login", "sign in", "enter", "account", "access"], false);
export const logout = door("logout", ["logout", "sign out", "exit", "leave", "account"], true);

const AUTO = "M9.75 14.75L12 9.25L14.25 14.75M10.75 12.75H13.25";

const ROUND = `M20.47 14.18A8.75 8.75 0 1 1 18.19 5.81L20.3 8${head([20.5, 3], [20.5, 8.5], [16, 8.5])}`;

export const refreshAuto = icon("refresh-auto", ["auto", "mode", "refresh", "automatic", "sync", "reload"], [
    // A nudge: a whole turn would sweep the head through the letter.
    { move: { rotate: [0, 40, 0], duration: 650 }, parts: bold(ROUND) },
    { line: AUTO },
]);

// The triangle of play, small.
const START = soft([[10, 8.9, 0.6], [15.8, 12.5, 0.6], [10, 16.1, 0.6]]);

export const restart = icon("restart", ["restart", "alt", "reboot", "replay", "again", "reset"], [
    { move: { rotate: [0, -360], duration: 700 }, parts: bold(`M12 4.5A8 8 0 1 1 4 12.5${head([14.75, 1.75], [12, 4.5], [14.75, 7.25])}`) },
    { line: START },
    { fill: START },
]);

const BACK = `M3.53 14.18A8.75 8.75 0 1 0 5.81 5.81L3.7 8${head([3.5, 3.5], [3.5, 8.5], [7.75, 8.5])}`;

export const history: IconDrawing = icon("history", ["history", "recent", "past", "clock", "time", "log"], [
    ...bold(BACK),
    ...bold("M12 9V12L14.5 13.75", { rotate: [0, 30, 0], origin: [12, 12], duration: 600 }),
]);

const POINT = "M9 15V10.5A2 2 0 0 1 13 10.5V13.5L17.6 14.4A2.4 2.4 0 0 1 19.5 17.2L19 19.3A2.5 2.5 0 0 1 16.6 21H13A3 3 0 0 1 10.8 20L7 16.2A1.4 1.4 0 0 1 9 14.3z";

const SWIPER = "M9.5 16V11.5A1.75 1.75 0 0 1 13 11.5V14.5L16.7 15.3A2.3 2.3 0 0 1 18.4 18L18 19.5A2.5 2.5 0 0 1 15.6 21.5H13A3 3 0 0 1 10.8 20.5L7.8 17.3A1.2 1.2 0 0 1 9.5 15.6z";

export const swipe = icon("swipe", ["swipe", "gesture", "slide", "drag", "finger", "touch"], [
    ...bold(`M4.5 5H18M7 2.5L4.5 5L7 7.5M15.5 2.5L18 5L15.5 7.5`),
    { move: { x: [0, -2.5, 2.5, 0], duration: 750 }, parts: [{ line: SWIPER }, { fill: SWIPER, on: "filled", away: { scale: 0.5, origin: [13, 18] } }] },
]);

export const tap = icon("tap", ["touch", "app", "tap", "click", "press", "finger"], [
    { move: { scale: [1, 1.12, 1], origin: [11, 10], duration: 600 }, parts: bold("M4.5 10A6.5 6.5 0 0 1 17.5 10") },
    { move: { y: [0, -1, 0], at: [0, 0.4, 1], duration: 500 }, parts: [{ line: POINT }, { fill: POINT, on: "filled", away: { scale: 0.5, origin: [13, 18] } }] },
]);

const PALM = "M6.5 13V6.5A1.75 1.75 0 0 1 10 6.5V4.75A1.75 1.75 0 0 1 13.5 4.75V5.75A1.75 1.75 0 0 1 17 5.75V8.25A1.75 1.75 0 0 1 20.5 8.25V15.5A6 6 0 0 1 14.5 21.5H13A6 6 0 0 1 8.5 19.5L4 14.5A1.7 1.7 0 0 1 6.5 12.2z";

const FINGERS = "M10 6.5V11.5M13.5 5V11.5M17 7V11.5";

// Solid, four fingers of their own with slots down to the palm.
const OPEN_HAND = "M5.75 12.25V6.4A1.375 1.375 0 0 1 8.5 6.4V12A0.75 0.75 0 0 0 10 12V4.4A1.375 1.375 0 0 1 12.75 4.4V12A0.75 0.75 0 0 0 14.25 12V5.4A1.375 1.375 0 0 1 17 5.4V12A0.75 0.75 0 0 0 18.5 12V7.9A1.375 1.375 0 0 1 21.25 7.9V15.5A6.25 6.25 0 0 1 15 21.75H13A6.5 6.5 0 0 1 8.3 19.6L3 13.9A1.6 1.6 0 0 1 5.3 11.8z";

export const hand = icon("hand", ["pan", "tool", "hand", "grab", "move", "palm", "stop"], [
    {
        move: { rotate: [0, -10, 7, 0], origin: [13.5, 20], duration: 650 },
        parts: [
            { line: PALM, on: "line" },
            { line: FINGERS, on: "line" },
            { on: "filled", away: { scale: 0.5, origin: [13, 17] }, parts: [{ fill: OPEN_HAND }] },
        ],
    },
]);

/* @__NO_SIDE_EFFECTS__ */ function thumb(name: string, words: string[], down: boolean): IconDrawing {
    const p = (x: number, y: number) => (down ? `${24 - x} ${24 - y}` : `${x} ${y}`);
    const palm = `M${p(7.5, 11)}L${p(10.8, 3.8)}A1.4 1.4 0 0 1 ${p(12, 3)}A2.5 2.5 0 0 1 ${p(14.5, 6)}L${p(13.8, 9.5)}L${p(18.5, 9.5)}A2.5 2.5 0 0 1 ${p(21, 12.5)}L${p(19.7, 18.8)}A2.8 2.8 0 0 1 ${p(17, 21)}L${p(7.5, 21)}z`;
    const cuff = `M${p(7.5, 11)}L${p(5, 11)}A2 2 0 0 0 ${p(3, 13)}L${p(3, 19)}A2 2 0 0 0 ${p(5, 21)}L${p(7.5, 21)}`;
    const solid = `M${p(9.5, 11)}L${p(11.6, 4)}A1 1 0 0 1 ${p(12.4, 3.2)}A2.5 2.5 0 0 1 ${p(14.5, 6)}L${p(13.8, 9.5)}L${p(18.5, 9.5)}A2.5 2.5 0 0 1 ${p(21, 12.5)}L${p(19.7, 18.8)}A2.8 2.8 0 0 1 ${p(17, 21)}L${p(9.5, 21)}z`;
    const sleeve = `M${p(3, 12)}A1 1 0 0 1 ${p(4, 11)}L${p(5, 11)}A1 1 0 0 1 ${p(6, 12)}L${p(6, 20)}A1 1 0 0 1 ${p(5, 21)}L${p(4, 21)}A1 1 0 0 1 ${p(3, 20)}z`;
    const at: [number, number] = down ? [17, 8] : [7, 16];
    return icon(name, words, [
        {
            move: { rotate: [0, -12, 3, 0], origin: at, duration: 600 },
            parts: [
                { line: palm, on: "line" },
                { line: cuff, on: "line" },
                { on: "filled", away: { scale: 0.6, origin: at }, parts: [{ fill: solid }, { line: solid }, { fill: sleeve }, { line: sleeve }] },
            ],
        },
    ]);
}

export const thumbUp = thumb("thumb-up", ["thumb", "up", "like", "approve", "good", "yes"], false);
export const thumbDown = thumb("thumb-down", ["thumb", "down", "dislike", "reject", "bad", "no"], true);

export const spinner = icon("spinner", ["progress", "activity", "loading", "busy", "wait", "spinner"], [
    { move: { rotate: [0, 360], duration: 800, ease: "linear" }, parts: bold("M12 3A9 9 0 1 1 3 12") },
]);

const RING = circle(12, 12, 9);

// The sign circle of info: a mark in the ring, cut out of the solid disc.
/* @__NO_SIDE_EFFECTS__ */ const sign = (name: string, words: string[], mark: Part[]) => icon(name, words, [
    { line: RING },
    { on: "line", parts: mark },
    { on: "filled", away: { scale: 0.6 }, cut: mark, parts: [{ fill: RING }] },
]);

export const help = sign("help", ["help", "question", "support", "faq", "unknown"], [
    {
        move: { rotate: [0, -12, 9, 0], origin: [12, 16.5], duration: 600 },
        parts: [{ line: "M9.5 9.5A2.5 2.5 0 1 1 12 12V13" }, { fill: circle(12, 16.5, 1.25) }],
    },
]);

export const alertCircle = sign("alert-circle", ["error", "alert", "exclamation", "warning", "problem"], [
    { move: { x: [0, -1, 1, -0.5, 0], duration: 500 }, parts: [{ line: "M12 7.5V12.5" }, { fill: circle(12, 16.25, 1.25) }] },
]);

export const checkCircle = sign("check-circle", ["check", "circle", "done", "success", "ok", "complete"], [
    { line: soft([[8, 12], [11, 15, 1], [16, 9.5]], true), move: { draw: [0, 1], duration: 450 } },
]);

export const closeCircle = sign("close-circle", ["cancel", "close", "circle", "remove", "clear", "fail"], [
    { move: { rotate: [0, 90], duration: 500 }, parts: [{ line: "M9 9L15 15" }, { line: "M15 9L9 15" }] },
]);

const TILT: Move = { rotate: [0, -16, 10, 0], duration: 600 };

export const block = icon("block", ["block", "ban", "forbidden", "denied", "disabled", "stop"], [
    { line: RING },
    { line: "M5.64 5.64L18.36 18.36", on: "line", move: TILT },
    {
        on: "filled",
        away: { scale: 0.6 },
        cut: [{ fill: "M8.96 6.84A6 6 0 0 1 17.16 15.04zM15.04 17.16A6 6 0 0 1 6.84 8.96z", move: TILT }],
        parts: [{ fill: RING }],
    },
]);

// Eight soft waves round a circle.
const BADGE = `M${Array.from({ length: 96 }, (_, i) => {
    const a = (i / 96) * 2 * Math.PI, far = 9.2 + 0.8 * Math.cos(8 * a);
    return `${Math.round((12 + far * Math.sin(a)) * 100) / 100} ${Math.round((12 - far * Math.cos(a)) * 100) / 100}`;
}).join("L")}z`;

const TICK: Part = { line: soft([[8.5, 12], [11, 14.5, 1], [15.5, 10]], true) };

// One wave on, the edge looks the same.
const WAVE = { rotate: [0, 45], duration: 650 };

export const verified = icon("verified", ["verified", "badge", "trusted", "official", "certified", "check"], [
    { line: BADGE, move: WAVE },
    { ...TICK, on: "line" },
    { on: "filled", away: { scale: 0.6 }, cut: [TICK], parts: [{ fill: BADGE, move: WAVE }] },
]);

const QCARD = softBox(8, 8, 21, 21, 3);

// Solid, the card behind stands clear of the front one, with round ends.
const UNDER = "M4.25 15.5V7.25A3 3 0 0 1 7.25 4.25H15.5";

const ASK: Part = {
    move: { rotate: [0, -12, 9, 0], origin: [14.5, 17.5], duration: 600 },
    parts: [{ line: "M12.6 12.6A1.9 1.9 0 1 1 14.5 14.5V15" }, { fill: circle(14.5, 18, 1.2) }],
};

export const quiz = icon("quiz", ["quiz", "question", "test", "exam", "trivia", "faq"], [
    { line: "M8 16H7A3 3 0 0 1 4 13V7A3 3 0 0 1 7 4H13A3 3 0 0 1 16 7V8", on: "line" },
    { on: "filled", away: { scale: 0.6, origin: [4, 4] }, parts: [{ line: UNDER, weight: 1.25 }] },
    { line: QCARD },
    { on: "line", parts: [ASK] },
    { on: "filled", away: { scale: 0.6, origin: [14.5, 14.5] }, cut: [ASK], parts: [{ fill: QCARD }] },
]);

const SCRIPT = "M2.5 5H11.5M7 2.5V5M9.5 5C9 8.5 6.5 11.5 2.5 13M4.8 8C5.8 10 7 11.3 8.8 12.2";

const LATIN = "M13 21L17 11.5L21 21M14.6 17.5H19.4";

const TILE = softBox(11, 11, 22, 22, 3);

export const translate = icon("translate", ["translate", "language", "letter", "localize", "international"], [
    ...bold(SCRIPT),
    { move: { y: [0, -1.5, 0], at: [0, 0.45, 1], duration: 550 }, parts: [
        { line: LATIN, on: "line" },
        { on: "filled", away: { scale: 0.5, origin: [16.5, 16.5] }, cut: [{ line: "M13.8 19.5L16.5 13.3L19.2 19.5M14.8 17.5H18.2", weight: 0.75 }], parts: [{ fill: TILE }] },
    ] },
]);

const PERSON = circle(12, 4.5, 2);

const BODY = softBox(10.25, 10.25, 13.75, 15.5, 1);

const LEGS = "M10.5 15.5L8.5 21M13.5 15.5L15.5 21";

/* @__NO_SIDE_EFFECTS__ */ const arm = (end: number, turn: number): Part => ({
    move: { rotate: [0, turn, 0], origin: [12, 10.5], duration: 600 },
    parts: bold(`M12 10.5L${end} 8.5`),
});

export const accessibility = icon("accessibility", ["accessibility", "new", "person", "human", "body", "inclusive"], [
    { move: { y: [0, -1, 0], duration: 600 }, parts: [{ line: PERSON }, { fill: PERSON }] },
    arm(3.5, 14),
    arm(20.5, -14),
    { line: "M12 10.5V15L8.5 21M12 15L15.5 21", on: "line" },
    { on: "filled", away: { scale: 0.5 }, parts: [{ fill: BODY }, { line: BODY }, { line: LEGS, weight: 1.5 }] },
]);

// Lighter than bold, so the short arrows keep a shaft.
/* @__NO_SIDE_EFFECTS__ */ const arrowTo = (by: number, line: string): Part => {
    const move = { x: [0, by, 0], duration: 550 };
    return { parts: [{ line, move }, { line, weight: 1.25, on: "filled", move }] };
};

const FRONT_HEAD = circle(7.75, 7.5, 3.5);

const FRONT = soft([[3, 15, 3.5], [12.5, 15, 3.5], [12.5, 21, 2], [3, 21, 2]]);

export const userSwitch = icon("user-switch", ["switch", "account", "user", "change", "profile", "swap"], [
    { line: FRONT_HEAD },
    { fill: FRONT_HEAD, on: "filled", away: { scale: 0.4, origin: [7.75, 7.5] } },
    { line: FRONT },
    { fill: FRONT, on: "filled", away: { scale: 0.5, origin: [7.75, 21] } },
    arrowTo(0.75, `M15.5 5H20.5${head([18.75, 2.75], [21, 5], [18.75, 7.25])}`),
    arrowTo(-0.5, `M21 14H17.25${head([19, 11.75], [16.75, 14], [19, 16.25])}`),
]);

/* @__NO_SIDE_EFFECTS__ */ const guard = (name: string, words: string[], line: Part[], holes: Part[]) => icon(name, words, [
    { line: SHIELD },
    { on: "line", parts: line },
    { on: "filled", away: { scale: 0.6 }, cut: holes, parts: [{ fill: SHIELD }] },
]);

const CHIN = circle(12, 8.75, 2.75);

const CHEST_LOW = soft([[8, 14, 2.4], [16, 14, 2.4], [16, 16, 0.8], [8, 16, 0.8]]);

const NOD = { y: [0, -1, 0.4, 0], at: [0, 0.4, 0.75, 1], duration: 550 };

export const shieldUser = guard(
    "shield-user",
    ["shield", "person", "user", "protected", "privacy", "security"],
    [{ fill: CHIN, move: NOD }, { line: CHEST_LOW }, { fill: CHEST_LOW }],
    [{ fill: CHIN, move: NOD }, { fill: CHEST_LOW }, { line: CHEST_LOW, weight: 0.5 }],
);

const COG = soft(/* @__PURE__ */ [0, 60, 120, 180, 240, 300].flatMap((turn) => [[-20, 3.6, 0.4], [-14, 5.4, 0.6], [14, 5.4, 0.6], [20, 3.6, 0.4]].map(([angle, far, r]): [number, number, number] => {
    const a = ((turn + angle - 90) * Math.PI) / 180;
    return [12 + far * Math.cos(a), 11.25 + far * Math.sin(a), r];
})));

const SPIN: Move = { rotate: [0, 60], origin: [12, 11.25], duration: 600 };

export const shieldSettings = guard(
    "shield-settings",
    ["admin", "panel", "settings", "shield", "security", "manage"],
    [{ move: SPIN, cut: [{ fill: circle(12, 11.25, 1.75) }], parts: [{ fill: COG }] }],
    [{ move: SPIN, cut: [{ fill: circle(12, 11.25, 1.75) }], parts: [{ fill: COG }] }],
);

export const smile = sign("smile", ["mood", "smile", "happy", "face", "emoji", "feeling"], [
    { move: { y: [0, -1, 0], duration: 500 }, parts: [{ fill: circle(9, 9.75, 1.4) }, { fill: circle(15, 9.75, 1.4) }] },
    { line: "M8.25 14.25Q12 18.25 15.75 14.25", move: { scale: [1, 1.18, 1], origin: [12, 15], duration: 500 } },
]);

const CONE = soft([[2.75, 21.25, 1.2], [7.5, 8.5, 1.5], [15.5, 16.5, 1.5]]);

/* @__NO_SIDE_EFFECTS__ */ const burst = (x: number, y: number, delay: number, parts: Part[]): Part => ({ move: { x: [0, -x, x * 0.6, 0], y: [0, -y, y * 0.6, 0], duration: 650, delay }, parts });

export const party = icon("party", ["celebration", "party", "confetti", "popper", "congrats", "event"], [
    {
        move: { x: [0, -1, 0.5, 0], y: [0, 1, -0.5, 0], duration: 650 },
        parts: [
            { line: CONE },
            { on: "filled", away: { scale: 0.5, origin: [3, 21] }, cut: [{ line: "M5 13L11 19", weight: 0.75 }], parts: [{ fill: CONE }] },
        ],
    },
    burst(1, -2, 0, bold("M12.5 10C12 7.5 15 7.5 15 5.5S16 3 17.5 3")),
    burst(2, -1, 60, bold("M16 13C17.5 11.5 19 12.5 21 11.5")),
    burst(0, -2, 40, [{ fill: circle(9, 3.5, 1.5) }]),
    burst(2, -2, 80, [{ fill: circle(20, 7, 1.5) }]),
    burst(2, 0, 100, [{ fill: circle(20, 18.5, 1.5) }]),
]);

const actions: IconDrawing[] = [
    arrowOutward, arrowRange, chevronsDown, swapHorizontal, swapVertical, login, logout, refreshAuto, restart, history, swipe, tap, hand, thumbUp, thumbDown,
    spinner, help, alertCircle, checkCircle, closeCircle, block, verified, quiz, translate, accessibility, userSwitch, shieldUser, shieldSettings, smile, party,
];
export default actions;
