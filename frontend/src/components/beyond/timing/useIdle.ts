"use client";

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

import { ownerDocument, ownerWindow } from "../dom";
import { useOwnerDocument } from "../useOwnerDocument";

// No "scroll": a log or a chat scrolls by itself. touchmove, since a scrolling finger stops pointermove.
export const IDLE_EVENTS = ["pointermove", "pointerdown", "keydown", "wheel", "touchstart", "touchmove", "focus"] as const;

export interface IdleOptions {
    /** Window events that count as activity, caught in the capture phase. */
    events?: readonly string[];
    /** A hidden tab is idle at once. Default true. */
    hiddenCountsAsIdle?: boolean;
    /** Stops watching and reports active. */
    disabled?: boolean;
    /** An element of the component, so input counts in the window that is in, such as an iframe's. Without it, the provider's or the page's. */
    near?: RefObject<Node | null>;
    /** Given when idle began (ms since epoch), which is in the past after a slept timer. */
    onIdle?: (since: number) => void;
    onActive?: () => void;
}

/**
 * True once `timeout` ms pass with no activity, or at once while the tab is hidden.
 * Events only stamp the time; one timer checks it, so the host re-renders only on a flip.
 * Starts active, and on the server.
 */
export function useIdle(timeout: number, options: IdleOptions = {}): boolean {
    const { events = IDLE_EVENTS, hiddenCountsAsIdle = true, disabled = false } = options;
    const [idle, setIdle] = useState(false);
    const idleRef = useRef(false);
    const lastRef = useRef<number | null>(null);
    const callbacks = useRef(options);
    const page = useOwnerDocument(options.near);
    const watched = useRef(page);
    const eventKey = events.join(" ");

    useLayoutEffect(() => { callbacks.current = options; });

    useEffect(() => {
        const flip = (next: boolean, since = Date.now()) => {
            if (idleRef.current === next) return;
            idleRef.current = next;
            setIdle(next);
            if (next) callbacks.current.onIdle?.(since);
            else callbacks.current.onActive?.();
        };
        const idleSince = () => (lastRef.current ?? Date.now()) + timeout;
        if (disabled) {
            lastRef.current = null;
            flip(false);
            return;
        }

        const doc = ownerDocument(page);
        // What happened in another window until now is not known, so it starts fresh there.
        if (watched.current !== page) {
            watched.current = page;
            lastRef.current = null;
            if (!(doc.hidden && hiddenCountsAsIdle)) flip(false);
        }

        const view = ownerWindow(page);
        let timer: ReturnType<typeof setTimeout> | undefined;
        const schedule = (wait: number) => {
            clearTimeout(timer);
            // Past 2^31-1 ms setTimeout fires at once, which would spin on a huge timeout.
            timer = setTimeout(check, Math.min(Math.max(0, wait), 2 ** 31 - 1));
        };
        const check = () => {
            const left = timeout - (Date.now() - (lastRef.current ?? 0));
            if (left > 0) schedule(left);
            else flip(true, idleSince());
        };
        const active = () => {
            if (doc.hidden && hiddenCountsAsIdle) return;
            // A timer that slept through the timeout (a suspended laptop) still reports the gap before this activity.
            if (!idleRef.current && Date.now() - (lastRef.current ?? Date.now()) >= timeout) flip(true, idleSince());
            lastRef.current = Date.now();
            if (idleRef.current) {
                flip(false);
                schedule(timeout);
            }
        };
        const visibility = () => {
            if (!doc.hidden) active();
            else if (hiddenCountsAsIdle) {
                clearTimeout(timer);
                flip(true);
            }
        };

        const names = eventKey.split(" ").filter(Boolean);
        const opts = { capture: true, passive: true };
        for (const name of names) view.addEventListener(name, active, opts);
        doc.addEventListener("visibilitychange", visibility);

        lastRef.current ??= Date.now();
        if (doc.hidden && hiddenCountsAsIdle) flip(true);
        else if (!idleRef.current) check();

        return () => {
            clearTimeout(timer);
            for (const name of names) view.removeEventListener(name, active, opts);
            doc.removeEventListener("visibilitychange", visibility);
        };
    }, [timeout, hiddenCountsAsIdle, disabled, eventKey, page]);

    return idle;
}

/**
 * "online" turned to "away" after a while with no input in this page: true is 5 minutes, a number that many ms,
 * 0 and below off. Every other status passes through. A hidden tab is not away at once. `near` as in useIdle.
 */
export function useAutoAway<S extends string>(status: S | undefined, autoAway: boolean | number | undefined, near?: RefObject<Node | null>): S | "away" | undefined {
    const after = autoAway === true ? 300_000 : Number(autoAway);
    const idle = useIdle(after, { disabled: !(after > 0), hiddenCountsAsIdle: false, near });
    return idle && status === "online" ? "away" : status;
}
