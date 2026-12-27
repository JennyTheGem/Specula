"use client";

import { useEffect, type RefObject } from "react";

import { ownerDocument, ownerWindow } from "../dom";
import { useOwnerDocument } from "../hooks";

const locks = new WeakMap<Document, { count: number; overflow: string; paddingRight: string }>();

/**
 * Stop the page scrolling under an overlay. Counted, so nested overlays release
 * it only when the last one closes. The scrollbar's width becomes padding, so
 * the page does not shift sideways when it disappears.
 * `near` picks the page: the one the overlay is in.
 */
export function lockScroll(near?: Node | null): () => void {
    const doc = ownerDocument(near);
    const root = doc.documentElement;
    const lock = locks.get(doc) ?? { count: 0, overflow: "", paddingRight: "" };
    locks.set(doc, lock);
    if (lock.count++ === 0) {
        lock.overflow = root.style.overflow;
        lock.paddingRight = root.style.paddingRight;
        const view = ownerWindow(doc);
        const bar = view.innerWidth - root.clientWidth;
        // A page with a stable gutter keeps the room itself.
        const kept = view.getComputedStyle(root).scrollbarGutter?.startsWith("stable");
        root.style.overflow = "hidden";
        if (bar > 0 && !kept) root.style.paddingRight = `${bar}px`;
    }
    let released = false;
    return () => {
        if (released) return;
        released = true;
        if (--lock.count === 0) {
            root.style.overflow = lock.overflow;
            root.style.paddingRight = lock.paddingRight;
        }
    };
}

/** lockScroll while `active` is true. `ref` is the overlay, needed in an iframe or a popout without a provider there. */
export function useScrollLock(active: boolean, ref?: RefObject<Node | null>): void {
    const doc = useOwnerDocument(ref);
    useEffect(() => (active ? lockScroll(ref?.current ?? doc) : undefined), [active, ref, doc]);
}
