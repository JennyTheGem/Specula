"use client";

import { useLayoutEffect, useState, type RefObject } from "react";

import { isShadowRoot, ownerDocument, ownerRoot } from "../dom";

/**
 * The `root` for an AnimatePresence with mode="popLayout": the engine takes a leaving item out of the layout
 * with a style rule, which has to be in the document or shadow root `ref` is in. Undefined in the page itself.
 */
export function usePopRoot(ref: RefObject<Node | null>): HTMLElement | ShadowRoot | undefined {
    const [root, setRoot] = useState<HTMLElement | ShadowRoot>();
    // Every render, so an element mounted later is picked up. Compared first: React may render again even for an equal value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useLayoutEffect(() => {
        if (!ref.current) return;
        const at = ownerRoot(ref.current);
        const next = isShadowRoot(at) ? at : at === ownerDocument() ? undefined : at.head;
        if (next !== root) setRoot(next);
    });
    return root;
}
