"use client";

import { useEffect, useRef, type RefObject } from "react";

import { byId, holds, ownerDocument, ownerRoot, ownerWindow } from "../../dom";
import { scrollParent } from "./useScrolledPast";

export type StandInTarget = RefObject<HTMLElement | null> | string;

/** Px around the hand over in which the scroll is followed. Further off one IntersectionObserver waits. */
const NEAR = 48;
/** Px an observed side reaches out, so a jump past the bar in one frame still counts. */
const FAR = 100_000;

/** Follows `heading` for the small title `el` in its bar. Returns the undo. */
function follow(el: HTMLElement, heading: HTMLElement) {
    const bar = el.closest<HTMLElement>(".beySticky");
    const view = ownerWindow(el), doc = ownerDocument(el);
    if (!bar || !view.IntersectionObserver) return () => {};
    const boxes: Element[] = [];
    for (let box = scrollParent(heading); box; box = scrollParent(box)) boxes.push(box);
    let scroller: Element | null = null;
    let page: Element | Window = view;
    let within = true;
    let before = false;
    let observer: IntersectionObserver | undefined;
    let following = false;

    const sync = () => {
        observer?.disconnect();
        const top = scroller ? scroller.getBoundingClientRect().top + scroller.clientTop : 0;
        const style = view.getComputedStyle(bar);
        const start = within ? parseFloat(style.top) || 0 : bar.getBoundingClientRect().top - top;
        // The bar's row, not its padding, so the big title is out of sight first.
        const line = before ? start : Math.max(0, start + bar.offsetHeight - (parseFloat(style.paddingBottom) || 0));
        const rect = heading.getBoundingClientRect();
        const shown = rect.height > 0;
        const travel = el.offsetHeight;
        const gone = shown ? line - (rect.bottom - top) : -1;
        const progress = travel > 0 ? Math.min(1, Math.max(0, gone / travel)) : 0;
        el.style.setProperty("--bey-sticky-title", String(progress));
        el.style.visibility = progress > 0 ? "visible" : "";

        const near = shown && rect.top - top < line + NEAR && gone < travel + NEAR;
        if (near !== following) {
            following = near;
            if (near) page.addEventListener("scroll", sync, { passive: true });
            else page.removeEventListener("scroll", sync);
        }
        // Without a size there is no side to wait on: the ResizeObserver calls once it has one.
        if (near || !shown) return;
        // Waits on the side the title comes from. Half way in, so leaving never calls straight back.
        const height = scroller ? scroller.clientHeight : view.innerHeight;
        const margin = gone < 0 ? `${FAR}px 0px ${line + NEAR / 2 - height}px 0px` : `${travel + NEAR / 2 - line}px 0px ${FAR}px 0px`;
        observer = new view.IntersectionObserver(([entry]) => {
            if (entry.isIntersecting) sync();
            // Never without a root: inside an iframe that is the outer page's viewport.
        }, { root: scroller ?? doc, rootMargin: margin });
        observer.observe(heading);
    };

    // `overflow-x` alone makes a box count as one that scrolls down too, so only one with something to scroll is followed.
    const scrolls = () => boxes.find((box) => box.scrollHeight > box.clientHeight + 1) ?? null;
    /** A box that was skipped scrolls after all, so its content has grown. */
    const recheck = () => {
        if (scrolls() !== scroller) aim();
    };
    const aim = () => {
        page.removeEventListener("scroll", sync);
        following = false;
        scroller = scrolls();
        page = scroller ?? view;
        within = !scroller || holds(scroller, bar);
        // A title before the bar is never covered by it: it leaves at the line the bar sticks to.
        before = within && (heading.compareDocumentPosition(bar) & heading.DOCUMENT_POSITION_FOLLOWING) !== 0;
        const skipped = scroller ? boxes.indexOf(scroller) : boxes.length;
        boxes.forEach((box, i) => {
            if (i < skipped) box.addEventListener("scroll", recheck, { passive: true });
            else box.removeEventListener("scroll", recheck);
        });
        sync();
    };

    aim();
    const sizes = view.ResizeObserver && new view.ResizeObserver(aim);
    for (const node of [bar, heading, ...boxes]) sizes?.observe(node);
    view.addEventListener("resize", aim);
    return () => {
        observer?.disconnect();
        sizes?.disconnect();
        view.removeEventListener("resize", aim);
        page.removeEventListener("scroll", sync);
        for (const box of boxes) box.removeEventListener("scroll", recheck);
        el.style.removeProperty("--bey-sticky-title");
        el.style.visibility = "";
    };
}

/**
 * Writes --bey-sticky-title on `box`, 0 to 1: how far it has taken over from `target`. It starts once the
 * target has gone under the bar around `box` and follows the scroll 1:1 over the height of the box.
 */
export function useStandIn(box: RefObject<HTMLElement | null>, target: StandInTarget) {
    const live = useRef<{ heading: HTMLElement | null; stop: () => void }>(undefined);

    useEffect(() => {
        const el = box.current;
        if (!el) return;
        const check = () => {
            const heading = typeof target === "string" ? byId(target, el) : target.current;
            if (heading === live.current?.heading) return;
            live.current?.stop();
            live.current = { heading, stop: heading ? follow(el, heading) : () => {} };
        };
        check();
        const view = ownerWindow(el);
        if (!view.MutationObserver) return;
        // A page change can put another element behind the same ref or id without the bar rendering.
        const observer = new view.MutationObserver(check);
        observer.observe(ownerRoot(el), { childList: true, subtree: true });
        return () => observer.disconnect();
    });

    useEffect(() => () => {
        live.current?.stop();
        live.current = undefined;
    }, []);
}
