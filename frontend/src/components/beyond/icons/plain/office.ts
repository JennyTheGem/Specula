import type { IconDrawing, Move, Part } from "../drawing";
import { bold, circle, icon, soft, softBox } from "./style";

/* @__NO_SIDE_EFFECTS__ */ const solid = (d: string, cut: Part[] = [], x = 12, y = 12): Part => ({
    on: "filled",
    away: { scale: 0.5, origin: [x, y] },
    cut,
    parts: [{ fill: d }, { line: d }],
});

const DISK = soft([[4, 4, 3], [15, 4, 1.5], [20, 9, 1.5], [20, 20, 3], [4, 20, 3]]);
const LABEL = soft([[8, 20], [8, 14, 1.5], [16, 14, 1.5], [16, 20]], true);
const SHUTTER: Move = { x: [0, 1.5, 1.5, 0], at: [0, 0.35, 0.6, 1], duration: 650 };

export const save = icon("save", ["save", "floppy", "disk", "store", "keep"], [
    { line: DISK },
    { line: LABEL, on: "line" },
    { line: "M8 4.5V8.5H13V4.5", on: "line", move: SHUTTER },
    solid(DISK, [{ line: LABEL, weight: 0.75 }, { line: "M8 3V8.5H13V3", weight: 0.75, move: SHUTTER }]),
]);

const PRESS = soft([[7, 17], [3, 17, 2], [3, 8.5, 3], [21, 8.5, 3], [21, 17, 2], [17, 17]], true);
const BODY = soft([[3, 8.5, 3], [21, 8.5, 3], [21, 17, 2], [3, 17, 2]]);
const TRAY = soft([[7, 8.5], [7, 3, 1.5], [17, 3, 1.5], [17, 8.5]], true);
const OUT = soft([[7, 14], [7, 21, 1.5], [17, 21, 1.5], [17, 14]], true);
const FEED: Move = { y: [0, -4, -4, 0], at: [0, 0.3, 0.45, 1], duration: 900 };
// Keeps the sheet below the slot it comes from.
const SLOT: Part[] = [{ fill: "M0 0H24V14H0z" }];
const PAPER: Part = { cut: SLOT, parts: [{ line: OUT, move: FEED }] };

export const printer = icon("printer", ["printer", "print", "paper", "output", "document"], [
    { line: TRAY },
    { line: "M7 14H17" },
    PAPER,
    { on: "line", parts: [{ line: PRESS }, { fill: circle(17, 11.5, 1.25) }] },
    solid(BODY, [{ fill: softBox(5, 12.25, 19, 24, 1.5) }, { fill: circle(17.75, 10.25, 1.25) }]),
]);

// Drawn upright: three runs 4.5 apart, then leant 45 degrees.
const CLIP = "M18.95 12.59L12.59 18.95A4.5 4.5 0 0 1 6.23 12.59L14.18 4.64A2.25 2.25 0 0 1 17.36 7.82L9.76 15.42";

export const paperclip = icon("paperclip", ["paperclip", "attach", "attachment", "clip", "file"], [
    { move: { x: [0, -1.25, 0.25, 0], y: [0, 1.25, -0.25, 0], at: [0, 0.45, 0.8, 1], duration: 600 }, parts: bold(CLIP) },
]);

/* @__NO_SIDE_EFFECTS__ */ const blade = (side: number): Part => {
    const x = (n: number) => 12 + side * n;
    const ring = circle(x(-5), 18, 2.75);
    const edge = `M${x(-3.1)} 15.75L${x(6)} 4`;
    return {
        move: { rotate: [0, side * -11, side * 2, 0], at: [0, 0.4, 0.75, 1], origin: [12, 12], duration: 550 },
        parts: [...bold(edge), { line: ring, on: "line" }, { on: "filled", away: { scale: 0.5, origin: [x(-5), 18] }, parts: [{ fill: `${circle(x(-5), 18, 3.75)}${circle(x(-5), 18, 1.25)}` }] }],
    };
};

export const scissors = icon("scissors", ["scissors", "cut", "trim", "snip", "shears"], [blade(1), blade(-1)]);

export const crop = icon("crop", ["crop", "trim", "frame", "resize", "cut"], [
    { move: { x: [0, 1.25, 0], y: [0, -1.25, 0], at: [0, 0.45, 1], duration: 600 }, parts: bold("M7 3V14A3 3 0 0 0 10 17H21") },
    { move: { x: [0, -1.25, 0], y: [0, 1.25, 0], at: [0, 0.45, 1], duration: 600 }, parts: bold("M3 7H14A3 3 0 0 1 17 10V21") },
]);

// One end of the chain, leant 45 degrees and pulled away along its own axis.
/* @__NO_SIDE_EFFECTS__ */ const end = (line: string, by: number): Part => ({ move: { x: [0, by, 0], y: [0, -by, 0], at: [0, 0.45, 1], duration: 550 }, parts: bold(line) });

export const linkOff = icon("link-off", ["link", "off", "unlink", "broken", "disconnect", "chain"], [
    end("M10.59 7.05L13.06 4.58A4.5 4.5 0 0 1 19.42 10.94L16.95 13.41", 0.5),
    end("M13.41 16.95L10.94 19.42A4.5 4.5 0 0 1 4.58 13.06L7.05 10.59", -0.5),
    ...bold("M8 3V4.5M3 8H4.5M16 19.5V21M19.5 16H21"),
]);

export const textBold = icon("text-bold", ["bold", "text", "format", "strong", "font"], [
    { move: { scale: [1, 1.12, 0.97, 1], at: [0, 0.4, 0.75, 1], duration: 500 }, parts: bold("M7 12V4H12.5A4 4 0 0 1 12.5 12H7V20H13.5A4 4 0 0 0 13.5 12H12.5") },
]);

export const textItalic = icon("text-italic", ["italic", "text", "format", "slant", "font"], [
    { move: { rotate: [0, 9, -2, 0], at: [0, 0.4, 0.75, 1], duration: 550 }, parts: bold("M10 4H18M6 20H14M14 4L10 20") },
]);

export const textUnderline = icon("text-underline", ["underline", "text", "format", "font", "line"], [
    ...bold("M7 4V11A5 5 0 0 0 17 11V4"),
    ...bold("M5 20H19", { draw: [0, 1], duration: 500 }),
]);

export const textStrikethrough = icon("text-strikethrough", ["strikethrough", "strike", "text", "format", "crossed", "font"], [
    ...bold("M16.5 6.5C15.5 4.8 14 4 12 4C9.5 4 7.75 5.25 7.75 7.5C7.75 10 10 11 12 12C14.5 13 16.25 14 16.25 16.5C16.25 18.75 14.5 20 12 20C10 20 8.25 19.25 7.25 17.75"),
    ...bold("M4 12H20", { draw: [0, 1], duration: 500 }),
]);

// A quotation mark in one outline, its tail part of the shape.
/* @__NO_SIDE_EFFECTS__ */ const mark = (x: number, delay: number): Part => {
    const d = `M${x + 2} 6H${x + 5}A2 2 0 0 1 ${x + 7} 8V12C${x + 7} 15 ${x + 5} 17 ${x + 2} 18C${x + 1} 18.25 ${x + 0.5} 16.75 ${x + 1.5} 16.25C${x + 3} 15.5 ${x + 3.5} 14.5 ${x + 3.5} 13H${x + 2}A2 2 0 0 1 ${x} 11V8A2 2 0 0 1 ${x + 2} 6z`;
    return {
        move: { y: [0, -1.5, 0.3, 0], at: [0, 0.4, 0.8, 1], duration: 500, delay },
        parts: [{ line: d, on: "line" }, solid(d, [], x + 3.5, 12)],
    };
};

export const quote = icon("quote", ["quote", "quotation", "citation", "blockquote", "marks"], [mark(3.5, 0), mark(13.5, 120)]);

const GRID = softBox(3, 4, 21, 20, 3);
// The column line steps aside and back.
const COLUMN: Move = { x: [0, 1.25, 0], at: [0, 0.45, 1], duration: 600 };

export const table = icon("table", ["table", "grid", "spreadsheet", "rows", "columns", "data"], [
    { line: GRID, on: "line" },
    { on: "line", parts: [{ line: "M3 10H21" }, { line: "M3 15H21" }, { line: "M12 10V20", move: COLUMN }] },
    solid(GRID, [{ line: "M1 10H23", weight: 0.75 }, { line: "M1 15H23", weight: 0.75 }, { line: "M12 10V23", weight: 0.75, move: COLUMN }]),
]);

const BLOCK = soft([[3, 14.5, 2], [13.5, 4, 2], [19.5, 10, 2], [9.5, 20, 2]]);
const SLEEVE = "M8 9.5L14 15.5";

export const eraser = icon("eraser", ["eraser", "erase", "rubber", "clear", "remove"], [
    {
        move: { x: [0, -1.5, 1, -0.75, 0], duration: 700 },
        parts: [{ line: BLOCK, on: "line" }, { line: SLEEVE, on: "line" }, solid(BLOCK, [{ line: "M7 8.5L15 16.5", weight: 0.75 }])],
    },
    ...bold("M16 20H21"),
]);

const BOARD = softBox(3, 3, 21, 21, 4);

// A second copy of the short column slides down, so the column grows and never breaks.
const LANES: Part[] = [
    { line: "M7.5 8V16", weight: 1.5 },
    { line: "M12 8V11", weight: 1.5 },
    { line: "M12 8V11", weight: 1.5, move: { y: [0, 2.5, 2.5, 0], at: [0, 0.35, 0.6, 1], duration: 900 } },
    { line: "M16.5 8V13.5", weight: 1.5 },
];

export const kanban = icon("kanban", ["kanban", "board", "columns", "tasks", "project"], [
    { line: BOARD },
    { on: "line", parts: LANES },
    solid(BOARD, LANES),
]);

const PIE = "M10 14V7A7 7 0 1 0 17 14z";
const SLICE = "M14 10V3A7 7 0 0 1 21 10z";

export const pieChart = icon("pie-chart", ["pie", "chart", "graph", "share", "statistics", "analytics"], [
    { line: PIE },
    solid(PIE, [], 10, 14),
    { move: { x: [0, 0.75, 0], y: [0, -0.75, 0], at: [0, 0.45, 1], duration: 550 }, parts: [{ line: SLICE }, solid(SLICE, [], 16, 8)] },
]);

// Trending up, turned over.
export const trendingDown = icon("trending-down", ["trending", "down", "decline", "fall", "decrease"], [
    ...bold("M3 21H21"),
    {
        move: { x: [0, 1.25, 0], y: [0, 1.25, 0], at: [0, 0.45, 1], duration: 550 },
        parts: bold(`${soft([[3.5, 6], [9, 11.5, 1.25], [13, 8, 1.25], [20, 15.5]], true)}${soft([[14.5, 16], [20.5, 16, 1], [20.5, 10]], true)}`),
    },
]);

const office: IconDrawing[] = [
    save, printer, paperclip, scissors, crop, linkOff, textBold, textItalic, textUnderline, textStrikethrough, quote, table, eraser, kanban, pieChart, trendingDown,
];
export default office;
