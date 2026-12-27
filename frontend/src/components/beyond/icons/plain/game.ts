import type { IconDrawing, Move, Part } from "../drawing";
import { bold, circle, icon, SHIELD, soft } from "./style";

// Sword and hammer are drawn upright, then leant 45 degrees. Turned parts come from one function.

// A solid shape as big as its outline, with real holes.
/* @__NO_SIDE_EFFECTS__ */ const solid = (d: string, cut: Part[] = [], x = 12, y = 12): Part => ({
    on: "filled",
    away: { scale: 0.5, origin: [x, y] },
    cut,
    parts: [{ fill: d }, { line: d }],
});

/* @__NO_SIDE_EFFECTS__ */ const dot = (x: number, y: number, r: number): Part => ({ fill: circle(x, y, r) });

/* @__NO_SIDE_EFFECTS__ */ const num = (n: number) => Math.round(n * 100) / 100;

// `up` runs from the centre to the upper right, `side` across it.
/* @__NO_SIDE_EFFECTS__ */ const lean = (up: number, side: number): [number, number] => [num(12 + (up + side) * Math.SQRT1_2), num(12 + (side - up) * Math.SQRT1_2)];

/* @__NO_SIDE_EFFECTS__ */ const corner = (up: number, side: number, radius: number): [number, number, number] => [...lean(up, side), radius];

/* @__NO_SIDE_EFFECTS__ */ const leant = (up1: number, side1: number, up2: number, side2: number) => `M${lean(up1, side1).join(" ")}L${lean(up2, side2).join(" ")}`;

/* @__NO_SIDE_EFFECTS__ */ const pommel = (up: number, r: number) => dot(...lean(up, 0), r);

const BLADE = soft([corner(-3.5, -2, 0.8), corner(9.5, -2, 0.8), corner(12.5, 0, 0.6), corner(9.5, 2, 0.8), corner(-3.5, 2, 0.8)]);

export const sword = icon("sword", ["sword", "attack", "weapon", "blade", "fight", "battle"], [
    {
        move: { x: [0, -1.5, 1.25, 0], y: [0, 1.5, -1.25, 0], at: [0, 0.4, 0.65, 1], duration: 600 },
        parts: [
            { line: BLADE, on: "line" },
            solid(BLADE),
            { parts: bold(leant(-4, -4.75, -4, 4.75)) },
            { parts: bold(leant(-4.5, 0, -10, 0)) },
            pommel(-11, 1.9),
        ],
    },
]);

const RIM = "M12 6.25L16.5 8V11C16.5 14 14.8 16.2 12 17.75C9.2 16.2 7.5 14 7.5 11V8z";

export const shield = icon("shield", ["shield", "defence", "defense", "armor", "protect", "guard", "security"], [
    {
        move: { scale: [1, 1.1, 0.96, 1], at: [0, 0.4, 0.7, 1], duration: 500 },
        parts: [{ line: SHIELD }, { on: "filled", away: { scale: 0.6 }, cut: [{ line: RIM, weight: 0.75 }], parts: [{ fill: SHIELD }] }],
    },
]);

const HEAD = soft([corner(2.5, -6, 2.2), corner(8.25, -6, 2.2), corner(8.25, 6, 2.2), corner(2.5, 6, 2.2)]);

const HANDLE = leant(2.5, 0, -11.5, 0);

export const hammer = icon("hammer", ["hammer", "build", "tool", "forge", "smith", "craft"], [
    {
        move: { rotate: [0, -10, 7, -2, 0], at: [0, 0.35, 0.6, 0.8, 1], origin: lean(-11.5, 0), duration: 700 },
        parts: [{ line: HANDLE, weight: 1.25 }, { line: HANDLE, weight: 1.6, on: "filled" }, { line: HEAD }, solid(HEAD, [], 16, 8)],
    },
]);

const WALL = soft([[3, 3, 2.5], [21, 3, 2.5], [21, 21, 2.5], [3, 21, 2.5]]);

/* @__NO_SIDE_EFFECTS__ */ const slide = (by: number): Move => ({ x: [0, by, 0], duration: 650 });

// Bed joints stay, the upright ones slide in turn about.
const JOINTS: Part[] = [
    { line: "M3 9H21M3 15H21" },
    { line: "M12 3V9M12 15V21", move: slide(-2) },
    { line: "M8 9V15M16 9V15", move: slide(2) },
];

const MORTAR: Part[] = [
    { line: "M2 9H22M2 15H22", weight: 0.75 },
    { line: "M12 2V9M12 15V22", weight: 0.75, move: slide(-2) },
    { line: "M8 9V15M16 9V15", weight: 0.75, move: slide(2) },
];

export const bricks = icon("bricks", ["bricks", "wall", "build", "masonry", "block", "defence"], [
    { on: "line", parts: [{ line: WALL }, ...JOINTS] },
    solid(WALL, MORTAR),
]);

const CRANIUM = "M4 11A8 8 0 0 1 20 11C20 13.6 19 15.2 17.5 16.2V19A2 2 0 0 1 15.5 21H8.5A2 2 0 0 1 6.5 19V16.2C5 15.2 4 13.6 4 11z";

const PEEK: Move = { x: [0, -1, -1, 1, 1, 0], at: [0, 0.2, 0.4, 0.6, 0.8, 1], duration: 850 };

const NOSE = "M12 13.75L13.1 15.5H10.9z";

export const skull = icon("skull", ["skull", "death", "danger", "dead", "bones", "poison"], [
    { line: CRANIUM },
    { on: "line", parts: [{ move: PEEK, parts: [dot(8.75, 11.25, 2), dot(15.25, 11.25, 2)] }, { fill: NOSE }, { line: NOSE, weight: 0.5 }, { line: "M10 18.5V21M14 18.5V21" }] },
    solid(CRANIUM, [
        { move: PEEK, parts: [dot(8.75, 11.25, 2.25), dot(15.25, 11.25, 2.25)] },
        { fill: NOSE },
        { line: NOSE, weight: 0.5 },
        { line: "M10 18.5V23M14 18.5V23", weight: 0.75 },
    ]),
]);

const CUP = "M7 3H17V9A5 5 0 0 1 7 9z";

const HANDLES = "M7 5H4.5Q3.5 5 3.5 6C3.5 8.8 5 10.5 7.5 11M17 5H19.5Q20.5 5 20.5 6C20.5 8.8 19 10.5 16.5 11";

const STAND = soft([[9, 18, 1], [15, 18, 1], [16, 21, 0.8], [8, 21, 0.8]]);

// Five points, first one up.
const STAR = "M12 5.25L12.76 7.2L14.85 7.32L13.24 8.65L13.76 10.68L12 9.55L10.24 10.68L10.76 8.65L9.15 7.32L11.24 7.2z";

const SPIN: Move = { rotate: [0, 72], origin: [12, 8.25], duration: 700 };

export const trophy = icon("trophy", ["trophy", "cup", "winner", "award", "prize", "champion"], [
    { line: CUP },
    { on: "line", parts: [{ move: SPIN, parts: [{ fill: STAR }, { line: STAR, weight: 0.25 }] }] },
    solid(CUP, [{ move: SPIN, parts: [{ fill: STAR }, { line: STAR, weight: 0.4 }] }], 12, 14),
    { parts: bold(HANDLES) },
    { parts: bold("M12 14V18") },
    { fill: STAND },
    { line: STAND },
]);

/* @__NO_SIDE_EFFECTS__ */ const polar = (r: number, deg: number) => `${num(12 + r * Math.cos((deg * Math.PI) / 180))} ${num(12 + r * Math.sin((deg * Math.PI) / 180))}`;

/* @__NO_SIDE_EFFECTS__ */ const spikes = (part: (deg: number) => string) => [-90, -30, 30, 90, 150, 210].map(part).join("");

const STALKS = /* @__PURE__ */ spikes((deg) => `M${polar(5.5, deg)}L${polar(8.5, deg)}`);

const KNOBS = /* @__PURE__ */ spikes((deg) => {
    const [x, y] = polar(8.75, deg).split(" ").map(Number);
    return circle(x, y, 1.4);
});

const GERM = circle(12, 12, 5.5);

export const virus = icon("virus", ["virus", "germ", "infection", "disease", "sick", "microbe"], [
    { move: { rotate: [0, 60], duration: 700 }, parts: [{ parts: bold(STALKS) }, { fill: KNOBS }] },
    { line: GERM },
    { on: "line", parts: [dot(10.25, 10.75, 1.4), dot(13.75, 13.5, 1.1)] },
    solid(GERM, [dot(10, 10.5, 1.7), dot(14, 13.75, 1.4)]),
]);

// A third of a ring each, 60 degrees wide with 60 between.
const TREFOIL = /* @__PURE__ */ [-90, 30, 150]
    .map((deg) => `M${polar(4.75, deg - 30)}L${polar(9, deg - 30)}A9 9 0 0 1 ${polar(9, deg + 30)}L${polar(4.75, deg + 30)}A4.75 4.75 0 0 0 ${polar(4.75, deg - 30)}z`)
    .join("");

export const radiation = icon("radiation", ["radiation", "nuclear", "radioactive", "hazard", "toxic", "danger"], [
    { move: { rotate: [0, 120], duration: 800 }, parts: [{ line: TREFOIL }, solid(TREFOIL)] },
    dot(12, 12, 2.25),
]);

const DOLL = soft([
    [8.25, 11], [12.75, 11], [13.25, 13, 0.5], [18.5, 13, 1.75], [18.5, 16.5, 1.75], [13.75, 16.5, 0.6], [17, 21.25, 1.5], [13, 21.25, 1.25], [10.5, 18, 0.8],
    [8, 21.25, 1.25], [4, 21.25, 1.5], [7.25, 16.5, 0.6], [2.5, 16.5, 1.75], [2.5, 13, 1.75], [7.75, 13, 0.5],
]);

const NOGGIN = circle(10.5, 7.75, 5.25);

const EYES = "M7.25 6.75L9.25 8.75M9.25 6.75L7.25 8.75M11.75 6.75L13.75 8.75M13.75 6.75L11.75 8.75";

const STAB: Move = { x: [0, 1.5, -1, 0], y: [0, -1.5, 1, 0], at: [0, 0.45, 0.65, 1], duration: 650 };

const NEEDLE = "M20 8.5L15 13.5";

const AROUND: Part[] = [{ move: STAB, parts: [{ line: NEEDLE, weight: 1.75 }, dot(20, 8.5, 3)] }];

export const curse = icon("curse", ["curse", "hex", "voodoo", "doll", "pin", "jinx"], [
    {
        cut: AROUND,
        parts: [
            { on: "line", parts: [{ cut: [{ fill: NOGGIN }], parts: [{ line: DOLL }] }, { line: NOGGIN }, { line: EYES, weight: 0.65 }] },
            { on: "filled", away: { scale: 0.5, origin: [11, 12] }, cut: [{ line: EYES, weight: 0.75 }], parts: [{ fill: DOLL }, { line: DOLL }, { fill: NOGGIN }, { line: NOGGIN }] },
        ],
    },
    { move: STAB, parts: [{ line: NEEDLE, weight: 0.75 }, dot(20, 8.5, 2)] },
]);

// One horn points up: a disc with a smaller one bitten out, further out. The others are it turned.
// Line draws the rim of each as an open arc.
const HORNS = /* @__PURE__ */ [
    "M14.15 4.43A3.75 3.75 0 1 1 9.85 4.43",
    "M17.48 17.65A3.75 3.75 0 1 1 19.64 13.92",
    "M4.36 13.92A3.75 3.75 0 1 1 6.52 17.65",
].map((arc, i) => {
    const at = (far: number): [number, number] => {
        const [x, y] = polar(far, i * 120 - 90).split(" ").map(Number);
        return [x, y];
    };
    return { arc, horn: circle(...at(4.75), 5.25), bite: circle(...at(7.25), 3.5), out: at(1) };
});

/* @__NO_SIDE_EFFECTS__ */ const spread = ([x, y]: [number, number]): Move => ({ x: [0, num(x - 12), 0], y: [0, num(y - 12), 0], at: [0, 0.45, 1], duration: 650 });

export const contagious = icon("contagious", ["contagious", "biohazard", "infection", "spread", "outbreak", "hazard"], [
    {
        cut: [dot(12, 12, 1.75)],
        parts: /* @__PURE__ */ HORNS.map(({ arc, horn, bite, out }): Part => ({
            move: spread(out),
            parts: [
                { on: "line", line: arc },
                { on: "filled", cut: [{ fill: bite }], parts: [{ fill: horn }] },
            ],
        })),
    },
]);

const FACE = "M5 9Q5 7.5 6.5 7C10 5.8 14 5.8 17.5 7Q19 7.5 19 9V13C19 17 16 19.8 12 21.5C8 19.8 5 17 5 13z";

/* @__NO_SIDE_EFFECTS__ */ const horn = (side: number): Part => {
    const x = (n: number) => 12 + side * n;
    const d = `M${x(6.5)} 8.5C${x(9.5)} 7.5 ${x(9.5)} 4.5 ${x(8.5)} 2.5C${x(7.5)} 4.5 ${x(5.5)} 5.5 ${x(3)} 6.5z`;
    return { move: { rotate: [0, side * 14, side * -4, 0], at: [0, 0.4, 0.75, 1], origin: [x(5), 7.5], duration: 600 }, parts: [{ fill: d }, { line: d, weight: 0.75 }] };
};

const GLARE = "M7.75 10.5L11 12.5Q10.5 14 9 13.75Q7.5 13.25 7.75 10.5zM16.25 10.5L13 12.5Q13.5 14 15 13.75Q16.5 13.25 16.25 10.5z";

const FANGS = "M9 16.25L10.5 17.75L12 16.5L13.5 17.75L15 16.25";

export const vengeance = icon("vengeance", ["vengeance", "revenge", "demon", "mask", "rage", "evil"], [
    horn(-1),
    horn(1),
    { line: FACE },
    { on: "line", parts: [{ fill: GLARE }, { line: GLARE, weight: 0.25 }, { line: FANGS, weight: 0.75 }] },
    solid(FACE, [{ fill: GLARE }, { line: GLARE, weight: 0.5 }, { line: FANGS, weight: 0.8 }], 12, 14),
]);

const BOARD = circle(11, 13, 8);

const HIT: Move = { x: [0, 1.6, -0.6, 0.3, 0], y: [0, -1.6, 0.6, -0.3, 0], at: [0, 0.45, 0.65, 0.82, 1], duration: 700 };

// The shaft ends in the middle, the flights are behind the board's edge.
const ARROW = "M11 13L20 4M17.5 3V6.5H21";

const CLEAR: Part[] = [{ move: HIT, parts: [{ line: ARROW, weight: 2 }] }];

export const target = icon("target", ["target", "goal", "archery", "arrow", "aim", "bullseye"], [
    {
        cut: CLEAR,
        parts: [
            { on: "line", parts: [{ line: BOARD }, { line: circle(11, 13, 3.75) }] },
            { on: "filled", away: { scale: 0.5, origin: [11, 13] }, cut: [{ line: circle(11, 13, 4.5), weight: 0.85 }], parts: [{ fill: BOARD }, { line: BOARD }] },
        ],
    },
    { move: HIT, parts: [{ line: ARROW }, { line: ARROW, weight: 1.25, on: "filled" }] },
    { fill: circle(11, 13, 1.5), on: "line" },
]);

const JEWEL = soft([[7, 4, 1], [17, 4, 1], [21.5, 9.5, 1], [12, 21, 1], [2.5, 9.5, 1]]);

const FACETS = "M8.5 9.5L12 19.5L15.5 9.5";

export const gem = icon("gem", ["gem", "jewel", "diamond", "crystal", "treasure", "premium"], [
    {
        move: { rotate: [0, -11, 8, -3, 0], at: [0, 0.3, 0.6, 0.82, 1], origin: [12, 19], duration: 750 },
        parts: [
            { on: "line", parts: [{ line: JEWEL }, { line: `M3 9.5H21${FACETS}`, weight: 0.75 }] },
            solid(JEWEL, [{ line: `M1 9.5H23${FACETS}`, weight: 0.75 }]),
        ],
    },
]);

const HEART = "M12 11C9 9.2 7 7.5 7 5.6C7 4.1 8.2 3 9.5 3C10.6 3 11.5 3.6 12 4.5C12.5 3.6 13.4 3 14.5 3C15.8 3 17 4.1 17 5.6C17 7.5 15 9.2 12 11z";

const BOWL = "M3 15H21C20.5 18.5 16.8 21 12 21C7.2 21 3.5 18.5 3 15z";

export const sacrifice = icon("sacrifice", ["sacrifice", "offering", "heart", "bowl", "give", "ritual"], [
    { move: { y: [0, -1.75, 0.5, 0], at: [0, 0.45, 0.75, 1], duration: 750 }, parts: [{ line: HEART }, solid(HEART, [], 12, 7)] },
    { line: BOWL },
    solid(BOWL, [], 12, 18),
]);

const game: IconDrawing[] = [sword, shield, hammer, bricks, skull, trophy, virus, radiation, curse, contagious, vengeance, target, gem, sacrifice];
export default game;
