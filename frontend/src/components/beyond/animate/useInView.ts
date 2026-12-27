"use client";

import { useEffect, useState, type RefObject } from "react";

import { ownerWindow } from "../dom";

export type UseInViewOptions = {
    /** The scroll container to watch against. Default the viewport of the window the element is in. */
    root?: RefObject<Element | null>;
    /** Grows or shrinks the root box, in CSS margin syntax. */
    margin?: string;
    /** How much must show: any pixel, all of it, or a share 0 to 1. */
    amount?: "some" | "all" | number;
    /** Stays true after the first time and stops watching. */
    once?: boolean;
    /** The value before the first report. */
    initial?: boolean;
};

const SHARE = { some: 0, all: 1 };

/** Whether the element is in view. The engine's own hook only watches the page's window, so in a popout it would never report. */
export function useInView(ref: RefObject<Element | null>, { root, margin, amount = "some", once = false, initial = false }: UseInViewOptions = {}): boolean {
    const [inView, setInView] = useState(initial);
    const settled = once && inView;
    useEffect(() => {
        const el = ref.current;
        if (!el || settled) return;
        const observer = new (ownerWindow(el).IntersectionObserver)(
            (entries) => setInView(entries[entries.length - 1].isIntersecting),
            { root: root?.current ?? undefined, rootMargin: margin, threshold: typeof amount === "number" ? amount : SHARE[amount] },
        );
        observer.observe(el);
        return () => observer.disconnect();
    }, [ref, root, margin, amount, settled]);
    return inView;
}
