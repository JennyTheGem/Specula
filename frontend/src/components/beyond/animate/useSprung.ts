"use client";

import { useLayoutEffect, useRef } from "react";

import { useStableHandler } from "../hooks";
import { animate, motionValue, type MotionValue, type Transition } from "./motion";
import { useReduceMotion } from "./useReduceMotion";

/**
 * Springs each share, 0 to 1, to its target from where it is now and hands the live ones to `draw`, which writes
 * them to the elements, so a moving value never renders. The component renders the targets themselves: that is what
 * a server sends, and `draw` puts the live ones back before anyone sees it. While `on` is false (off screen, through
 * `useOnScreen`) or motion is reduced nothing moves: each value sits at its target, so one that is set as it comes
 * into view still springs.
 * `keys` name the slots where some can come, go or change places: the others keep their own spring, a new one grows from 0.
 */
export function useSprung(target: number[], transition: Transition, on: boolean, draw: (live: number[]) => void, keys?: readonly (string | number)[]) {
    const moving = !useReduceMotion() && on;
    const values = useRef(new Map<string | number, MotionValue<number>>());
    const paint = useStableHandler(() => draw(target.map((n, i) => Math.min(1, Math.max(0, values.current.get(keys?.[i] ?? i)?.get() ?? n)))));
    const slots = JSON.stringify(target.map((n, i) => [keys?.[i] ?? i, n]));
    useLayoutEffect(() => {
        const next = JSON.parse(slots) as [string | number, number][];
        const old = values.current;
        values.current = new Map(next.map(([key, n]) => [key, old.get(key) ?? motionValue(old.size ? 0 : n)]));
        const stops = next.map(([key, n]) => {
            const value = values.current.get(key)!;
            if (!moving) {
                value.jump(n);
                return () => {};
            }
            const off = value.on("change", paint);
            const run = animate(value, n, transition);
            return () => {
                off();
                run.stop();
            };
        });
        return () => stops.forEach((stop) => stop());
    }, [slots, moving, transition, paint]);
    useLayoutEffect(() => paint());
}
