import type { IconDrawing, Move, Part } from "../drawing";
import { bold, circle, icon, soft, softBox } from "./style";

// The leant ones are drawn upright, then turned 45 degrees.

/* @__NO_SIDE_EFFECTS__ */ const num = (n: number) => Math.round(n * 100) / 100;

// `up` runs from the centre to the upper right, `side` across it.
/* @__NO_SIDE_EFFECTS__ */ const lean = (up: number, side: number): [number, number] => [num(12 + (up + side) * Math.SQRT1_2), num(12 + (side - up) * Math.SQRT1_2)];

/* @__NO_SIDE_EFFECTS__ */ const at = (up: number, side: number) => lean(up, side).join(" ");

/* @__NO_SIDE_EFFECTS__ */ const corner = (up: number, side: number, radius: number): [number, number, number] => [...lean(up, side), radius];

/* @__NO_SIDE_EFFECTS__ */ const leant = (up1: number, side1: number, up2: number, side2: number) => `M${at(up1, side1)}L${at(up2, side2)}`;

/* @__NO_SIDE_EFFECTS__ */ const dot = (x: number, y: number, r: number): Part => ({ fill: circle(x, y, r) });

// A solid shape as big as its outline, with real holes.
/* @__NO_SIDE_EFFECTS__ */ const solid = (d: string, cut: Part[] = [], x = 12, y = 12): Part => ({
    on: "filled",
    away: { scale: 0.5, origin: [x, y] },
    cut,
    parts: [{ fill: d }, { line: d }],
});

const SPANNER = `M${at(10.02, -2.25)}A5.5 5.5 0 0 0 ${at(-0.02, -2.25)}L${at(-9, -2.25)}A2.25 2.25 0 0 0 ${at(-9, 2.25)}L${at(-0.02, 2.25)}A5.5 5.5 0 0 0 ${at(10.02, 2.25)}L${at(5.5, 2.25)}A2.25 2.25 0 0 1 ${at(5.5, -2.25)}z`;

export const wrench = icon("wrench", ["wrench", "spanner", "tool", "repair", "settings", "fix"], [
    {
        move: { rotate: [0, -13, 9, 0], at: [0, 0.35, 0.7, 1], origin: lean(5, 0), duration: 700 },
        parts: [{ line: SPANNER }, solid(SPANNER)],
    },
]);

// One half of the capsule, `end` is 1 for the upper one. Its seam stands `gap` off the middle.
/* @__NO_SIDE_EFFECTS__ */ const half = (end: number, gap: number) =>
    `M${at(end * gap, -4.5)}L${at(end * 6.25, -4.5)}A4.5 4.5 0 0 ${end > 0 ? 1 : 0} ${at(end * 6.25, 4.5)}L${at(end * gap, 4.5)}z`;

/* @__NO_SIDE_EFFECTS__ */ const apart = (end: number): Move => ({ x: [0, end * 0.9, 0], y: [0, end * -0.9, 0], at: [0, 0.45, 1], duration: 600 });

/* @__NO_SIDE_EFFECTS__ */ const capsule = (end: number): Part => ({
    move: apart(end),
    parts: [{ line: half(end, 0), on: "line" }, solid(half(end, 1.75), [], 12 + end * 4, 12 - end * 4)],
});

export const pill = icon("pill", ["pill", "capsule", "medicine", "drug", "pharmacy", "health"], [capsule(1), capsule(-1)]);

const BARREL = soft([corner(-4, -3.5, 1.5), corner(6, -3.5, 1.5), corner(6, 3.5, 1.5), corner(-4, 3.5, 1.5)]);

const SCALE = `${leant(-0.5, -3.5, -0.5, -0.5)}${leant(2.75, -3.5, 2.75, -0.5)}`;

const PUSH: Move = { x: [0, 1.4, 1.4, 0], y: [0, -1.4, -1.4, 0], at: [0, 0.4, 0.6, 1], duration: 800 };

export const syringe = icon("syringe", ["syringe", "injection", "vaccine", "needle", "shot", "medical"], [
    { line: BARREL },
    { line: leant(6, 0, 12.25, 0) },
    { line: leant(-4, -5, -4, 5) },
    { on: "line", parts: [{ line: SCALE }] },
    solid(BARREL, [{ line: `${leant(-0.5, -5, -0.5, -0.25)}${leant(2.75, -5, 2.75, -0.25)}`, weight: 0.75 }], 13, 11),
    // The rod runs on into the barrel, so it stays in it as it is pushed.
    { cut: [{ fill: BARREL }], parts: [{ move: PUSH, parts: bold(leant(-2, 0, -10.5, 0)) }] },
    { move: PUSH, parts: bold(leant(-10.5, -3, -10.5, 3)) },
]);

const EARS = "M6 3H4V8A5.5 5.5 0 0 0 15 8V3H13";

const HOSE = "M9.5 13.5V16A4.5 4.5 0 0 0 18.5 16V12";

const BEAT: Move = { scale: [1, 1.2, 1, 1.12, 1], at: [0, 0.2, 0.45, 0.65, 1], origin: [18.5, 10], duration: 750 };

export const stethoscope = icon("stethoscope", ["stethoscope", "doctor", "medical", "health", "checkup", "nurse"], [
    { parts: bold(EARS) },
    { parts: bold(HOSE) },
    {
        move: BEAT,
        parts: [
            { line: circle(18.5, 10, 2.5), on: "line" },
            solid(circle(18.5, 10, 2.5), [dot(18.5, 10, 1)], 18.5, 10),
        ],
    },
]);

const PLASTER = `M${at(-6, -4.75)}L${at(6, -4.75)}A4.75 4.75 0 0 1 ${at(6, 4.75)}L${at(-6, 4.75)}A4.75 4.75 0 0 1 ${at(-6, -4.75)}z`;

const ACROSS = [-1.75, 1.75];

/* @__NO_SIDE_EFFECTS__ */ const pores = (r: number): Part[] => ACROSS.map((side) => dot(...lean(0, side), r));

const PAD = `${leant(3.75, -4.75, 3.75, 4.75)}${leant(-3.75, -4.75, -3.75, 4.75)}`;

export const bandage = icon("bandage", ["bandage", "plaster", "band aid", "injury", "heal", "first aid"], [
    {
        move: { rotate: [0, -10, 7, -3, 0], duration: 650 },
        parts: [
            { line: PLASTER, on: "line" },
            { on: "line", parts: [{ line: PAD }, { parts: /* @__PURE__ */ pores(1.2) }] },
            solid(PLASTER, [{ line: `${leant(3.75, -6.5, 3.75, 6.5)}${leant(-3.75, -6.5, -3.75, 6.5)}`, weight: 0.75 }, { parts: /* @__PURE__ */ pores(1.3) }]),
        ],
    },
]);

const BOARD = soft([[12, 3.5, 1.5], [22, 8.5, 1.5], [12, 13.5, 1.5], [2, 8.5, 1.5]]);

const SKULLCAP = "M6 11V16.5C6 18.5 8.7 20 12 20C15.3 20 18 18.5 18 16.5V11";

export const graduationCap = icon("graduation-cap", ["graduation", "cap", "education", "school", "study", "university"], [
    { line: BOARD },
    solid(BOARD, [], 12, 8.5),
    { line: SKULLCAP, on: "line" },
    {
        on: "filled",
        away: { scale: 0.5, origin: [12, 16] },
        cut: [{ line: BOARD, weight: 2.5 }, { fill: BOARD }],
        parts: [{ fill: `${SKULLCAP}L12 8z` }, { line: SKULLCAP }],
    },
    {
        move: { rotate: [0, 10, -6, 2, 0], origin: [20.5, 9], duration: 750 },
        parts: [{ line: "M20.5 9V15.5" }, dot(20.5, 16.25, 1.4)],
    },
]);

const STRIP = soft([corner(-9.75, -4, 2), corner(9.75, -4, 2), corner(9.75, 4, 2), corner(-9.75, 4, 2)]);

const MARKS = `${leant(-4.5, -4, -4.5, -0.75)}${leant(0, -4, 0, 0.25)}${leant(4.5, -4, 4.5, -0.75)}`;

const CUTS = `${leant(-4.5, -6, -4.5, -0.75)}${leant(0, -6, 0, 0.25)}${leant(4.5, -6, 4.5, -0.75)}`;

export const ruler = icon("ruler", ["ruler", "measure", "length", "size", "scale", "distance"], [
    {
        move: { x: [0, -1, 0.9, 0], y: [0, 1, -0.9, 0], at: [0, 0.35, 0.7, 1], duration: 700 },
        parts: [{ line: STRIP }, { line: MARKS, on: "line" }, solid(STRIP, [{ line: CUTS, weight: 0.8 }])],
    },
]);

const CASE = softBox(4.5, 3, 19.5, 21, 3.5);

const SCREEN = softBox(8.5, 7, 15.5, 9.5, 0.5);

/* @__NO_SIDE_EFFECTS__ */ const keys = (r: number): Part[] => [13.5, 17].flatMap((y, row) =>
    [8.25, 12, 15.75].map((x, col): Part => ({ fill: circle(x, y, r), move: { scale: [1, 0.4, 1], origin: [x, y], duration: 350, delay: (row * 3 + col) * 110 } })));

export const calculator = icon("calculator", ["calculator", "math", "calculate", "numbers", "sum", "accounting"], [
    { line: CASE },
    { on: "line", parts: [{ line: SCREEN }, { fill: SCREEN }, { parts: /* @__PURE__ */ keys(1.15) }] },
    solid(CASE, [{ line: SCREEN }, { fill: SCREEN }, { parts: /* @__PURE__ */ keys(1.3) }]),
]);

const TUBE = softBox(7, 3, 12, 11.5, 1.5);

const FOCUS: Move = { y: [0, 1.5, -0.5, 0], at: [0, 0.4, 0.75, 1], duration: 700 };

export const microscope = icon("microscope", ["microscope", "science", "lab", "research", "biology", "zoom"], [
    { parts: bold("M4 21H20") },
    { parts: bold("M12.5 6.5C16.5 6.75 19 9.75 19 13.75C19 17 17.5 19.5 15 21") },
    { parts: bold("M5.5 17H13.5") },
    { move: FOCUS, parts: [{ line: TUBE }, solid(TUBE, [], 9.5, 7), { parts: bold("M9.5 11.5V13") }] },
]);

// Recurved tips, a string drawn a little, the arrow head clear of the limb.
const LIMBS = "M5 3.5C6 2.5 7.5 2.5 9 3.5C12.5 5.5 14 8.5 14 12C14 15.5 12.5 18.5 9 20.5C7.5 21.5 6 21.5 5 20.5";

const STRING = "M9 3.5L5.5 12L9 20.5";

const SHAFT = "M5.5 12H18.5M3 9.5L5.5 12L3 14.5";

const TIP = soft([[22, 12, 0.5], [18, 8.75, 0.5], [18, 15.25, 0.5]]);

export const bow = icon("bow", ["bow", "arrow", "archery", "ranger", "shoot", "weapon"], [
    {
        move: { x: [0, -1.25, 0.75, 0], at: [0, 0.45, 0.65, 1], duration: 650 },
        parts: [
            { parts: bold(LIMBS) },
            { line: STRING, weight: 0.8 },
            { line: SHAFT },
            { fill: TIP },
            { line: TIP, weight: 0.5 },
        ],
    },
]);

// The axe sits a little down of the leant frame, so head and handle share the box.
/* @__NO_SIDE_EFFECTS__ */ const low = (up: number, side: number) => {
    const [x, y] = lean(up, side);
    return `${num(x + 0.75)} ${num(y + 1.75)}`;
};

// Flat back on the handle, flaring to a wide curved edge.
const BIT = `M${low(6, 0)}Q${low(4.75, -3.5)} ${low(8.75, -6.75)}C${low(6.5, -10.75)} ${low(0, -10.75)} ${low(-3, -6.75)}Q${low(1.75, -3.5)} ${low(0.5, 0)}z`;

const HAFT = `M${low(-10, 0)}L${low(9.5, 0)}`;

export const axe = icon("axe", ["axe", "hatchet", "chop", "lumber", "weapon", "wood"], [
    {
        move: { rotate: [0, -8, 8, 0], at: [0, 0.4, 0.7, 1], origin: [7, 19], duration: 700 },
        parts: [{ line: HAFT, weight: 1.25 }, { line: HAFT, weight: 1.5, on: "filled" }, { line: BIT }, solid(BIT, [], 9, 8)],
    },
]);

// A round helm with a T shaped opening, wide at the eyes and open down to the chin.
const HELM = soft([
    [3.5, 3, 8.5], [20.5, 3, 8.5], [20.5, 18.5, 1.5], [15, 21.5, 1], [14.5, 15, 0.8], [17.5, 13.5, 1], [17.5, 9, 1.5],
    [6.5, 9, 1.5], [6.5, 13.5, 1], [9.5, 15, 0.8], [9, 21.5, 1], [3.5, 18.5, 1.5],
]);

export const helmet = icon("helmet", ["helmet", "knight", "armor", "armour", "medieval", "visor"], [
    {
        move: { y: [0, -1, 0.3, 0], at: [0, 0.4, 0.75, 1], duration: 550 },
        parts: [{ line: HELM }, solid(HELM, [], 12, 14)],
    },
]);

// A broad keep with three merlons and a flag on the middle one.
const KEEP = soft([
    [3, 21, 1.5], [3, 9, 0.6], [6.5, 9, 0.6], [6.5, 12.5, 0.5], [10.25, 12.5, 0.5], [10.25, 9, 0.6], [13.75, 9, 0.6],
    [13.75, 12.5, 0.5], [17.5, 12.5, 0.5], [17.5, 9, 0.6], [21, 9, 0.6], [21, 21, 1.5],
]);

const GATE = "M9.75 21V18.25A2.25 2.25 0 0 1 14.25 18.25V21";

const FLAG = soft([[12, 3, 0.4], [17, 4.75, 0.4], [12, 6.5, 0.4]]);

export const castle = icon("castle", ["castle", "fortress", "tower", "kingdom", "medieval", "stronghold"], [
    { line: KEEP },
    { line: GATE, on: "line" },
    solid(KEEP, [{ fill: `${GATE}V23H9.75z` }, { line: `${GATE}V23H9.75z`, weight: 0.5 }], 12, 15),
    { line: "M12 3V9" },
    { move: { y: [0, 1.25, -0.25, 0], at: [0, 0.35, 0.8, 1], duration: 700 }, parts: [{ fill: FLAG }, { line: FLAG }] },
]);

const LID = "M3 11V9.5A5.5 5.5 0 0 1 8.5 4H15.5A5.5 5.5 0 0 1 21 9.5V11z";

const TRUNK = soft([[3, 11], [21, 11], [21, 20, 2.5], [3, 20, 2.5]]);

const HASP = softBox(10.25, 10, 13.75, 14, 1);

const HOLE = circle(12, 12, 1);

const LIFT: Move = { y: [0, -1.75, -1.75, 0], at: [0, 0.35, 0.65, 1], duration: 800 };

export const chest = icon("chest", ["chest", "treasure", "loot", "box", "reward", "storage"], [
    { line: TRUNK, on: "line" },
    {
        on: "filled",
        away: { scale: 0.6, origin: [12, 16] },
        cut: [{ line: "M1 11H23" }, { move: LIFT, parts: [{ fill: HASP }, { line: HASP, weight: 1.75 }] }],
        parts: [{ fill: TRUNK }, { line: TRUNK }],
    },
    {
        move: LIFT,
        parts: [
            { line: LID, on: "line" },
            { on: "filled", away: { scale: 0.6, origin: [12, 7] }, cut: [{ line: "M1 11H23" }, { fill: HASP }, { line: HASP, weight: 1.75 }], parts: [{ fill: LID }, { line: LID }] },
            { on: "line", parts: [{ line: HASP }, { fill: HASP }] },
            { on: "filled", cut: [{ fill: HOLE }], parts: [{ fill: HASP }, { line: HASP }] },
        ],
    },
]);

const BOTTLE = "M9.5 7.5V9.55A6 6 0 1 0 14.5 9.55V7.5";

const CORK = softBox(9, 3, 15, 4, 0.5);

const LIQUID = "M8.25 15Q10.1 13.75 12 15T15.75 15A3.75 3.75 0 0 1 8.25 15z";

// Filled: the hole of the flask, and the liquid that fills it from below.
const HOLLOW = "M10.5 8H13.5V10.23A5 5 0 1 1 10.5 10.23z";

const POOL = "M6.85 15Q9.4 13.75 12 15T17.15 15A5.15 5.15 0 0 1 6.85 15z";

const SLOSH: Move = { rotate: [0, 14, -10, 5, 0], origin: [12, 15], duration: 850 };

export const potion = icon("potion", ["potion", "magic", "elixir", "brew", "mana", "bottle"], [
    { line: BOTTLE },
    { line: CORK },
    { fill: CORK },
    { on: "line", parts: [{ move: SLOSH, parts: [{ fill: LIQUID }, { line: LIQUID, weight: 0.5 }] }] },
    { on: "filled", away: { scale: 0.6, origin: [12, 15] }, cut: [{ fill: HOLLOW }], parts: [{ fill: `${BOTTLE}z` }, { line: `${BOTTLE}z` }] },
    { on: "filled", away: { scale: 0.6, origin: [12, 18] }, parts: [{ move: SLOSH, parts: [{ fill: POOL }] }] },
]);

const CORONET = soft([[5.5, 16.5, 1], [3.75, 7, 0.5], [8.5, 11, 0.5], [12, 5, 0.5], [15.5, 11, 0.5], [20.25, 7, 0.5], [18.5, 16.5, 1]]);

export const crown = icon("crown", ["crown", "king", "queen", "royal", "premium", "leader"], [
    {
        move: { y: [0, -1.5, 0.4, 0], rotate: [0, -6, 3, 0], at: [0, 0.4, 0.75, 1], origin: [12, 18], duration: 650 },
        parts: [
            { line: CORONET },
            solid(CORONET, [], 12, 12),
            dot(3.75, 6.5, 1.75),
            dot(12, 4.25, 1.75),
            dot(20.25, 6.5, 1.75),
        ],
    },
    { parts: bold("M5.5 20.5H18.5") },
]);

const DISC = circle(12, 16, 5);

const RIBBONS = soft([[5, 3, 0.5], [9, 3, 0.5], [12, 8], [15, 3, 0.5], [19, 3, 0.5], [14, 11.5], [10, 11.5]]);

const STAR = "M12 13.2L12.79 15.11L14.85 15.27L13.28 16.62L13.76 18.63L12 17.55L10.24 18.63L10.72 16.62L9.15 15.27L11.21 15.11z";

export const medal = icon("medal", ["medal", "award", "prize", "winner", "achievement", "badge"], [
    {
        move: { rotate: [0, 9, -6, 3, 0], origin: [12, 3], duration: 800 },
        parts: [
            { cut: [{ fill: DISC }], parts: [{ line: RIBBONS, on: "line" }] },
            { on: "filled", away: { scale: 0.6, origin: [12, 6] }, cut: [{ fill: DISC }, { line: DISC, weight: 2.5 }], parts: [{ fill: RIBBONS }, { line: RIBBONS }] },
            { line: DISC },
            { on: "line", parts: [{ fill: STAR }, { line: STAR, weight: 0.25 }] },
            solid(DISC, [{ fill: STAR }, { line: STAR, weight: 0.4 }], 12, 16),
        ],
    },
]);

const gear: IconDrawing[] = [
    wrench, pill, syringe, stethoscope, bandage, graduationCap, ruler, calculator, microscope, bow, axe, helmet, castle, chest, potion, crown, medal,
];
export default gear;
