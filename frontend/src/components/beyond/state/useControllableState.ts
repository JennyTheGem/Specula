"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { isDev } from "../utils";

export interface ControllableOptions<T> {
    /** Set it to control the value; leave it undefined to let the hook hold it. */
    value?: T;
    defaultValue: T;
    onChange?: (value: T) => void;
}

export type SetControllable<T> = (next: T | ((current: T) => T)) => void;

/**
 * One state for a controlled or uncontrolled value. The setter takes a value or an updater,
 * reports through `onChange` only when the value changes, and two calls in one event build
 * on each other even while the parent has not re-rendered yet. The setter is stable.
 */
export function useControllableState<T>({ value, defaultValue, onChange }: ControllableOptions<T>): [T, SetControllable<T>] {
    const [own, setOwn] = useState(defaultValue);
    const controlled = value !== undefined;
    const shown = controlled ? value : own;

    const latest = useRef({ shown, rendered: shown, controlled, onChange });
    useLayoutEffect(() => {
        latest.current = { shown, rendered: shown, controlled, onChange };
    });

    const wasControlled = useRef(controlled);
    useEffect(() => {
        if (isDev && wasControlled.current !== controlled) {
            console.warn("[useControllableState] a value switched between controlled and uncontrolled. Pass undefined only when it never takes a value.");
        }
        wasControlled.current = controlled;
    }, [controlled]);

    const set = useCallback<SetControllable<T>>((next) => {
        const now = latest.current;
        const resolved = typeof next === "function" ? (next as (current: T) => T)(now.shown) : next;
        if (Object.is(resolved, now.shown)) return;
        now.shown = resolved;
        // A parent that refuses never re-renders: drop the pending value after this event, so a retry still reports.
        if (now.controlled) queueMicrotask(() => (now.shown = now.rendered));
        else setOwn(resolved);
        now.onChange?.(resolved);
    }, []);

    return [shown, set];
}
