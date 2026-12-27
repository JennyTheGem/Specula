"use client";

import { useCallback, useRef, type RefObject } from "react";
import { ownerDocument, ownerWindow, parentOf } from "../dom";

type Point = { x: number; y: number };
type Pin = { el: HTMLElement; fixed: boolean } | null;

const PIN_MS = 100;

/** The nearest fixed or sticky element around `el`, itself included. */
function pinOf(el: Element | null): Pin {
    for (let at = el; at; at = parentOf(at)) {
        const { position } = ownerWindow(at).getComputedStyle(at);
        if (position === "fixed" || position === "sticky") return { el: at as HTMLElement, fixed: position === "fixed" };
    }
    return null;
}

/** Where the pin sits on screen, up to a constant and without transforms: motion takes those of its own elements off itself. */
function placeOf({ el, fixed }: NonNullable<Pin>): Point {
    const place = { x: 0, y: 0 };
    if (fixed) return place;
    for (let at: HTMLElement | null = el; at; at = at.offsetParent as HTMLElement | null) {
        place.x += at.offsetLeft;
        place.y += at.offsetTop;
    }
    for (let at = parentOf(el); at; at = parentOf(at)) {
        place.x -= at.scrollLeft;
        place.y -= at.scrollTop;
    }
    return place;
}

/**
 * For `<MotionConfig transformPagePoint>` around a `layoutId` marker or rows with `layout`. Motion counts in page coordinates,
 * so in a fixed or sticky box a page that scrolls in the same moment would throw them. There this counts from the box that
 * is pinned; anywhere else it changes nothing. `ref` is the element around the marker.
 */
export function usePointsFrom(ref: RefObject<Element | null>) {
    // One move asks for many points: the pin is looked up once for all of them.
    const known = useRef<{ pin: Pin; at: number }>({ pin: null, at: -Infinity });
    return useCallback((point: Point): Point => {
        const now = performance.now();
        if (now - known.current.at > PIN_MS) known.current = { pin: pinOf(ref.current), at: now };
        const { pin } = known.current;
        if (!pin) return point;
        const place = placeOf(pin);
        // Motion adds the main page's scroll, also in an iframe or a popout.
        const page = ownerDocument().documentElement;
        return { x: point.x - place.x - page.scrollLeft, y: point.y - place.y - page.scrollTop };
    }, [ref]);
}
