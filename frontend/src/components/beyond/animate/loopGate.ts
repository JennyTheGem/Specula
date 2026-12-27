"use client";

import { useCallback, useEffect, useState, useSyncExternalStore, type RefObject } from "react";

import { isElement, isNode, ownerDocument, ownerWindow } from "../dom";
import { useOwnerDocument } from "../hooks";

/** Calls `change` when the tab or window `near` is in gets hidden or shown. Returns the cleanup. */
export const onVisibility = (change: () => void, near?: Node | null) => {
    const doc = ownerDocument(near);
    doc.addEventListener("visibilitychange", change);
    return () => doc.removeEventListener("visibilitychange", change);
};
export const isHidden = (near?: Node | null) => ownerDocument(near).visibilityState === "hidden";

/** Whether the tab or window the element is in is hidden. Without a ref, the provider's or the page's. */
export function usePageHidden(ref?: RefObject<Node | null>): boolean {
    const doc = useOwnerDocument(ref);
    const subscribe = useCallback((change: () => void) => onVisibility(change, doc), [doc]);
    return useSyncExternalStore(subscribe, () => isHidden(doc), () => false);
}

/** Whether focus on the target came from the keyboard. A browser without :focus-visible counts all focus. */
export function keyboardFocus(target: EventTarget | null): boolean {
    try {
        return isElement(target) && target.matches(":focus-visible");
    } catch {
        return true;
    }
}

/**
 * Whether the element is on screen in a visible tab, so a loop runs only while someone can see it.
 * True until the first report, so a loop on screen at mount starts at once. Without a ref only the tab counts.
 */
export function useOnScreen(ref?: RefObject<Element | null>): boolean {
    const [inView, setInView] = useState(true);
    const hidden = usePageHidden(ref);
    useEffect(() => {
        const el = ref?.current;
        const view = ownerWindow(el);
        if (!el || !view.IntersectionObserver) return;
        const observer = new view.IntersectionObserver((entries) => setInView(entries[entries.length - 1].isIntersecting));
        observer.observe(el);
        return () => observer.disconnect();
    }, [ref]);
    return inView && !hidden;
}

/**
 * Whether the user holds the element: a mouse over it, a finger or pen on it, or keyboard focus inside it.
 * A loop pauses while held, so it can be read and its links pressed. Focus from a click does not hold,
 * or the loop would stay stopped after the pointer leaves. `mouse: false` skips the mouse, for a band
 * that moves under a resting pointer while the page scrolls.
 */
export function useHeld(ref: RefObject<Element | null>, enabled = true, { mouse = true } = {}): boolean {
    const [hold, setHold] = useState({ pointer: false, focus: false });
    useEffect(() => {
        const el = ref.current;
        if (!el || !enabled) return;
        // pointerleave also follows a lifted finger and a cancelled touch, so a tap never sticks.
        const enter = (event: Event) => (mouse || (event as PointerEvent).pointerType !== "mouse") && setHold((h) => ({ ...h, pointer: true }));
        const leave = () => setHold((h) => ({ ...h, pointer: false }));
        const focusIn = (event: Event) => setHold((h) => ({ ...h, focus: keyboardFocus(event.target) }));
        const focusOut = (event: Event) => {
            const next = (event as FocusEvent).relatedTarget;
            if (!(isNode(next) && el.contains(next))) setHold((h) => ({ ...h, focus: false }));
        };
        el.addEventListener("pointerenter", enter);
        el.addEventListener("pointerleave", leave);
        el.addEventListener("focusin", focusIn);
        el.addEventListener("focusout", focusOut);
        return () => {
            el.removeEventListener("pointerenter", enter);
            el.removeEventListener("pointerleave", leave);
            el.removeEventListener("focusin", focusIn);
            el.removeEventListener("focusout", focusOut);
            setHold({ pointer: false, focus: false });
        };
    }, [ref, enabled, mouse]);
    return enabled && (hold.pointer || hold.focus);
}
