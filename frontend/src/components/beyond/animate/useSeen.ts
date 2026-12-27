"use client";

import { useEffect, useState, type RefObject } from "react";

import { ownerWindow } from "../dom";
import { useInView } from "./useInView";

// How much has to show: this share of it, or this many px of a tall one.
const SHARE = 0.3;
const PX = 120;

/**
 * Whether enough of a box has been in view once, for one that draws itself in. A share alone never comes for a box
 * much taller than its window. `watch` off skips the measuring.
 */
export function useSeen(ref: RefObject<HTMLElement | null>, watch = true): boolean {
    const [amount, setAmount] = useState(SHARE);
    const seen = useInView(ref, { once: true, amount });
    useEffect(() => {
        const el = ref.current;
        if (!el || seen || !watch) return;
        const observer = new (ownerWindow(el).ResizeObserver)(() => setAmount(Math.min(SHARE, PX / (el.offsetHeight || 1))));
        observer.observe(el);
        return () => observer.disconnect();
    }, [ref, seen, watch]);
    return seen;
}
