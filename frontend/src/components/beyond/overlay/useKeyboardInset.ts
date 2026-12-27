"use client";

import { useEffect, useRef, type RefObject } from "react";

import { useOwnerDocument } from "../useOwnerDocument";

/**
 * Keeps a fixed full-screen layer in the part of the screen the user can see, so an
 * on-screen keyboard never covers it. While `active`, writes `--bey-viewport-top` and
 * `--bey-keyboard` (px hidden above and below the visual viewport) onto `ref`, for the
 * layer's `inset` to read. `onKeyboard` runs when the keyboard comes up. Pinch zoom is
 * left alone, so a zoomed in reader does not drag the layer around.
 */
export function useKeyboardInset(active: boolean, ref: RefObject<HTMLElement | null>, onKeyboard?: () => void): void {
    // Changes when Portal makes the layer anew in its own document, see useModal.
    const doc = useOwnerDocument(ref);
    const latest = useRef(onKeyboard);
    useEffect(() => {
        latest.current = onKeyboard;
    });

    useEffect(() => {
        const el = ref.current;
        const v = el?.ownerDocument.defaultView?.visualViewport;
        if (!active || !el || !v) return;
        let shown = false;
        const update = () => {
            const zoomed = v.scale > 1.01;
            const top = zoomed ? 0 : Math.max(0, Math.round(v.offsetTop));
            const below = zoomed ? 0 : Math.max(0, Math.round(el.ownerDocument.documentElement.clientHeight - v.offsetTop - v.height));
            el.style.setProperty("--bey-viewport-top", `${top}px`);
            el.style.setProperty("--bey-keyboard", `${below}px`);
            if (below > 0 && !shown) latest.current?.();
            shown = below > 0;
        };
        update();
        v.addEventListener("resize", update);
        v.addEventListener("scroll", update);
        return () => {
            v.removeEventListener("resize", update);
            v.removeEventListener("scroll", update);
            el.style.removeProperty("--bey-viewport-top");
            el.style.removeProperty("--bey-keyboard");
        };
    }, [active, ref, doc]);
}
