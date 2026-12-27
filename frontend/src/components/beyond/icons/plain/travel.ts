import type { IconDrawing, Move, Part } from "../drawing";
import { bold, circle, icon, soft, softBox } from "./style";

/* @__NO_SIDE_EFFECTS__ */ const pour = (d: string, x = 12, y = 12): Part => ({ fill: d, on: "filled", away: { scale: 0.6, origin: [x, y] } });

// Filled with real holes.
/* @__NO_SIDE_EFFECTS__ */ const carved = (parts: Part[], cut: Part[], x = 12, y = 12): Part => ({ on: "filled", away: { scale: 0.6, origin: [x, y] }, cut, parts });

const CABIN = "M5 11L6.6 6.4A2 2 0 0 1 8.5 5H15.5A2 2 0 0 1 17.4 6.4L19 11";

const HOOD = softBox(3, 11, 21, 18, 3);

const LAMPS: Part[] = [{ fill: circle(7, 14.5, 1.35) }, { fill: circle(17, 14.5, 1.35) }];

export const car = icon("car", ["car", "vehicle", "drive", "auto", "taxi"], [
    ...bold("M6 18V20M18 18V20"),
    {
        move: { y: [0, -1, 0.4, 0], at: [0, 0.35, 0.7, 1], duration: 550 },
        parts: [
            { line: CABIN },
            { line: HOOD },
            { on: "line", parts: LAMPS },
            carved([{ fill: `${CABIN}z` }, { line: `${CABIN}z` }, { fill: HOOD }, { line: HOOD }], [{ fill: "M7.2 10L8.3 7H15.7L16.8 10z" }, ...LAMPS], 12, 14),
        ],
    },
]);

const COACH = "M5.5 17.5A2.5 2.5 0 0 1 3 15V7A3 3 0 0 1 6 4H18A3 3 0 0 1 21 7V15A2.5 2.5 0 0 1 18.5 17.5";

const PANES: Part[] = [{ fill: softBox(4.75, 6.5, 8.25, 10.5, 0.75) }, { fill: softBox(10.25, 6.5, 13.75, 10.5, 0.75) }, { fill: softBox(15.75, 6.5, 19.25, 10.5, 0.75) }];

export const bus = icon("bus", ["bus", "coach", "transit", "public transport", "shuttle"], [
    {
        move: { x: [0, -1, 1.5, 0], at: [0, 0.25, 0.65, 1], duration: 650 },
        parts: [
            { on: "line", parts: [{ line: COACH }, { line: "M10 17.5H14" }, { line: "M3 11H21M9 4V11M15 4V11" }, { line: circle(7.5, 17.5, 2) }, { line: circle(16.5, 17.5, 2) }] },
            carved([{ fill: softBox(2, 3, 22, 18, 4) }], [...PANES, { fill: circle(7.5, 18, 3.5) }, { fill: circle(16.5, 18, 3.5) }]),
            { fill: circle(7.5, 18.5, 2.25), on: "filled", away: { scale: 0.6, origin: [7.5, 18.5] } },
            { fill: circle(16.5, 18.5, 2.25), on: "filled", away: { scale: 0.6, origin: [16.5, 18.5] } },
        ],
    },
]);

const WAGON = softBox(5, 3, 19, 16, 4);

const FRONT: Part[] = [{ fill: circle(8.75, 12.75, 1.35) }, { fill: circle(15.25, 12.75, 1.35) }];

export const train = icon("train", ["train", "railway", "rail", "subway", "metro", "station"], [
    ...bold("M8.5 16L5 21M15.5 16L19 21M7.5 19.5H16.5"),
    {
        move: { y: [0, -0.75, 0.5, -0.5, 0], duration: 600 },
        parts: [
            { line: WAGON },
            { on: "line", parts: [{ line: "M5 9H19" }, ...FRONT] },
            carved([{ fill: WAGON }, { line: WAGON }], [{ line: "M7.5 8.5H16.5" }, ...FRONT], 12, 10),
        ],
    },
]);

// Drawn nose up around the middle, then turned an eighth to the right.
const AIRLINER: [number, number, number][] = [
    [0, -11, 2], [1.75, -8.5, 2], [1.75, -3.5, 0.75], [10, 1.5, 0.75], [10, 4.25, 0.75], [1.75, 1.75, 0.75], [1.75, 6, 0.75], [4.5, 8.25, 0.5], [4.5, 10.25, 0.75],
    [0, 9, 0.5], [-4.5, 10.25, 0.75], [-4.5, 8.25, 0.5], [-1.75, 6, 0.75], [-1.75, 1.75, 0.75], [-10, 4.25, 0.75], [-10, 1.5, 0.75], [-1.75, -3.5, 0.75], [-1.75, -8.5, 2],
];

const JET = /* @__PURE__ */ soft(/* @__PURE__ */ AIRLINER.map(([x, y, r]): [number, number, number] => [13.25 + (x - y) * Math.SQRT1_2, 10.6 + (x + y) * Math.SQRT1_2, r]));

export const plane = icon("plane", ["plane", "airplane", "flight", "airport", "travel"], [
    { move: { x: [0, 1.25, 0], y: [0, -1.25, 0], at: [0, 0.45, 1], duration: 650 }, parts: [{ line: JET }, pour(JET)] },
]);

const REAR = circle(6, 15.5, 3.25);

const FORE = circle(18, 15.5, 3.25);

const FRAME = "M6 15.5L9.5 9.5H15.5L11.5 15.5zM9.5 9.5L8.75 7M7.5 7H10.5M18 15.5L14.5 6.5H17";

export const bike = icon("bike", ["bike", "bicycle", "cycle", "cycling", "ride"], [
    {
        move: { rotate: [0, -12, 3, 0], at: [0, 0.4, 0.75, 1], origin: [6, 19], duration: 700 },
        parts: [
            { on: "line", parts: [{ line: REAR }, { line: FORE }, { line: FRAME }] },
            // Solid wheels and a lighter frame, so it stays open.
            { on: "filled", away: { scale: 0.6, origin: [12, 15.5] }, parts: [{ fill: circle(6, 15.5, 4.25) }, { fill: circle(18, 15.5, 4.25) }, { line: FRAME, weight: 0.9 }] },
        ],
    },
]);

const PILLOW = softBox(5.75, 10, 10.25, 12.5, 1.25);

const QUILT = "M12.5 15.5V10H17A4 4 0 0 1 21 14V15.5z";

export const bed = icon("bed", ["bed", "sleep", "hotel", "bedroom", "rest", "stay"], [
    ...bold("M3 5V19M3 15.5H21V19"),
    { line: QUILT },
    pour(QUILT, 17, 15.5),
    { move: { y: [0, -1.5, 0.3, 0], at: [0, 0.4, 0.75, 1], duration: 600 }, parts: [{ fill: PILLOW }, { line: PILLOW, weight: 0.5 }] },
]);

const ROAD = "M8.5 18H15.5A3 3 0 0 0 15.5 12H8.5A3 3 0 0 1 8.5 6H15.5";

/* @__NO_SIDE_EFFECTS__ */ const stop = (x: number, y: number, move?: Move): Part => ({
    move,
    parts: [
        { line: circle(x, y, 2.5), on: "line" },
        { on: "filled", away: { scale: 0.6, origin: [x, y] }, cut: [{ fill: circle(x, y, 1.25) }], parts: [{ fill: circle(x, y, 3.5) }] },
    ],
});

export const route = icon("route", ["route", "path", "directions", "journey", "navigation", "way"], [
    ...bold(ROAD, { draw: [0, 1], duration: 700 }),
    stop(6, 18),
    stop(18, 6, { scale: [1, 1.2, 1], origin: [18, 6], duration: 350, delay: 650 }),
]);

// One arm with its two barbs, at each sixth of a turn.
const FLAKE = /* @__PURE__ */ [0, 1, 2, 3, 4, 5]
    .map((i) => {
        const a = (i * Math.PI) / 3;
        const at = (side: number, far: number) =>
            `${Math.round((12 + side * Math.cos(a) + far * Math.sin(a)) * 100) / 100} ${Math.round((12 + side * Math.sin(a) - far * Math.cos(a)) * 100) / 100}`;
        return `M12 12L${at(0, 9)}M${at(-2.25, 8.25)}L${at(0, 6)}L${at(2.25, 8.25)}`;
    })
    .join("");

const HUB = "M12 8.5L15.03 10.25V13.75L12 15.5L8.97 13.75V10.25z";

export const snow = icon("snow", ["snow", "snowflake", "winter", "cold", "freeze", "weather"], [
    { move: { rotate: [0, 60], duration: 700 }, parts: [{ line: FLAKE }, { line: FLAKE, weight: 1.25, on: "filled" }, pour(HUB), { line: HUB, on: "filled" }] },
]);

// Lighter than other open strokes in filled, so the curls stay open.
/* @__NO_SIDE_EFFECTS__ */ const gust = (d: string, delay: number): Part => {
    const move: Move = { x: [0, 0.75, 0], at: [0, 0.45, 1], duration: 600, delay };
    return { move, parts: [{ line: d }, { line: d, weight: 1.15, on: "filled" }] };
};

export const wind = icon("wind", ["wind", "windy", "air", "breeze", "weather"], [
    gust("M3 8.5H9A2.75 2.75 0 1 0 7.06 3.81", 0),
    gust("M3 12.5H18A3.25 3.25 0 1 0 15.7 6.95", 120),
    gust("M3 16.5H11.5A2.75 2.75 0 1 1 9.56 21.19", 240),
]);

// A flatter cloud, open below for the bolt.
const CLOUD = "M7 15A4 4 0 0 1 5.5 7.3A6 6 0 0 1 17 7A4 4 0 0 1 17 15";

const STRIKE = "M14 9.5L10 15.5H14L10.5 21";
// Solid, the bolt has a body, and the room around it follows its edges.
const BOLT = soft([[14.5, 8.5, 0.3], [9, 15.5, 0.3], [12, 15.5, 0.3], [10.5, 21.5, 0.3], [16.5, 13.5, 0.3], [13.5, 13.5, 0.3]]);

export const storm = icon("storm", ["storm", "thunder", "lightning", "thunderstorm", "weather"], [
    { line: CLOUD, on: "line" },
    carved([{ fill: `${CLOUD}z` }, { line: `${CLOUD}z` }], [{ fill: BOLT }, { line: BOLT, weight: 2 }], 12, 10),
    {
        move: { y: [0, -0.75, 0.75, 0], at: [0, 0.35, 0.6, 1], duration: 450 },
        parts: [{ line: STRIKE, on: "line" }, { fill: BOLT, on: "filled" }, { line: BOLT, weight: 0.5, on: "filled" }],
    },
]);

const CANOPY = "M3 12.5A9 9 0 0 1 21 12.5Q18 10.5 15 12.5Q12 10.5 9 12.5Q6 10.5 3 12.5z";

export const umbrella = icon("umbrella", ["umbrella", "rain", "weather", "cover", "protection"], [
    {
        move: { rotate: [0, -9, 6, -2, 0], origin: [12, 18], duration: 800 },
        parts: [...bold("M12 3V2.5M12 12V18.5A2.5 2.5 0 0 0 17 18.5"), { line: CANOPY }, pour(CANOPY, 12, 8)],
    },
]);

const GLASS = "M9 12V6A3 3 0 0 1 15 6V12A5 5 0 1 1 9 12z";

const LEVEL: Part[] = [{ line: "M12 16V9", weight: 0.8, move: { draw: [1, 0.45, 1], at: [0, 0.4, 1], duration: 700 } }, { fill: circle(12, 16, 2.25) }];

export const thermometer = icon("thermometer", ["thermometer", "temperature", "heat", "degrees", "weather", "fever"], [
    { line: GLASS },
    { on: "line", parts: LEVEL },
    carved([{ fill: GLASS }], LEVEL, 12, 16),
]);

// Mirrored along the midrib: belly near the stem, tip at the upper right.
const BLADE = "M6 18C3 14 4 7.5 10 6.5C14 5.75 17 5.5 20.5 3.5C18.5 7 18.25 10 17.5 14C16.5 20 10 21 6 18z";

const MIDRIB = { line: "M6 18L15.5 8.5" };

export const leaf = icon("leaf", ["leaf", "eco", "nature", "plant", "green", "organic"], [
    {
        move: { rotate: [0, 7, -4, 0], at: [0, 0.4, 0.75, 1], origin: [3, 21], duration: 700 },
        parts: [
            ...bold("M3 21L6 18"),
            { line: BLADE },
            { ...MIDRIB, on: "line" },
            carved([{ fill: BLADE }, { line: BLADE }], [{ line: MIDRIB.line, weight: 0.9 }], 6, 18),
        ],
    },
]);

const FIR = soft([[12, 2.5, 1], [17.5, 9.5, 0.5], [15.25, 9.5, 0.5], [20, 17, 1], [4, 17, 1], [8.75, 9.5, 0.5], [6.5, 9.5, 0.5]]);

export const tree = icon("tree", ["tree", "fir", "forest", "nature", "park", "pine"], [
    {
        move: { rotate: [0, 6, -4, 2, 0], origin: [12, 21], duration: 750 },
        parts: [...bold("M12 17V21"), { line: FIR }, pour(FIR, 12, 17)],
    },
]);

const travel: IconDrawing[] = [car, bus, train, plane, bike, bed, route, snow, wind, storm, umbrella, thermometer, leaf, tree];
export default travel;
