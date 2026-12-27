// Scrolling a box while a drag holds the pointer near its edge.

import { ownerWindow, parentOf } from "../dom";

/** Scroll px per frame for a pointer at `at` in a box from `start` to `end`: faster the deeper into the edge band. */
export function edgeSpeed(at: number, start: number, end: number, band: number, max: number) {
    const size = Math.min(band, (end - start) / 4);
    if (size <= 0) return 0;
    if (at < start + size) return -max * Math.min(1, (start + size - at) / size);
    if (at > end - size) return max * Math.min(1, (at - (end - size)) / size);
    return 0;
}

/** The nearest box that scrolls on `axis`, `el` included, or null for the page. */
export function scrollBox(el: Element, axis: "x" | "y" = "y"): Element | null {
    for (let n: Element | null = el; n; n = parentOf(n)) {
        const over = axis === "y" ? n.scrollHeight > n.clientHeight : n.scrollWidth > n.clientWidth;
        if (over && /auto|scroll|overlay/.test(getComputedStyle(n)[axis === "y" ? "overflowY" : "overflowX"])) return n;
    }
    return null;
}

/** A scroll box's edges on screen, for null those of the window `near` is in. */
export const boundsOf = (box: Element | null, near?: Node | null) =>
    box ? box.getBoundingClientRect() : { top: 0, bottom: ownerWindow(near).innerHeight, left: 0, right: ownerWindow(near).innerWidth };

/** Scrolls `box`, for null the window `near` is in. At once unless `smooth`, also where the page itself asks for smooth scrolling. */
export function scrollBy(box: Element | null, by: { top?: number; left?: number }, smooth = false, near?: Node | null) {
    const target = box ?? ownerWindow(near);
    if (typeof target.scrollBy === "function") target.scrollBy({ ...by, behavior: smooth ? "smooth" : "instant" });
}
