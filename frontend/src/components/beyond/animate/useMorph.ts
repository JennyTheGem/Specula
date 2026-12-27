"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

import { ownerWindow } from "../dom";
import { useOwnerDocument } from "../hooks";
import { animate as spring, motionValue, type MotionValue, type Transition } from "./motion";

/** Which end the slots line up from when the count changes. `"end"` suits a window that keeps the latest values. */
export type MorphAlign = "start" | "end";

/** Slot `i` of a new count: the old slot it lines up with, or its nearest old neighbour when it is new. */
function lineUp<T>(old: T[], count: number, align: MorphAlign, i: number) {
    const j = align === "end" ? i - (count - old.length) : i;
    return { kept: j >= 0 && j < old.length, from: old[Math.min(old.length - 1, Math.max(0, j))] };
}

/** Names for the slots, so they are matched by name when some come, go or change places. */
export type MorphSlots = {
    /** One per number, all different. */
    keys: string[];
    /** Where a new slot starts. `now` is what each slot reads at this moment, the new ones before it too, and `was` holds only those there before. */
    start: (index: number, now: ReadonlyMap<string, number>, was: ReadonlyMap<string, number>) => number;
};

function enter({ keys, start }: MorphSlots, was: ReadonlyMap<string, number>) {
    const now = new Map(was);
    return keys.map((key, i) => {
        if (!now.has(key)) now.set(key, start(i, now, was));
        return now.get(key)!;
    });
}

/** The old slots by name. With as many as before, one whose name is gone goes on as the new name in its place: it was renamed. */
function byName<T>(names: string, keys: string[], values: T[]) {
    const old = JSON.parse(names) as string[];
    const [had, has] = [new Set(old), new Set(keys)];
    return new Map(old.map((key, i) => [old.length === keys.length && !has.has(key) && !had.has(keys[i]) ? keys[i] : key, values[i]]));
}

/**
 * Moves each number to its target on its own spring, starting from where it is now. A new count keeps
 * the slots that line up, and a new slot springs from its neighbour. With `slots` they are matched by name instead.
 */
export function useMorph(target: number[], transition: Transition, on: boolean, align: MorphAlign = "start", slots?: MorphSlots) {
    const key = target.join(" ");
    const names = slots && JSON.stringify(slots.keys);
    const named = useRef(slots);
    useLayoutEffect(() => { named.current = slots; });
    const [shownNames, setShownNames] = useState(names);
    const [shown, setShown] = useState(target);
    const [wasOn, setWasOn] = useState(on);
    if (on !== wasOn) setWasOn(on);
    // Just turned on: the numbers jump, so the next spring starts there.
    if (on && !wasOn) setShown(target);
    else if (on && slots && shownNames !== undefined && shownNames !== names) {
        setShown(shown.length ? enter(slots, byName(shownNames, slots.keys, shown)) : target);
    } else if (on && shown.length !== target.length) {
        setShown(target.map((t, i) => (shown.length ? lineUp(shown, target.length, align, i).from : t)));
    }
    if (shownNames !== names) setShownNames(names);
    const values = useRef<MotionValue<number>[]>([]);
    const valueNames = useRef(names);
    const doc = useOwnerDocument();

    useEffect(() => {
        const next = key ? key.split(" ").map(Number) : [];
        const old = values.current;
        if (!on) {
            old.forEach((v) => v.stop());
            values.current = [];
            return;
        }
        const before = valueNames.current;
        valueNames.current = names;
        if (named.current && names !== undefined && before !== undefined && old.length && before !== names) {
            const own = byName(before, named.current.keys, old);
            const starts = enter(named.current, new Map([...own].map(([name, v]) => [name, v.get()])));
            values.current = named.current.keys.map((name, i) => own.get(name) ?? motionValue(starts[i]));
            const kept = new Set(values.current);
            old.forEach((v) => {
                if (!kept.has(v)) v.stop();
            });
        } else if (old.length !== next.length) {
            values.current = next.map((v, i) => {
                if (!old.length) return motionValue(v);
                const { kept, from } = lineUp(old, next.length, align, i);
                return kept ? from : motionValue(from.get());
            });
            const kept = new Set(values.current);
            old.forEach((v) => {
                if (!kept.has(v)) v.stop();
            });
        }
        const view = ownerWindow(doc);
        let frame = 0;
        const redraw = () => {
            view.cancelAnimationFrame(frame);
            // reduce-motion: the frame only mirrors the springs, whose transition comes from the caller's useSprings
            frame = view.requestAnimationFrame(() => {
                setShown(values.current.map((v) => v.get()));
                // One left over from before a reorder still reads the old slots.
                setShownNames(names);
            });
        };
        const offs = values.current.map((v) => v.on("change", redraw));
        const runs = values.current.map((v, i) => spring(v, next[i], transition));
        return () => {
            offs.forEach((off) => off());
            runs.forEach((run) => run.stop());
            view.cancelAnimationFrame(frame);
        };
    }, [key, names, on, transition, align, doc]);

    return on && shown.length === target.length && shownNames === names ? shown : target;
}
