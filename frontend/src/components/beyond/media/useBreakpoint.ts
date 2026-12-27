"use client";

import { createContext, useCallback, useContext, useMemo, useSyncExternalStore } from "react";

import { ownerWindow } from "../dom";
import { useOwnerDocument } from "../useOwnerDocument";

/**
 * For a page drawn at another width than its window's, such as a phone screen on a design canvas: how wide it is, in px.
 * The hooks here answer min-width and max-width in px from it, all else asks the window. The Activity island's styles read --bey-viewport-width, so set that on the page too.
 */
export const MediaWidthContext = createContext<number | null>(null);

const atWidth = (query: string, width: number | null) =>
    width === null ? query : query.replace(/\((min|max)-width:\s*(-?[\d.]+)px\)/g, (_, side, px) => ((side === "min" ? width >= Number(px) : width <= Number(px)) ? "(min-width: 0px)" : "(max-width: 0px)"));

/**
 * Whether a media query matches, kept current. `initial` is the answer on the server and during
 * hydration, so a server render can guess what most visitors match and not flip after load.
 * In an iframe or a popout with its own BeyondProvider it asks that window.
 */
export function useMedia(asked: string, initial = false): boolean {
    const doc = useOwnerDocument();
    const query = atWidth(asked, useContext(MediaWidthContext));
    const subscribe = useCallback(
        (change: () => void) => {
            const list = ownerWindow(doc).matchMedia(query);
            list.addEventListener("change", change);
            return () => list.removeEventListener("change", change);
        },
        [query, doc],
    );
    return useSyncExternalStore(subscribe, () => ownerWindow(doc).matchMedia(query).matches, () => initial);
}

/** Breakpoint names mapped to the viewport width, in px, where each starts. */
export const BREAKPOINTS = { phone: 0, tablet: 641, desktop: 1025 } as const;

export type Breakpoint = keyof typeof BREAKPOINTS;

/** The widest breakpoint the viewport has reached. The narrowest on the server, mobile first. */
export function useBreakpoint(): Breakpoint;
export function useBreakpoint<K extends string>(breakpoints: Record<K, number>): K;
export function useBreakpoint(breakpoints: Record<string, number> = BREAKPOINTS): string {
    const doc = useOwnerDocument();
    const width = useContext(MediaWidthContext);
    // A string key, so an inline object does not resubscribe on every render.
    const key = JSON.stringify(Object.entries(breakpoints).sort((a, b) => b[1] - a[1]));
    const sorted = useMemo(() => JSON.parse(key) as [string, number][], [key]);
    const subscribe = useCallback(
        (change: () => void) => {
            const lists = sorted.map(([, min]) => ownerWindow(doc).matchMedia(atWidth(`(min-width: ${min}px)`, width)));
            lists.forEach((list) => list.addEventListener("change", change));
            return () => lists.forEach((list) => list.removeEventListener("change", change));
        },
        [sorted, doc, width],
    );
    const read = (match: (min: number) => boolean) => (sorted.find(([, min]) => match(min)) ?? sorted[sorted.length - 1])[0];
    return useSyncExternalStore(
        subscribe,
        () => read((min) => min <= 0 || ownerWindow(doc).matchMedia(atWidth(`(min-width: ${min}px)`, width)).matches),
        () => read(() => false),
    );
}
