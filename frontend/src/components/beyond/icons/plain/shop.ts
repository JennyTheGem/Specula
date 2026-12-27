import type { IconDrawing, Move, Part } from "../drawing";
import { bold, circle, icon, soft, softBox } from "./style";

const POCKET = "M3 7A1.5 1.5 0 0 0 4.5 8.5H18A3 3 0 0 1 21 11.5V17.5A3 3 0 0 1 18 20.5H6A3 3 0 0 1 3 17.5V7";
const CLASP = soft([[21, 12], [15.5, 12, 2.5], [15.5, 17, 2.5], [21, 17]], true);
const STUD: Part = { fill: circle(17.75, 14.5, 1.1) };
// The legs run on into the pocket, so the flap stays in it as it lifts.
const FLAP: Part = {
    cut: [{ fill: "M0 8.5H24V24H0z" }],
    parts: [{ line: "M3 11V6A2.5 2.5 0 0 1 5.5 3.5H16A2 2 0 0 1 18 5.5V11", move: { y: [0, -1.5, 0.3, 0], at: [0, 0.4, 0.75, 1], duration: 600 } }],
};

export const wallet = icon("wallet", ["wallet", "money", "purse", "balance", "funds", "payment"], [
    FLAP,
    { line: POCKET },
    { on: "line", parts: [{ line: CLASP }, STUD] },
    { on: "filled", away: { scale: 0.6, origin: [12, 14.5] }, cut: [{ line: CLASP }, STUD], parts: [{ fill: POCKET }] },
]);

const FRONT = circle(9, 15, 6);
const BEHIND = circle(15, 9, 6);
// What shows of the back coin, a gap off the front one.
const RIM = "M10.09 5.56A6 6 0 1 1 18.44 13.91";
const MARK: Part = { fill: soft([[9, 12, 0.6], [12, 15, 0.6], [9, 18, 0.6], [6, 15, 0.6]]) };
const FLIP: Move = { y: [0, -1.5, 0.3, 0], at: [0, 0.4, 0.75, 1], duration: 600 };

export const coin = icon("coin", ["coin", "coins", "money", "cash", "token", "credits"], [
    { line: RIM, on: "line" },
    { on: "filled", away: { scale: 0.6, origin: [15, 9] }, cut: [{ move: FLIP, parts: [{ fill: FRONT }, { line: FRONT, weight: 2.5 }] }], parts: [{ fill: BEHIND }, { line: BEHIND }] },
    {
        move: FLIP,
        parts: [
            { line: FRONT },
            { ...MARK, on: "line" },
            { on: "filled", away: { scale: 0.6, origin: [9, 15] }, cut: [MARK], parts: [{ fill: FRONT }] },
        ],
    },
]);

const SLIP = soft([[5, 3, 2.5], [19, 3, 2.5], [19, 21, 0.6], [16.67, 19, 0.6], [14.33, 21, 0.6], [12, 19, 0.6], [9.67, 21, 0.6], [7.33, 19, 0.6], [5, 21, 0.6]]);
const PRINT: Part[] = [
    { line: "M9 8H15", move: { draw: [1, 0, 1], at: [0, 0.05, 1], duration: 600 } },
    { line: "M9 12.5H13", move: { draw: [1, 0, 0, 1], at: [0, 0.05, 0.4, 1], duration: 800 } },
];

export const receipt = icon("receipt", ["receipt", "bill", "invoice", "order", "purchase", "ticket"], [
    { line: SLIP },
    { on: "line", parts: PRINT },
    { on: "filled", away: { scale: 0.6 }, cut: PRINT, parts: [{ fill: SLIP }] },
]);

/* @__NO_SIDE_EFFECTS__ */ const ring = (x: number, y: number, by: number): Part => ({
    move: { y: [0, by, 0], at: [0, 0.45, 1], duration: 550 },
    parts: [
        { line: circle(x, y, 2.75) },
        { fill: circle(x, y, 2.75), on: "filled", away: { scale: 0.5, origin: [x, y] } },
    ],
});

export const percent = icon("percent", ["percent", "percentage", "discount", "sale", "offer", "rate"], [
    ...bold("M19 5L5 19"),
    ring(7, 7, 1.5),
    ring(17, 17, -1.5),
]);

const LID = softBox(3, 8, 21, 12, 1.5);
const TUB = soft([[5, 12], [5, 21, 2.5], [19, 21, 2.5], [19, 12]], true);
const BASE = soft([[5, 15.5, 0.4], [19, 15.5, 0.4], [19, 21, 2.5], [5, 21, 2.5]]);
const BOW = "M12 8C9.5 8 7.5 7.25 7.5 5.25A2.25 2.25 0 0 1 9.75 3C11.25 3 12 5.5 12 8C12 5.5 12.75 3 14.25 3A2.25 2.25 0 0 1 16.5 5.25C16.5 7.25 14.5 8 12 8z";
const BAND: Part = { line: "M12 8V12" };

export const gift = icon("gift", ["gift", "present", "box", "reward", "birthday", "bonus"], [
    { on: "line", parts: [{ line: TUB }, { line: "M12 12V21" }] },
    { on: "filled", away: { scale: 0.6, origin: [12, 21] }, cut: [{ line: "M12 14V22" }], parts: [{ fill: BASE }, { line: BASE }] },
    {
        move: { y: [0, -1.5, 0.3, 0], at: [0, 0.4, 0.8, 1], duration: 650 },
        parts: [
            { line: BOW },
            { line: LID, on: "line" },
            { ...BAND, on: "line" },
            { on: "filled", away: { scale: 0.6, origin: [12, 10] }, cut: [{ line: "M12 8V14" }], parts: [{ fill: LID }, { line: LID }] },
        ],
    },
]);

const SACK = soft([[5, 8, 1.5], [19, 8, 1.5], [20, 21, 2.5], [4, 21, 2.5]]);
const HANDLE = "M8.5 11.5V6.5A3.5 3.5 0 0 1 15.5 6.5V11.5";
const PULL: Move = { y: [0, -1.5, 0.4, 0], at: [0, 0.4, 0.75, 1], duration: 600 };

export const bag = icon("bag", ["bag", "shopping", "shop", "purchase", "tote", "buy"], [
    { line: SACK, on: "line" },
    { on: "line", parts: [{ line: HANDLE, move: PULL }] },
    { on: "filled", away: { scale: 0.6, origin: [12, 21] }, cut: [{ move: PULL, parts: [{ line: HANDLE }] }], parts: [{ fill: SACK }, { line: SACK }] },
    // Solid, the handle shows above the sack and as holes in it.
    { on: "filled", cut: [{ fill: "M0 7H24V24H0z" }], parts: [{ line: HANDLE, move: PULL }] },
]);

const CRATE = soft([[12, 3, 2], [20.5, 7.5, 2], [20.5, 16.5, 2], [12, 21, 2], [3.5, 16.5, 2], [3.5, 7.5, 2]]);
const EDGES = "M3.8 7.6L12 12L20.2 7.6M12 12V20.7";
const TAPE = "M7.75 5.25L16.25 9.75V13.5";

export const parcel = icon("parcel", ["parcel", "package", "box", "delivery", "shipping", "order"], [
    {
        move: { y: [0, -1.5, 0.5, 0], at: [0, 0.4, 0.75, 1], duration: 600 },
        parts: [
            { line: CRATE },
            { on: "line", parts: [{ line: EDGES }, { line: TAPE }] },
            { on: "filled", away: { scale: 0.6 }, cut: [{ line: EDGES, weight: 0.75 }, { line: TAPE, weight: 0.9 }], parts: [{ fill: CRATE }] },
        ],
    },
]);

const CARGO = "M4.75 17.5H4.5A1.5 1.5 0 0 1 3 16V7A2 2 0 0 1 5 5H12A2 2 0 0 1 14 7V17.5H9.25";
const CAB = "M14 9H17.2A2 2 0 0 1 18.9 9.95L20.7 12.85A2 2 0 0 1 21 13.9V16A1.5 1.5 0 0 1 19.5 17.5";
// Filled, the box and the cab are 1.5 apart.
const HOLD = soft([[3, 5, 2], [12.5, 5, 2], [12.5, 17.5, 0.5], [3, 17.5, 1.5]]);
const NOSE = soft([[16, 9, 0.5], [18.5, 9, 2], [21, 13, 1.5], [21, 17.5, 1.5], [16, 17.5, 0.5]]);
const WHEELS = [circle(7, 17.5, 2.25), circle(18, 17.5, 2.25)].join("");
const HUBS = [circle(7, 17.5, 1), circle(18, 17.5, 1)].join("");

export const truck = icon("truck", ["truck", "delivery", "shipping", "lorry", "transport", "van"], [
    {
        move: { x: [0, -1, 1.5, 0], at: [0, 0.25, 0.65, 1], duration: 700 },
        parts: [
            { on: "line", parts: [{ line: CARGO }, { line: CAB }, { line: "M14 17.5H15.75" }, { line: WHEELS }] },
            {
                on: "filled",
                away: { scale: 0.6, origin: [12, 17.5] },
                cut: [{ fill: WHEELS }, { line: WHEELS, weight: 2 }],
                parts: [{ fill: HOLD }, { line: HOLD }, { fill: NOSE }, { line: NOSE }],
            },
            { on: "filled", away: { scale: 0.6, origin: [12, 17.5] }, cut: [{ fill: HUBS }], parts: [{ fill: WHEELS }, { line: WHEELS }] },
        ],
    },
]);

const AWNING = "M5.5 3H18.5L21 8V9A3 3 0 0 1 15 9A3 3 0 0 1 9 9A3 3 0 0 1 3 9V8z";
const WALLS = "M5 11V19A2 2 0 0 0 7 21H17A2 2 0 0 0 19 19V11";
const FACADE = soft([[5, 14.5, 0.4], [19, 14.5, 0.4], [19, 21, 2], [5, 21, 2]]);
const DOOR = "M10 21V17.5A1 1 0 0 1 11 16.5H13A1 1 0 0 1 14 17.5V21";

export const store = icon("store", ["store", "shop", "storefront", "market", "business", "retail"], [
    { line: WALLS, on: "line" },
    { line: DOOR, on: "line" },
    { on: "filled", away: { scale: 0.6, origin: [12, 21] }, cut: [{ fill: `${DOOR}V23H10z` }], parts: [{ fill: FACADE }, { line: FACADE }] },
    {
        move: { y: [0, 1.25, -0.3, 0], at: [0, 0.4, 0.75, 1], duration: 600 },
        parts: [{ line: AWNING }, { fill: AWNING, on: "filled", away: { scale: 0.6, origin: [12, 3] } }],
    },
]);

const CASE = softBox(3, 7.5, 21, 20, 3.5);
const GRIP = "M8.5 7.5V5.5A2 2 0 0 1 10.5 3.5H13.5A2 2 0 0 1 15.5 5.5V7.5";
const SEAM: Part[] = [{ line: "M3 12.5H21" }, { line: "M12 12.5V14.5" }];

export const briefcase = icon("briefcase", ["briefcase", "work", "job", "business", "portfolio", "career"], [
    {
        move: { rotate: [0, -8, 6, -2, 0], origin: [12, 3.5], duration: 700 },
        parts: [
            { line: GRIP },
            { line: CASE },
            { on: "line", parts: SEAM },
            { on: "filled", away: { scale: 0.6, origin: [12, 14] }, cut: SEAM, parts: [{ fill: CASE }] },
        ],
    },
]);

const BLOCK = soft([[5, 3, 2.5], [19, 3, 2.5], [19, 21], [5, 21]]);
const WINDOWS: Part[] = /* @__PURE__ */ [[9, 7.5], [14, 7.5], [9, 12], [14, 12]].map(([x, y], i): Part => ({
    line: `M${x} ${y}H${x + 1}`,
    move: { opacity: [1, 0.1, 1], duration: 450, delay: i * 130 },
}));
const ENTRY = "M10 21V17.5A1 1 0 0 1 11 16.5H13A1 1 0 0 1 14 17.5V21";

export const building = icon("building", ["building", "office", "company", "organization", "work", "city"], [
    { line: BLOCK },
    ...bold("M3 21H21"),
    { on: "line", parts: [...WINDOWS, { line: ENTRY }] },
    { on: "filled", away: { scale: 0.6, origin: [12, 21] }, cut: [...WINDOWS, { fill: `${ENTRY}z` }, { line: ENTRY, weight: 0.5 }], parts: [{ fill: BLOCK }] },
]);

const CUP = "M3.5 11H16.5V16A5 5 0 0 1 11.5 21H8.5A5 5 0 0 1 3.5 16z";
const EAR = "M16.5 12H18A2.75 2.75 0 0 1 18 17.5H16";

/* @__NO_SIDE_EFFECTS__ */ const steam = (x: number, delay: number): Part => ({
    line: `M${x} 2.5C${x - 2.25} 4 ${x + 2.25} 6 ${x} 7.5`,
    weight: 0.85,
    move: { y: [0, -1, 1, 0], opacity: [1, 0, 0, 1], at: [0, 0.4, 0.45, 1], duration: 800, delay },
});

export const coffee = icon("coffee", ["coffee", "cup", "mug", "tea", "drink", "break", "cafe"], [
    { line: CUP },
    { fill: CUP, on: "filled", away: { scale: 0.6, origin: [10, 21] } },
    { line: EAR },
    steam(7.75, 0),
    steam(12.25, 150),
]);

const SLICE = "M10.71 19.74L3.6 7.55A1 1 0 0 1 3.9 6.2Q12 0.8 20.1 6.2A1 1 0 0 1 20.4 7.55L13.29 19.74A1.5 1.5 0 0 1 10.71 19.74z";
const CRUST = "M4.75 9.25Q12 5 19.25 9.25";
const TOPPINGS: Part[] = [{ fill: circle(14.25, 11, 1.9) }, { fill: circle(10, 12.75, 1.4) }, { fill: circle(12.75, 16, 0.9) }];

export const pizza = icon("pizza", ["pizza", "slice", "food", "meal", "restaurant", "takeaway"], [
    {
        move: { rotate: [0, -9, 6, -2, 0], origin: [12, 20], duration: 700 },
        parts: [
            { line: SLICE },
            { on: "line", parts: [{ line: CRUST }, ...TOPPINGS] },
            { on: "filled", away: { scale: 0.6, origin: [12, 12] }, cut: [{ line: CRUST, weight: 0.75 }, ...TOPPINGS], parts: [{ fill: SLICE }] },
        ],
    },
]);

const TINES = "M4 3V8A3.5 3.5 0 0 0 11 8V3";
const BOWL = "M4 7.5H11V8A3.5 3.5 0 0 1 4 8z";
const BLADE = "M19.5 14.5H15.5V10.5C15.5 7 17 4.25 19.5 3z";

export const utensils = icon("utensils", ["utensils", "fork", "knife", "restaurant", "food", "dining", "eat"], [
    {
        move: { rotate: [0, -7, 2, 0], at: [0, 0.4, 0.75, 1], origin: [7.5, 21], duration: 600 },
        parts: [{ line: TINES }, { fill: BOWL, on: "filled", away: { scale: 0.6, origin: [7.5, 9] } }, ...bold("M7.5 3V7"), ...bold("M7.5 11.5V21")],
    },
    {
        move: { rotate: [0, 7, -2, 0], at: [0, 0.4, 0.75, 1], origin: [19.5, 21], duration: 600 },
        parts: [{ line: BLADE }, { fill: BLADE }, ...bold("M19.5 14.5V21")],
    },
]);

const GLASS = "M7 3H17L17.5 9A5.5 5.5 0 0 1 6.5 9z";
const WINE = "M6.5 9H17.5A5.5 5.5 0 0 1 6.5 9z";

export const wine = icon("wine", ["wine", "glass", "drink", "bar", "alcohol", "restaurant"], [
    {
        move: { rotate: [0, -9, 7, -3, 0], origin: [12, 21], duration: 800 },
        parts: [
            { line: GLASS },
            { line: "M7 9H17", on: "line" },
            { fill: WINE, on: "filled", away: { scale: 0.5, origin: [12, 14.5] } },
            ...bold("M12 14.5V21"),
            ...bold("M8 21H16"),
        ],
    },
]);

const SPONGE = soft([[4.5, 12, 3], [19.5, 12, 3], [19.5, 21, 1.5], [4.5, 21, 1.5]]);
const ICING: Part = { line: "M4.5 15.5Q6.38 17.5 8.25 15.5T12 15.5T15.75 15.5T19.5 15.5" };
const FLAME = "M12 2.5C13 3.5 14 4.4 14 5.5A2 2 0 0 1 10 5.5C10 4.4 11 3.5 12 2.5z";

export const cake = icon("cake", ["cake", "birthday", "party", "celebration", "candle", "dessert"], [
    { line: SPONGE },
    { ...ICING, on: "line" },
    { on: "filled", away: { scale: 0.6, origin: [12, 21] }, cut: [ICING], parts: [{ fill: SPONGE }] },
    ...bold("M3 21H21"),
    ...bold("M12 9.5V12"),
    { fill: FLAME, move: { rotate: [0, -14, 10, -5, 0], origin: [12, 7.5], duration: 700 } },
]);

const shop: IconDrawing[] = [wallet, coin, receipt, percent, gift, bag, parcel, truck, store, briefcase, building, coffee, pizza, utensils, wine, cake];
export default shop;
