"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import { ownerDocument } from "../dom";
import { useStableHandler } from "../utils";

type Refs = RefObject<Element | null> | readonly RefObject<Element | null>[];

export interface OutsideProps {
    /** Spread on the element, so a press in what it portals elsewhere counts as inside. */
    onPointerDownCapture: (event: ReactPointerEvent) => void;
}

/**
 * Calls `onOutside` when a press lands outside every element in `refs`, while `enabled`.
 * Spread the returned props on the element: a press in a child it portals elsewhere
 * (a list in a popover) then counts as inside, as React sees it.
 */
export function useClickOutside(refs: Refs, onOutside: (event: PointerEvent) => void, enabled = true): OutsideProps {
    const call = useStableHandler(onOutside);
    // The press the React tree saw, so a stopped or skipped one never leaks into the next.
    const insidePress = useRef<Event | null>(null);
    // Read at press time, so an inline array never re-adds the listener.
    const latest = useRef(refs);
    useLayoutEffect(() => {
        latest.current = refs;
    });

    useEffect(() => {
        if (!enabled) return;
        const list = () => (Array.isArray(latest.current) ? latest.current : [latest.current as RefObject<Element | null>]);
        const doc = ownerDocument(list().find((r) => r.current)?.current);
        let late: ReturnType<typeof setTimeout> | undefined;
        const down = (event: PointerEvent) => {
            clearTimeout(late);
            if (insidePress.current !== event) call(event);
        };
        // The page may stop a press on its way (a canvas that starts a drag). It is still a press outside.
        const first = (event: PointerEvent) => {
            clearTimeout(late);
            // The path still holds a target that unmounted, and reaches into shadow roots.
            const path = event.composedPath();
            if (list().some((r) => r.current && path.includes(r.current))) insidePress.current = event;
            else late = setTimeout(() => down(event));
        };
        // Added a task later: the press that enabled it may still be on its way to the document.
        const timer = setTimeout(() => {
            doc.addEventListener("pointerdown", first, true);
            doc.addEventListener("pointerdown", down);
        });
        return () => {
            clearTimeout(timer);
            clearTimeout(late);
            doc.removeEventListener("pointerdown", first, true);
            doc.removeEventListener("pointerdown", down);
        };
    }, [enabled, call]);

    return useMemo(() => ({ onPointerDownCapture: (event: ReactPointerEvent) => void (insidePress.current = event.nativeEvent) }), []);
}
