"use client";

import { useEffect, useRef } from "react";

import { ownerWindow } from "../dom";

// Marks the history entries pushed here, so one is never mistaken for the app's own.
const MARK = "beyOverlay";
// Tells this page's entries from ones a reload left behind.
const PAGE = Math.random();

// One per entry pushed here, innermost last. No dismiss once closed.
type Slot = { id: number; dismiss?: () => void };
const stack: Slot[] = [];
let nextId = 0;
// Backs this module made itself, whose popstate is not a back press.
let ownBacks = 0;
let listening = false;
let trimQueued = false;

function entryId(): number {
    const mark = (window.history.state as Record<string, { page?: number; id?: number } | undefined> | null)?.[MARK];
    return mark?.page === PAGE && typeof mark.id === "number" ? mark.id : -1;
}

// Once per tick, so overlays closing together, or a close and an open, are one history move.
function trim() {
    trimQueued = false;
    let n = 0;
    while (stack.length && !stack[stack.length - 1].dismiss) {
        stack.pop();
        n++;
    }
    // Only the top can be undone: an entry under an open overlay stays behind.
    for (let i = stack.length; i--; ) if (!stack[i].dismiss) stack.splice(i, 1);
    // Skip it when the app navigated past them, or back would undo that.
    if (n && entryId() >= 0) {
        ownBacks++;
        window.history.go(-n);
    }
}

function onPop() {
    if (ownBacks > 0) return void ownBacks--;
    const at = entryId();
    if (at < 0) return void stack.pop()?.dismiss?.();
    // Back closes the overlays whose entries it left. Forward closes none.
    while (stack.length && stack[stack.length - 1].id > at) stack.pop()?.dismiss?.();
}

/**
 * Closes an overlay on the browser or phone back button instead of leaving the page.
 * While `open`, a history entry is pushed; back pops it and calls `onDismiss`. Closing
 * any other way removes the entry again. With several open, back closes the innermost first.
 */
export function useBackButtonDismiss(open: boolean, onDismiss: () => void): void {
    const latest = useRef(onDismiss);
    useEffect(() => {
        latest.current = onDismiss;
    });

    useEffect(() => {
        if (!open) return;
        if (!listening) {
            listening = true;
            // The page's own: its history is the one pushed to.
            ownerWindow().addEventListener("popstate", onPop);
        }
        const dismiss = () => latest.current();
        // An entry closed this tick is taken over, so StrictMode or a swap moves no history.
        let i = stack.length;
        while (i && !stack[i - 1].dismiss) i--;
        let slot = stack[i];
        if (slot && entryId() >= 0) slot.dismiss = dismiss;
        else {
            slot = { id: nextId++, dismiss };
            stack.push(slot);
            const state: unknown = window.history.state;
            window.history.pushState({ ...(typeof state === "object" ? state : null), [MARK]: { page: PAGE, id: slot.id } }, "");
        }

        return () => {
            // Gone already: back closed it.
            if (!stack.includes(slot)) return;
            slot.dismiss = undefined;
            if (!trimQueued) {
                trimQueued = true;
                queueMicrotask(trim);
            }
        };
    }, [open]);
}
