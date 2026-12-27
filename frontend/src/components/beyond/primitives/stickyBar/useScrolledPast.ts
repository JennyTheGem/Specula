"use client";

import { useEffect, useState, type RefObject } from "react";

import { ownerDocument, ownerWindow, parentOf } from "../../dom";

/** The nearest ancestor that scrolls vertically, or null for the viewport. */
// client-only: reads an element's computed styles
export function scrollParent(el: Element): Element | null {
    // html and body scroll the viewport, which only the implicit root clips by.
    for (let node = parentOf(el); node && node !== el.ownerDocument.body; node = parentOf(node)) {
        if (/auto|scroll|overlay/.test(getComputedStyle(node).overflowY)) return node;
    }
    return null;
}

/**
 * True while the sticky `bar` is stuck to `edge` of its scroll container, `inset` px in
 * from it: content is under a top bar, or still waiting below a bottom one.
 * The bar sticks 1px past the inset (stickyBar.css), so a stuck bar is the one clipped
 * at that edge. One IntersectionObserver on the bar itself, no scroll listener.
 */
export function useScrolledPast(bar: RefObject<Element | null>, edge: "top" | "bottom", inset = 0): boolean {
    const [past, setPast] = useState(false);

    useEffect(() => {
        const el = bar.current;
        const view = ownerWindow(el), doc = ownerDocument(el);
        if (!el || !view.IntersectionObserver) return;
        const observer = new view.IntersectionObserver(([entry]) => {
            const bounds = entry.rootBounds;
            const box = entry.boundingClientRect;
            setPast(entry.intersectionRatio < 1 && bounds !== null && (edge === "top" ? box.top < bounds.top : box.bottom > bounds.bottom));
        }, {
            // Never without a root: inside an iframe that is the outer page's viewport.
            root: scrollParent(el) ?? doc,
            rootMargin: edge === "top" ? `${-inset}px 0px 0px 0px` : `0px 0px ${-inset}px 0px`,
            threshold: 1,
        });
        observer.observe(el);
        return () => observer.disconnect();
    }, [bar, edge, inset]);

    return past;
}
