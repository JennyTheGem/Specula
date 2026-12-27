"use client";

import { createContext, useContext } from "react";

import { activeElement, ownerDocument, ownerWindow, visibleArea } from "../dom";

// Where floating children (a select list, a tooltip, a menu) portal to. A modal
// provides its own layer, because everything outside it is inert, so a list
// portaled to the body would be drawn but could not be clicked.
// undefined while a PageLayer has no node yet: what is open from the start waits for it.
export const PortalTargetContext = createContext<HTMLElement | null | undefined>(null);

/** The layer to portal into, or null for the body. Read the body at portal time, not in render, so SSR never touches document. */
export function usePortalTarget(): HTMLElement | null {
    return useContext(PortalTargetContext) ?? null;
}

/** Marks an OverlayFrame. It contains fixed children, so they place against it instead of the window. */
export const FRAME_CLASS = "beyOverlayFrame";

/** Marks the end of a PageLayer, where a page with its own look keeps what opens over it. */
const PAGE_LAYER = "data-bey-page-layer";

/** Where a modal portals to: the frame it is kept in, else the page's own layer, else null for the body, and undefined while that layer has no node yet. */
export function useModalTarget(): { frame: HTMLElement | null; to: HTMLElement | null | undefined } {
    const target = useContext(PortalTargetContext);
    if (target === undefined) return { frame: null, to: undefined };
    const frame = target?.closest(`.${FRAME_CLASS}`) ? target : null;
    return { frame, to: frame ?? target?.closest<HTMLElement>(`[${PAGE_LAYER}]`) ?? null };
}

type Rect = { left: number; top: number; width: number; height: number };

/**
 * The anchor's rect in the space `floating` is placed in, that space (the
 * window it is in, or the OverlayFrame around it) and the floating box's writing direction.
 * Pass all three to popoverPosition.
 */
export function placeSpace(
    floating: Element,
    anchor: Rect,
): { box: Rect; viewport?: { width: number; height: number; left?: number; top?: number }; dir: "ltr" | "rtl" } {
    const dir = getComputedStyle(floating).direction === "rtl" ? "rtl" : "ltr";
    const frame = floating.closest(`.${FRAME_CLASS}`);
    // popoverPosition reads the page's own window itself.
    if (!frame) return ownerDocument(floating) === ownerDocument() ? { box: anchor, dir } : { box: anchor, viewport: visibleArea(floating), dir };
    // Fixed children sit in the frame's padding box, inside its border.
    const f = frame.getBoundingClientRect();
    const left = f.left + frame.clientLeft;
    const top = f.top + frame.clientTop;
    return {
        box: { left: anchor.left - left, top: anchor.top - top, width: anchor.width, height: anchor.height },
        viewport: { width: frame.clientWidth, height: frame.clientHeight },
        dir,
    };
}

const CLIPPED = "inset(50%)";

function show(floating: HTMLElement, on: boolean) {
    const focused = activeElement(floating);
    // A submenu sits in a panel of its own, and hands focus back to this one.
    const menu = floating.dataset.beyMenu;
    const clip = !on && (floating.contains(focused) || (menu !== undefined && !!focused?.closest(`[data-bey-menu="${menu}"]`)));
    floating.style.visibility = on || clip ? "" : "hidden";
    floating.style.clipPath = clip ? CLIPPED : "";
}

/**
 * Hides `floating` while `anchor` is scrolled or clipped out of view, so it never sits pinned
 * to an edge pointing at nothing, and shows it again when the anchor returns. Returns the cleanup.
 * With focus inside it is only clipped away: `visibility` would drop focus to the page, and the next key with it.
 * Then Enter and Space bring the anchor back into view, so they never press what nobody can see.
 * The cleanup leaves it as is, so a panel closing off screen fades out unseen;
 * the next watch on the same element sets it again, and no anchor shows it.
 */
export function hideWhileOffScreen(floating: HTMLElement, anchor: Element | null | undefined): () => void {
    const Observer = ownerWindow(floating).IntersectionObserver;
    if (!anchor || !Observer) {
        show(floating, true);
        return () => {};
    }
    const observer = new Observer((entries) => {
        show(floating, entries[entries.length - 1].isIntersecting);
    });
    observer.observe(anchor);
    const press = (event: KeyboardEvent) => {
        if (floating.style.clipPath !== CLIPPED || (event.key !== "Enter" && event.key !== " ")) return;
        event.preventDefault();
        event.stopPropagation();
        anchor.scrollIntoView({ block: "nearest" });
    };
    floating.addEventListener("keydown", press, true);
    return () => {
        observer.disconnect();
        floating.removeEventListener("keydown", press, true);
    };
}
