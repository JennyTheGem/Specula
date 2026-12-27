"use client";

import { isElement, MOVED_EVENT, onAnyScroll, ownerWindow, startedIn } from "../dom";
import { FRAME_CLASS, hideWhileOffScreen, placeSpace } from "../overlay/portalTarget";
import { originFor, popoverPosition, type Box, type Placement, type PlaceOptions, type Size } from "./popoverPosition";

// What everything floating beside an anchor does alike. Each component decides what else happens in between.

type Space = ReturnType<typeof placeSpace>;

type Axis = "left" | "top";
/** Which axes go where the anchor goes. One held at a viewport edge does not. */
type Along = Record<Axis, boolean>;
type Tie = {
    /** The anchor's rect as last read: what is put next is put against it. */
    box: Box;
    /** Where `floating` belongs, null until it was put somewhere. */
    want: Record<Axis, number> | null;
    along: Along;
    /** What CSS needs added to land there: it reads a transformed anchor as if it was not. */
    off: Record<Axis, number>;
    /** Checks where CSS put it, once nothing scrolls. */
    check: () => void;
    settle: () => boolean;
    end: () => void;
};
const ties = new WeakMap<HTMLElement, Tie>();
let count = 0;

const AXES: readonly Axis[] = ["left", "top"];
const BOTH: Along = { left: true, top: true };
const ENDLESS = { left: -1e6, top: -1e6, width: 2e6, height: 2e6 };

/** Where CSS put `floating`, without a transform of its own. */
function landed(floating: HTMLElement): Record<Axis, number> {
    const rect = floating.getBoundingClientRect(), style = getComputedStyle(floating);
    const m = new (ownerWindow(floating).DOMMatrixReadOnly)(style.transform === "none" ? "" : style.transform);
    const [x = 0, y = 0] = style.translate === "none" ? [] : style.translate.split(" ").map(parseFloat);
    const [ox, oy] = style.transformOrigin.split(" ").map(parseFloat);
    return { left: rect.left - ox * (1 - m.a) - m.e - x, top: rect.top - oy * (1 - m.d) - m.f - y };
}

function write(floating: HTMLElement, { box, want, along, off }: Tie) {
    // An anchor CSS cannot reach, such as from inside a transformed box, counts as where it was read.
    if (want) for (const axis of AXES)
        floating.style[axis] = along[axis] ? `calc(anchor(${axis}, ${box[axis] - off[axis]}px) + ${want[axis] - box[axis] + off[axis]}px)` : `${want[axis]}px`;
}

/**
 * Names `anchor` for CSS, so a scroll carries `floating` along in the same frame: a scroll event only comes after the
 * page has moved, and what waits for it trails behind. putAt() then writes where it goes. Null without anchor
 * positioning, and in a frame, which scrolls with what is in it: there the px written on every event stand alone.
 */
export function tieTo(floating: HTMLElement, anchor: Element | null): Tie | null {
    const style = (anchor as HTMLElement | null)?.style;
    const view = ownerWindow(floating);
    if (!anchor || !style || !view.CSS?.supports?.("left", "calc(anchor(left, 0px) + 1px)")) return null;
    if (floating.closest(`.${FRAME_CLASS}`) || anchor.getRootNode() !== floating.getRootNode()) return null;
    const name = `--bey-anchor-${++count}`;
    const inline = style.getPropertyValue("anchor-name");
    const names = getComputedStyle(anchor).getPropertyValue("anchor-name");
    style.setProperty("anchor-name", names && names !== "none" ? `${names}, ${name}` : name);
    floating.style.setProperty("position-anchor", name);

    let frame = 0;
    const tie: Tie = {
        box: anchor.getBoundingClientRect(),
        want: null,
        along: BOTH,
        off: { left: 0, top: 0 },
        settle: () => {
            const { want, along, off } = tie;
            if (!want || !(along.left || along.top)) return false;
            const at = landed(floating);
            let moved = false;
            for (const axis of AXES) {
                const miss = want[axis] - at[axis];
                if (!along[axis] || Math.abs(miss) <= 0.5) continue;
                moved = true;
                off[axis] += miss;
            }
            if (moved) write(floating, tie);
            return moved;
        },
        // Right after a scroll the box still measures where it was, so this waits for a frame with none in it.
        // reduce-motion: it only measures, nothing moves
        check: () => {
            const again = (tries: number) => {
                view.cancelAnimationFrame(frame);
                frame = view.requestAnimationFrame(() => {
                    frame = view.requestAnimationFrame(() => {
                        if (tie.settle() && tries) again(tries - 1);
                    });
                });
            };
            again(3);
        },
        end: () => {
            view.cancelAnimationFrame(frame);
            ties.delete(floating);
            // Stays where it is while it leaves.
            if (tie.want) for (const axis of AXES) floating.style[axis] = `${tie.want[axis]}px`;
            floating.style.removeProperty("position-anchor");
            const left = style.getPropertyValue("anchor-name").split(",").map((n) => n.trim()).filter((n) => n && n !== name);
            // Only names of its own go back inline, not one a stylesheet gives.
            if (inline || left.some((n) => n.startsWith("--bey-anchor-"))) style.setProperty("anchor-name", left.join(", "));
            else style.removeProperty("anchor-name");
        },
    };
    ties.set(floating, tie);
    return tie;
}

/**
 * Writes the coordinates of `floating`, tied to its anchor along the axes given where it has a tie. `from` is the
 * anchor's rect they were worked out with, for a caller that read it itself and not through followAnchor().
 */
export function putAt(floating: HTMLElement, left: number, top: number, along = BOTH, from?: Box): void {
    const tie = ties.get(floating);
    if (tie) {
        if (from) tie.box = from;
        tie.want = { left, top };
        tie.along = along;
        write(floating, tie);
        tie.check();
    } else {
        floating.style.left = `${left}px`;
        floating.style.top = `${top}px`;
    }
}

/** The axes on which `placed` goes with its anchor, and is not pushed in from an edge. */
export function alongAnchor(box: Box, size: Size, options: PlaceOptions, placed: Placement): Along {
    const free = popoverPosition(box, size, { ...options, side: placed.side, align: placed.align, flip: false, viewport: ENDLESS });
    return { left: Math.abs(placed.x - free.x) < 0.5, top: Math.abs(placed.y - free.y) < 0.5 };
}

/**
 * For a layout effect: calls `place` now and whenever a scroll, a resize, tellMoved() or, with `sizes`, a new size of
 * either box can have moved the anchor, and hides `floating` while the anchor is out of view. An anchor may be anything
 * with a rect, such as a point. While it is null the last place stays. Returns the cleanup.
 */
export function followAnchor(
    floating: HTMLElement,
    anchor: () => { getBoundingClientRect(): Box } | null,
    place: (space: Space) => void,
    { sizes = false } = {},
): () => void {
    const from = anchor();
    let el = isElement(from) ? from : null;
    const view = ownerWindow(floating);
    let tie = tieTo(floating, el);
    const update = () => {
        const at = anchor();
        if (!at) return;
        const now = isElement(at) ? at : null;
        if (now !== el) {
            // Another element took its place, such as a trigger drawn anew.
            tie?.end();
            tie = tieTo(floating, el = now);
            unwatch();
            unwatch = hideWhileOffScreen(floating, el);
            if (el) observer?.observe(el);
        }
        const rect = at.getBoundingClientRect();
        if (tie) tie.box = rect;
        place(placeSpace(floating, rect));
    };
    let unwatch = () => {};
    let observer: ResizeObserver | null = null;
    update();
    tie?.settle();
    if (sizes && view.ResizeObserver) observer = new view.ResizeObserver(update);
    observer?.observe(floating);
    if (el) observer?.observe(el);
    unwatch = hideWhileOffScreen(floating, el);
    view.addEventListener("resize", update);
    view.addEventListener(MOVED_EVENT, update);
    const unscroll = onAnyScroll(el ?? floating, (event) => {
        if (!startedIn(event, floating)) update();
    });
    return () => {
        observer?.disconnect();
        unwatch();
        view.removeEventListener("resize", update);
        view.removeEventListener(MOVED_EVENT, update);
        unscroll();
        tie?.end();
    };
}

/**
 * Measures `floating` and writes its coordinates, transform origin and data-side. `cap` gets the room on the side it
 * lands on, to limit the height with, and the box is placed there again at its new size. `minWidth` is one its CSS holds
 * it to, in case the measured one was rounded below it.
 */
export function placeAt(
    floating: HTMLElement,
    { box, viewport, dir }: Space,
    { cap, minWidth = 0, ...asked }: Omit<PlaceOptions, "dir" | "viewport"> & { cap?: (room: number) => void; minWidth?: number },
): void {
    const size = () => ({ width: Math.max(floating.offsetWidth, minWidth), height: floating.offsetHeight });
    const options = { ...asked, viewport, dir };
    let p = popoverPosition(box, size(), options);
    if (cap) {
        cap(p.maxHeight);
        p = popoverPosition(box, size(), { ...options, side: p.side, align: p.align, flip: false });
    }
    putAt(floating, p.x, p.y, ties.has(floating) ? alongAnchor(box, size(), options, p) : undefined);
    floating.style.transformOrigin = originFor(box, p, size());
    floating.dataset.side = p.side;
}
