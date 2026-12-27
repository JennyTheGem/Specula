"use client";

import { useMemo, useRef, useState, type RefObject } from "react";

import { ownerDocument, ownerWindow, parentOf, scaleOf } from "../dom";
import type { Transition } from "./motion";
import { SWING_MAX, useSprings } from "./springs";

// left, right, top, bottom
type Sides = [number, number, number, number];
type Timed = { visualDuration?: number; bounce?: number };
type Flight = { past: boolean; held: { room: Sides; width: number; height: number } | null };

const FREE: Sides = [Infinity, Infinity, Infinity, Infinity];
// What motion writes while it moves an element by its layout.
const MOVE = /^(?:translate3d\((\S+)px, (\S+)px, 0px\) ?)?(?:scale\((\S+), (\S+)\))?$/;

/** `over` px, given less the nearer it gets to `max`. */
const soft = (over: number, max: number) => (max > 0 ? max * Math.tanh(over / max) : 0);

/** How far `el` at rest is from each side of the box around it: `track`, else what clips it, else the page. `padded` leaves the padding out. */
function roomOf(el: HTMLElement, track?: string, padded = false): Sides {
    const near = el.offsetParent as HTMLElement | null;
    if (!near) return FREE;
    const { body, documentElement: page } = ownerDocument(el);
    const clips = (at: Element) => ownerWindow(at).getComputedStyle(at).overflowY !== "visible";
    let box = track ? el.closest(track) : null;
    for (let at = parentOf(el); !box && at; at = parentOf(at)) {
        // The page scrolls with the body's overflow, unless the page sets its own.
        if (at === page || (at === body ? clips(page) && clips(at) : clips(at))) box = at;
    }
    box ??= page;
    const pad = ownerWindow(box).getComputedStyle(box);
    const inner = (side: string) => (padded ? parseFloat(pad.getPropertyValue(`padding-${side}`)) || 0 : 0);
    const n = near.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    // The page's own rect moves with its scroll already.
    const scroll = box === page ? { x: 0, y: 0 } : { x: box.scrollLeft, y: box.scrollTop };
    // All in the px `el` is laid out in. The box may stand outside what is scaled, such as the view of a zoomed canvas.
    const zoom = scaleOf(near), by = scaleOf(box) / zoom;
    const left = (n.left - b.left) / zoom + near.clientLeft - near.scrollLeft + el.offsetLeft + (scroll.x - box.clientLeft) * by;
    const top = (n.top - b.top) / zoom + near.clientTop - near.scrollTop + el.offsetTop + (scroll.y - box.clientTop) * by;
    return [
        left - inner("left") * by,
        (Math.max(box.scrollWidth, box.clientWidth) - inner("right")) * by - left - el.offsetWidth,
        top - inner("top") * by,
        (Math.max(box.scrollHeight, box.clientHeight) - inner("bottom")) * by - top - el.offsetHeight,
    ];
}

/** The px between `el`, `to` px off its rest, and the edge of its box in the direction of `way`. */
export function roomToward(el: HTMLElement, axis: "x" | "y", way: number, to = 0, track?: string): number {
    const [left, right, top, bottom] = roomOf(el, track);
    if (axis === "x") return way < 0 ? left + to : right - to;
    return way < 0 ? top + to : bottom - to;
}

/** Holds one axis: `move` px off its rest at `scale`, back as the same pair. */
function hold(move: number, scale: number, size: number, start: number, end: number, squash: boolean): [number, number] {
    const grown = (size * (scale - 1)) / 2;
    const give = squash ? Math.min(SWING_MAX, size / 4) : SWING_MAX;
    // Out over an edge it gets the room there is, in from it it may give way.
    const near = move - grown, far = move + grown;
    if (!squash) return [move < 0 ? -soft(-move, Math.min(give, start)) : soft(move, Math.min(give, end)), scale];
    const a = near < 0 ? -soft(-near, Math.min(give, start)) : soft(near, give);
    const z = far > 0 ? soft(far, Math.min(give, end)) : -soft(-far, give);
    return [(a + z) / 2, size ? (size + z - a) / size : scale];
}

/**
 * Props for a motion element that moves by its layout, so `motion="bouncy"` lets it swing past its new place and never
 * out of its box: a pill squashes against the end of `track` (a selector around it), a row stops where its list is clipped
 * or the page ends. `whole` keeps the size in a track too, and gives it the padding to swing in.
 * Any other motion setting gives `spring` back as it is.
 */
export function useSwing(spring: Transition, ref: RefObject<HTMLElement | null>, track?: string, whole = !track) {
    const { shift } = useSprings();
    const more = (shift as Timed).bounce ?? 0;
    const flight = useRef<Flight>({ past: false, held: null });
    // A move under way when the setting changes is held to its end.
    const [swung, setSwung] = useState(more > 0);
    if (more > 0 && !swung) setSwung(true);
    return useMemo(() => {
        const transformTemplate = (_: unknown, drawn: string) => {
            const { past, held } = flight.current;
            const [match, x = "0", y = "0", sx = "1", sy = "1"] = (past && held && MOVE.exec(drawn)) || [];
            if (!match || !held) return drawn;
            const [l, r, t, b] = held.room;
            const [tx, kx] = hold(+x, +sx, held.width, l, r, !whole);
            const [ty, ky] = hold(+y, +sy, held.height, t, b, !whole);
            return `translate3d(${tx}px, ${ty}px, 0px) scale(${kx}, ${ky})`;
        };
        const { visualDuration, bounce = 0 } = spring as Timed;
        if (!more || visualDuration === undefined) return swung ? { transition: spring, transformTemplate } : { transition: spring };
        const rest = () => void (flight.current = { past: false, held: null });
        const layout = {
            ...spring, bounce: Math.max(bounce, more),
            // Motion counts a move from 0 to 1000, so past 1000 is past the rest. Every row updates before any is drawn,
            // so measuring here, once per move, costs a list one layout.
            onUpdate: (at: number) => {
                const now = flight.current, el = ref.current;
                now.past = at > 1000;
                // Under half way it is a new move, no spring here swings back that far.
                if (at < 500) now.held = null;
                if (now.past && el) now.held ??= { room: roomOf(el, track, !whole), width: whole ? 0 : el.offsetWidth, height: whole ? 0 : el.offsetHeight };
            },
            onStop: rest,
            onComplete: rest,
        };
        return { transition: { ...spring, layout } as Transition, transformTemplate };
    }, [spring, more, swung, ref, track, whole]);
}
