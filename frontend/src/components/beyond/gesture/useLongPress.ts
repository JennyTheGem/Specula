"use client";

import { useCallback, useEffect, useRef, type MouseEvent, type PointerEvent } from "react";

import { holds, isNode, onAnyScroll } from "../dom";

/** How long a press is held before it counts. */
export const LONG_PRESS_MS = 500;
/** Pointer travel that turns a hold into a drag or scroll, which cancels it. */
export const LONG_PRESS_TOLERANCE = 10;

/** Bubbles from an item as a drag lifts it, so a menu a hold opened around it makes way. */
export const LIFT_EVENT = "beylift";
export const tellLift = (el: Element) => el.dispatchEvent(new CustomEvent(LIFT_EVENT, { bubbles: true, composed: true }));
/** In a Context menu a finger's hold opens the menu, and what it holds lifts only once it moves on. */
export const holdOpensMenu = (el: Element) => !!el.closest("[data-bey-context]");

export type LongPressOptions = {
    delay?: number;
    tolerance?: number;
};

/**
 * Press-and-hold handlers to spread on an element, for touch, pen or the main mouse button.
 * Moving past the tolerance or a scroll cancels it.
 * The click that ends a fired hold is swallowed, so the element can keep its own click.
 * `data-long-press` is "holding" then "fired" on the pressed element, for CSS feedback, written
 * straight to it so a press never re-renders the host. Returns undefined without
 * a callback, so it spreads unconditionally.
 *
 * A long press is hidden and slow: never make it the only way. Offer the same action
 * through a visible control or a menu as well.
 */
export function useLongPress(
    onLongPress: (() => void) | undefined,
    { delay = LONG_PRESS_MS, tolerance = LONG_PRESS_TOLERANCE }: LongPressOptions = {},
) {
    const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
    const start = useRef<{ x: number; y: number } | null>(null);
    const down = useRef(false);
    const fired = useRef(false);
    const unscroll = useRef<() => void>(undefined);
    const latest = useRef(onLongPress);
    useEffect(() => {
        latest.current = onLongPress;
    });
    const pressed = useRef<Element | null>(null);

    const cancel = useCallback(() => {
        clearTimeout(timer.current);
        unscroll.current?.();
        start.current = null;
        down.current = false;
        pressed.current?.removeAttribute("data-long-press");
    }, []);
    // Unmounting, or losing the callback mid press, ends the hold.
    const enabled = !!onLongPress;
    useEffect(() => cancel, [enabled, cancel]);

    if (!onLongPress) return undefined;
    return {
        onPointerDown: (e: PointerEvent) => {
            // A Ctrl+click is a right click on a Mac.
            if (e.button !== 0 || !e.isPrimary || e.ctrlKey) return;
            fired.current = false;
            down.current = true;
            start.current = { x: e.clientX, y: e.clientY };
            pressed.current?.removeAttribute("data-long-press");
            pressed.current = e.currentTarget as Element;
            pressed.current.setAttribute("data-long-press", "holding");
            clearTimeout(timer.current);
            // A scroll that moves the element under a still pointer is not a hold either. Other boxes may scroll.
            unscroll.current?.();
            const el = e.currentTarget;
            const onScroll = (s: Event) => {
                if (!isNode(s.target) || holds(s.target, el)) cancel();
            };
            unscroll.current = onAnyScroll(el, onScroll);
            timer.current = setTimeout(() => {
                fired.current = true;
                start.current = null;
                pressed.current?.setAttribute("data-long-press", "fired");
                latest.current?.();
            }, delay);
        },
        onPointerMove: (e: PointerEvent) => {
            const s = start.current;
            if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > tolerance) cancel();
        },
        onPointerUp: cancel,
        onPointerCancel: cancel,
        onPointerLeave: cancel,
        // A touch hold also opens the native context menu. A right click is left alone.
        onContextMenu: (e: MouseEvent) => {
            if (!down.current) return;
            e.preventDefault();
            e.stopPropagation();
        },
        onClickCapture: (e: MouseEvent) => {
            // A keyboard or scripted click has no detail, so it is never the hold's own.
            if (!fired.current || !e.detail) return;
            fired.current = false;
            e.preventDefault();
            e.stopPropagation();
        },
    };
}
