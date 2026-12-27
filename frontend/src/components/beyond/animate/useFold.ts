"use client";

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

import { ownerWindow, scaleOf } from "../dom";
import { animate, ended, motionValue } from "./motion";
import { useSprings } from "./springs";

// In layout px, also in something scaled.
const heightOf = (el: HTMLElement) => el.getBoundingClientRect().height / scaleOf(el);

/**
 * Springs `ref`'s height from what is on screen to its new height whenever `key` changes, such as
 * a form folding into a one line outcome. `onChange` runs first, in the same layout effect.
 */
export function useFold(ref: RefObject<HTMLElement | null>, key: unknown, onChange?: () => void) {
    const springs = useSprings();
    const [height] = useState(() => motionValue(0));
    const prev = useRef(key);
    const resting = useRef(0);
    const runs = useRef(0);
    const node = useRef<HTMLElement | null>(null);
    const observer = useRef<ResizeObserver | null>(null);

    useEffect(() => {
        const off = height.on("change", (v) => {
            const el = ref.current;
            if (!el) return;
            el.style.height = `${v}px`;
            el.style.overflow = "hidden";
        });
        // A resize without a render (wrapping, fonts) still updates where a fold starts.
        const ro = new (ownerWindow(ref.current).ResizeObserver)(() => {
            const el = ref.current;
            if (el && !height.isAnimating() && !el.style.height) resting.current = heightOf(el);
        });
        observer.current = ro;
        if (ref.current) ro.observe(ref.current);
        return () => {
            observer.current = null;
            ro.disconnect();
            off();
            height.stop();
        };
    }, [height, ref]);

    // Every render notes the resting height, so a fold springs from it.
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return;
        // A new element, such as one mounted again on reopen, has nothing on screen to fold from.
        if (el !== node.current) {
            if (node.current && prev.current !== key) onChange?.();
            node.current = el;
            prev.current = key;
            runs.current++;
            height.stop();
            el.style.height = el.style.overflow = "";
            resting.current = heightOf(el);
            observer.current?.disconnect();
            observer.current?.observe(el);
            return;
        }
        if (prev.current === key) {
            if (!height.isAnimating()) resting.current = heightOf(el);
            return;
        }
        prev.current = key;
        onChange?.();
        // From what is on screen, so a change mid flight never jumps.
        const from = height.isAnimating() ? height.get() : resting.current;
        el.style.height = el.style.overflow = "";
        const to = heightOf(el);
        const run = ++runs.current;
        const settle = () => {
            if (run !== runs.current) return;
            el.style.height = el.style.overflow = "";
            resting.current = heightOf(el);
        };
        if (springs.reduceMotion || !from || from === to) {
            height.stop();
            return settle();
        }
        if (!height.isAnimating()) height.jump(from);
        el.style.height = `${height.get()}px`;
        el.style.overflow = "hidden";
        void ended(animate(height, to, springs.settle), height).then(settle);
    });
}
