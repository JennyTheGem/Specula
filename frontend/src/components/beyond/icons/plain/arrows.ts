import type { IconDrawing } from "../drawing";
import { bold, PLAIN, soft } from "./style";

// Arrows are 16 long, chevrons 7 by 14, all at 45 degrees with the tip rounded by 1.
type Way = "left" | "right" | "up" | "down";

const TURN: Record<Way, (x: number, y: number) => [number, number]> = {
    left: (x, y) => [x, y],
    right: (x, y) => [24 - x, y],
    up: (x, y) => [y, x],
    down: (x, y) => [y, 24 - x],
};

// Tracks along the way it points.
/* @__NO_SIDE_EFFECTS__ */ const go = (way: Way, steps: number[]) => (way === "left" || way === "right" ? { x: steps.map((s) => (way === "left" ? -s : s)) } : { y: steps.map((s) => (way === "up" ? -s : s)) });

/* @__NO_SIDE_EFFECTS__ */ function arrow(way: Way, words: string[]): IconDrawing {
    const turn = TURN[way];
    const head = soft([[...turn(11, 5)], [...turn(4, 12), 1], [...turn(11, 19)]], true);
    const shaft = soft([turn(5, 12), turn(20, 12)], true);
    return { name: `arrow-${way}`, style: PLAIN, words, parts: [{ move: { ...go(way, [0, 2, 0]), duration: 500 }, parts: bold(`${head}${shaft}`) }] };
}

/* @__NO_SIDE_EFFECTS__ */ function chevron(way: Way, words: string[]): IconDrawing {
    const turn = TURN[way];
    return {
        name: `chevron-${way}`,
        style: PLAIN,
        words,
        parts: [{ move: { ...go(way, [0, 2, 0]), duration: 450 }, parts: bold(soft([[...turn(15, 5)], [...turn(8, 12), 1], [...turn(15, 19)]], true)) }],
    };
}

export const arrowLeft = arrow("left", ["back", "previous", "west", "return"]);
export const arrowRight = arrow("right", ["next", "forward", "continue", "east"]);
export const arrowUp = arrow("up", ["top", "north", "ascend", "raise", "upward"]);
export const arrowDown = arrow("down", ["bottom", "south", "descend", "lower", "downward"]);
export const chevronLeft = chevron("left", ["back", "previous", "caret", "collapse"]);
export const chevronRight = chevron("right", ["next", "forward", "caret", "expand"]);
export const chevronUp = chevron("up", ["collapse", "less", "caret", "top", "expand less", "keyboard arrow"]);
export const chevronDown = chevron("down", ["expand", "dropdown", "caret", "open", "expand more", "keyboard arrow"]);

// Solid, the box makes room for the arrow at its corner.
const CORNER = soft([[4, 5, 3.5], [8.5, 5, 1], [8.5, 15.5, 2.5], [19, 15.5, 1], [19, 20, 3.5], [4, 20, 3.5]]);

const OUT = `${soft([[14, 4], [20, 4, 1], [20, 10]], true)}M19.5 4.5L12 12`;

export const externalLink: IconDrawing = {
    name: "external-link",
    style: PLAIN,
    words: ["open", "new tab", "leave", "outside", "launch"],
    parts: [
        { line: "M10 5H7.5A3.5 3.5 0 0 0 4 8.5V16.5A3.5 3.5 0 0 0 7.5 20H15.5A3.5 3.5 0 0 0 19 16.5V14" },
        { on: "filled", away: { scale: 0.6, origin: [4, 20] }, parts: [{ fill: CORNER }, { line: CORNER }] },
        { line: OUT, move: { x: [0, 2, 0], y: [0, -2, 0], duration: 550 } },
    ],
};

export const refresh: IconDrawing = {
    name: "refresh",
    style: PLAIN,
    words: ["reload", "sync", "update", "again", "rotate"],
    parts: [{ move: { rotate: [0, 360], duration: 700 }, parts: bold(`M19.75 14A8 8 0 1 1 17.66 6.34L19.7 8.7${soft([[20, 3.5], [20, 9, 1], [14.5, 9]], true)}`) }],
};

/* @__NO_SIDE_EFFECTS__ */ function turnBack(name: string, words: string[], side: (x: number) => number): IconDrawing {
    const way = side(1) - side(0);
    const head = soft([[side(9), 4], [side(4), 9, 1], [side(9), 14]], true);
    const tail = `M${side(4.5)} 9H${side(15)}A5 5 0 0 ${way > 0 ? 1 : 0} ${side(15)} 19H${side(9)}`;
    return { name, style: PLAIN, words, parts: [{ move: { rotate: [0, -14 * way, 0], origin: [side(14), 14], duration: 550 }, parts: bold(`${head}${tail}`) }] };
}

export const undo = turnBack("undo", ["back", "revert", "restore", "step back"], (x) => x);
export const redo = turnBack("redo", ["again", "repeat", "forward", "step forward"], (x) => 24 - x);

const arrows: IconDrawing[] = [arrowLeft, arrowRight, arrowUp, arrowDown, chevronLeft, chevronRight, chevronUp, chevronDown, externalLink, refresh, undo, redo];
export default arrows;
