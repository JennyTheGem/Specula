"use client";

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";

import { animate, ended, motionValue } from "./motion";
import { useSprings } from "./springs";
import { scaleOf } from "../dom";

export type CollapseOptions = {
    axis?: "height" | "width";
    /** Faded under reduce motion while the size snaps. Without it the close is instant there. */
    contentRef?: RefObject<HTMLElement | null>;
    /** Hides closed as `until-found`, so find in page can reveal it; called on `beforematch` to open it. Left shut, it hides again. */
    onFound?: () => void;
    /** Cannot open: hides with a plain `hidden` even with `onFound`. */
    disabled?: boolean;
    /** Shut, it keeps this much on screen, like the first lines of a text, in place of `hidden`. */
    shut?: {
        /** The shut size in px, read without a paint in between. */
        size: (el: HTMLElement) => number;
        /** The attribute of the shut look, set once the close has finished. */
        attribute: string;
    };
};

/**
 * Springs `ref`'s height (or width) open and shut with `open`, from the size on screen, so a reversal
 * mid flight never jumps. Shut, the element is `hidden`, so its controls leave the tab order, or keeps the
 * size `shut` gives. Returns whether the first render is shut; every later `hidden` or shut attribute is
 * written here, after the close has finished.
 */
export function useCollapse(ref: RefObject<HTMLElement | null>, open: boolean, { axis = "height", contentRef, onFound, disabled = false, shut }: CollapseOptions = {}): boolean {
    const springs = useSprings();
    const [size] = useState(() => motionValue(0));
    const [startHidden] = useState(!open);
    const prev = useRef(open);
    const runs = useRef(0);
    const found = useRef(false);
    const findable = onFound !== undefined && !disabled;

    // null is the resting open size: auto and unclipped, so content can grow and focus rings show.
    const paint = (v: number | null) => {
        const el = ref.current;
        if (!el) return;
        el.style[axis] = v === null ? "" : `${v}px`;
        el.style.overflow = v === null ? "" : "hidden";
    };

    useEffect(() => {
        const off = size.on("change", paint);
        return () => {
            off();
            size.stop();
        };
        // paint reads only the ref and axis.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [size, axis]);

    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return;
        const hide = () => el.setAttribute(shut?.attribute ?? "hidden", findable ? "until-found" : "");
        if (prev.current === open) {
            if (!open && !size.isAnimating()) hide();
            return;
        }
        prev.current = open;
        const run = ++runs.current;
        const done = () => {
            if (run !== runs.current) return;
            paint(null);
            if (!open) hide();
        };
        const from = size.isAnimating() ? size.get() : el.hidden ? 0 : el.getBoundingClientRect()[axis] / scaleOf(el);
        // A shut look stays off until the close lands.
        el.removeAttribute(shut?.attribute ?? "hidden");
        const inner = contentRef?.current;

        // Find in page opens at once, so the match it scrolls to is already in view.
        if (found.current) {
            found.current = false;
            size.stop();
            if (inner) inner.style.opacity = "";
            return paint(null);
        }
        if (springs.reduceMotion) {
            size.stop();
            if (!inner) return done();
            if (open) {
                paint(null);
                if (from === 0) inner.style.opacity = "0";
            }
            void ended(animate(inner, { opacity: open ? 1 : 0 }, springs.settle)).then(done);
            return;
        }
        if (inner) inner.style.opacity = "";
        if (!size.isAnimating()) {
            size.jump(from);
            paint(from);
        }
        const to = open ? (axis === "height" ? el.scrollHeight : el.scrollWidth) : (shut?.size(el) ?? 0);
        void ended(animate(size, to, springs.settle), size).then(done);
        // paint reads only the ref and axis, and shut is read as it is when it closes.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, size, springs, ref, axis, findable, contentRef]);

    useEffect(() => {
        const el = ref.current;
        if (!el || open || !findable) return;
        const reveal = () => {
            found.current = true;
            paint(null);
            // Synchronous, so a refusal is known here.
            flushSync(() => onFound?.());
            if (prev.current) return;
            // A controlled owner kept it shut: hide it again once the browser has shown it.
            found.current = false;
            window.setTimeout(() => {
                if (!prev.current && !el.hidden) el.setAttribute("hidden", "until-found");
            });
        };
        el.addEventListener("beforematch", reveal);
        return () => el.removeEventListener("beforematch", reveal);
    });

    return startHidden;
}
