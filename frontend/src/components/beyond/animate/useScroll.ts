"use client";

import { useEffect, useMemo, type RefObject } from "react";
import { useScroll as useEngineScroll, type UseScrollOptions } from "motion/react";

import { ownerDocument, ownerWindow } from "../dom";
import { useOwnerDocument } from "../hooks";

/** The engine's scroll values. It only listens to the page's window, so in an iframe or a popout this follows that window instead: the one `near` is in, else `target`. */
export function useScroll(options: UseScrollOptions = {}, near?: RefObject<Element | null>) {
    const { container, target } = options;
    // Null in the page itself, where the engine is used as is.
    const doc = useOwnerDocument(near ?? target);
    const page = useMemo(() => (doc && !container ? { current: ownerDocument(doc).scrollingElement as HTMLElement } : undefined), [doc, container]);

    useEffect(() => {
        const root = page?.current;
        if (!root) return;
        const view = ownerWindow(root);
        // A window's scroll event never reaches the scrolling element, which is where the engine listens.
        const pass = () => root.dispatchEvent(new view.Event("scroll"));
        view.addEventListener("scroll", pass, { passive: true });
        view.addEventListener("resize", pass);
        return () => {
            view.removeEventListener("scroll", pass);
            view.removeEventListener("resize", pass);
        };
    }, [page]);

    return useEngineScroll(page ? { ...options, container: page } : options);
}
