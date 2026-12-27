"use client";

import { useEffect, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent, type RefObject } from "react";

import { velocityOf } from "../animate/release";
import { onAnyScroll, ownerRoot, ownerWindow, selectionOf } from "../dom";
import { haptic, useStableHandler } from "../utils";
import { boundsOf, edgeSpeed, scrollBox, scrollBy } from "./edgeScroll";
import { holdOpensMenu, LONG_PRESS_MS, LONG_PRESS_TOLERANCE, tellLift } from "./useLongPress";

/** A pressed item and its pointer, in client px. */
export type PickUp<D> = {
    el: HTMLElement;
    data: D;
    /** Where it went down. */
    x0: number;
    y0: number;
    x: number;
    y: number;
    mouse: boolean;
};

export type PickUpOptions<D> = {
    /** The box the items sit in. A finger holding an item does not scroll it. */
    root: RefObject<HTMLElement | null>;
    /** A box that scrolls sideways: the drag scrolls it at its left and right edges, in place of the box around up and down. */
    across?: RefObject<HTMLElement | null>;
    /** Changes when `root` gets another element. */
    rootKey?: unknown;
    /** The press became a drag. Return false when there is nothing to lift. */
    onLift: (pick: PickUp<D>) => boolean;
    /** The pointer moved, or a scroll moved the box under it. */
    onMove: (pick: PickUp<D>) => void;
    /** Let go, with the pointer's speed in px per second. */
    onDrop: (pick: PickUp<D>, velocity: { x: number; y: number }) => void;
    /** Escape, a cancelled pointer, the window losing focus or `cancel()`. */
    onCancel: (pick: PickUp<D>) => void;
};

type Session<D> = {
    id: number;
    pick: PickUp<D>;
    timer: number;
    slop: number;
    /** The hold is over and went to a menu around the item. */
    ready: boolean;
    frame: number;
    phase: "press" | "held" | "cancelled";
    trail: { x: number; y: number; t: number }[];
    /** Where it listens and takes its frames from, the same until it ends. */
    view: Window;
    root: Document | ShadowRoot;
    unscroll: () => void;
};

// Mouse travel before a press becomes a drag, so a click stays a click.
const SLOP = 4;
// The edge band that scrolls the container, and the top speed in px per frame.
const EDGE = 56;
const EDGE_SPEED = 18;
// How long after a drag its click may still arrive.
const CLICK_MS = 300;

/**
 * Picking an item up and carrying it: a mouse after a few px of travel, a finger after a long press, so a swipe
 * still scrolls. In a Context menu the hold opens that, and the item lifts once the finger moves on. It scrolls the container at its edges and swallows the click a drag ends with. The caller moves the item.
 */
export function usePickUp<D>({ root, rootKey, across, ...handlers }: PickUpOptions<D>) {
    const session = useRef<Session<D> | null>(null);
    const swallow = useRef(0);
    const lift = useStableHandler(handlers.onLift);
    const move = useStableHandler(handlers.onMove);
    const drop = useStableHandler(handlers.onDrop);
    const drawBack = useStableHandler(handlers.onCancel);

    const [it] = useState(() => {
        const end = () => {
            const s = session.current;
            if (!s) return;
            session.current = null;
            window.clearTimeout(s.timer);
            s.view.cancelAnimationFrame(s.frame);
            listen(s, false);
        };
        // The click that ends a drag is not a press on the item.
        const armSwallow = () => {
            window.clearTimeout(swallow.current);
            swallow.current = window.setTimeout(() => (swallow.current = 0), CLICK_MS);
        };
        const track = (s: Session<D>, x: number, y: number) => {
            s.pick.x = x;
            s.pick.y = y;
            s.trail.push({ x, y, t: s.view.performance.now() });
            if (s.trail.length > 20) s.trail.shift();
        };
        const begin = (s: Session<D>) => {
            s.phase = "held";
            if (!lift(s.pick)) return end();
            const { el, mouse } = s.pick;
            tellLift(el);
            try { el.setPointerCapture?.(s.id); } catch { /* the pointer already ended */ }
            if (!mouse) haptic();
            // reduce-motion: the pointer drives the scroll, nothing moves by itself.
            const side = across?.current;
            const box = side ?? scrollBox(root.current ?? el);
            const tick = () => {
                if (session.current !== s || s.phase !== "held") return;
                const b = boundsOf(box, el);
                const v = side ? edgeSpeed(s.pick.x, b.left, b.right, EDGE, EDGE_SPEED) : edgeSpeed(s.pick.y, b.top, b.bottom, EDGE, EDGE_SPEED);
                if (v) {
                    scrollBy(box, side ? { left: v } : { top: v }, false, el);
                    move(s.pick);
                }
                s.frame = s.view.requestAnimationFrame(tick);
            };
            s.frame = s.view.requestAnimationFrame(tick);
        };
        /** Ends the drag. The session waits for the release, so its click is still swallowed. */
        const cancel = () => {
            const s = session.current;
            if (!s || s.phase === "cancelled") return;
            if (s.phase === "press") return end();
            s.phase = "cancelled";
            s.view.cancelAnimationFrame(s.frame);
            drawBack(s.pick);
        };
        const own = (e: PointerEvent) => (session.current?.id === e.pointerId ? session.current : null);

        const onUp = (e: PointerEvent) => {
            const s = own(e);
            if (!s) return;
            // The release is a sample too, so a pause before it reads as still.
            track(s, e.clientX, e.clientY);
            end();
            if (s.phase === "press") return;
            armSwallow();
            const speed = (axis: "x" | "y") => velocityOf(s.trail.map((p) => ({ x: p[axis], t: p.t })));
            if (s.phase === "held") drop(s.pick, { x: speed("x"), y: speed("y") });
        };
        const onMove = (e: PointerEvent) => {
            const s = own(e);
            if (!s) return;
            const { pick } = s;
            if (pick.mouse && !(e.buttons & 1)) return onUp(e);
            if (s.phase === "cancelled") return;
            if (s.phase === "press") {
                const far = Math.hypot(e.clientX - pick.x0, e.clientY - pick.y0);
                // A touch that moves before the hold fires is a scroll.
                if (s.timer) return void (far > LONG_PRESS_TOLERANCE && end());
                if (far <= s.slop) return;
                begin(s);
                if (session.current !== s) return;
            }
            if (pick.mouse) {
                e.preventDefault();
                // A collapsed one is the caret of a text field, which stays.
                const selection = selectionOf(pick.el);
                if (selection && !selection.isCollapsed) selection.removeAllRanges();
            }
            track(s, e.clientX, e.clientY);
            move(pick);
        };
        const stop = () => {
            cancel();
            end();
        };
        const onPointerCancel = (e: PointerEvent) => { if (own(e)) stop(); };
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== "Escape" || session.current?.phase !== "held") return;
            e.preventDefault();
            e.stopPropagation();
            cancel();
        };
        const onSelect = (e: Event) => { if (session.current?.pick.mouse) e.preventDefault(); };

        function listen(s: Session<D>, on: boolean) {
            const method = on ? "addEventListener" : "removeEventListener";
            s.view[method]("pointermove", onMove as EventListener);
            s.view[method]("pointerup", onUp as EventListener);
            s.view[method]("pointercancel", onPointerCancel as EventListener);
            s.view[method]("blur", stop);
            s.view[method]("keydown", onKey as EventListener, true);
            s.root[method]("selectstart", onSelect);
            if (on) s.unscroll = onAnyScroll(s.pick.el, () => { if (session.current?.phase === "held") move(session.current.pick); });
            else s.unscroll();
        }

        return {
            end,
            cancel,
            /** The item in hand, or null. */
            held: () => (session.current?.phase === "held" ? session.current.pick : null),
            /** A finger that no longer scrolls: it holds the item, or held long enough to lift it next. */
            holds: () => !!session.current && (session.current.phase === "held" || (session.current.phase === "press" && session.current.ready)),
            /** Call from an item's pointerdown. `now`: a finger lifts it without the long press, for a grip that never scrolls. `slop`: mouse travel in px before it lifts. */
            press: (e: ReactPointerEvent, el: HTMLElement, data: D, now = false, slop = SLOP) => {
                if (session.current || !e.isPrimary) return;
                const mouse = e.pointerType === "mouse";
                if (mouse && (e.button !== 0 || e.ctrlKey)) return;
                window.clearTimeout(swallow.current);
                swallow.current = 0;
                const s: Session<D> = {
                    id: e.pointerId, pick: { el, data, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, mouse },
                    timer: 0, slop, ready: false, frame: 0, phase: "press", trail: [], view: ownerWindow(el), root: ownerRoot(el), unscroll: () => {},
                };
                if (e.pointerType === "touch" && !now) {
                    s.timer = window.setTimeout(() => {
                        s.timer = 0;
                        if (session.current !== s) return;
                        if (holdOpensMenu(el)) {
                            s.ready = true;
                            s.slop = LONG_PRESS_TOLERANCE;
                        } else begin(s);
                    }, LONG_PRESS_MS);
                }
                session.current = s;
                listen(s, true);
            },
            onClickCapture: (e: MouseEvent) => {
                // A keyboard or scripted click has no detail, so it is never the drag's own.
                if (!swallow.current || !e.detail) return;
                e.preventDefault();
                e.stopPropagation();
                window.clearTimeout(swallow.current);
                swallow.current = 0;
            },
            // A held finger also opens the native context menu.
            onContextMenu: (e: MouseEvent) => { if (session.current && !session.current.pick.mouse) e.preventDefault(); },
        };
    });

    useEffect(() => it.end, [it]);

    // A finger holding an item drags it instead of scrolling the page.
    useEffect(() => {
        const el = root.current;
        if (!el) return;
        const hold = (e: TouchEvent) => { if (it.holds() && e.cancelable) e.preventDefault(); };
        el.addEventListener("touchmove", hold, { passive: false });
        return () => el.removeEventListener("touchmove", hold);
    }, [root, rootKey, it]);

    return it;
}
