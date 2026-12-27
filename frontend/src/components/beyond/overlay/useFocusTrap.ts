"use client";

import { useEffect, useRef, type RefObject } from "react";

import { activeElement, deepActive, focusLost, holds, inInert, ownerDocument, parentOf } from "../dom";
import { useOwnerDocument } from "../useOwnerDocument";
import { focusOrigin, panelOf } from "./focusOrigin";

const CANDIDATES = 'a[href], area[href], button, input:not([type="hidden"]), select, textarea, iframe, [contenteditable], [tabindex]';

// tabIndex ignores CSS, so an element hidden by display or visibility still reports one.
function shown(el: HTMLElement, container: HTMLElement) {
    if (el.checkVisibility) return el.checkVisibility({ visibilityProperty: true });
    const visibility = getComputedStyle(el).visibility;
    if (visibility === "hidden" || visibility === "collapse") return false;
    for (let node: HTMLElement | null = el; node && node !== container.parentElement; node = node.parentElement) {
        if (getComputedStyle(node).display === "none") return false;
    }
    return true;
}

/** Everything inside `container` that Tab can reach, in document order. */
export function tabbables(container: HTMLElement): HTMLElement[] {
    return Array.from(container.querySelectorAll<HTMLElement>(CANDIDATES)).filter(
        (el) => el.tabIndex >= 0 && !el.matches(":disabled") && !el.closest("[inert], [hidden]") && shown(el, container),
    );
}

/** Where focus returns on release: an element, a ref, or a function read at that moment. */
export type FocusTarget = HTMLElement | null | RefObject<HTMLElement | null> | (() => HTMLElement | null | undefined);

export const resolveFocusTarget = (target: FocusTarget | undefined) => (typeof target === "function" ? target() : target && "current" in target ? target.current : target) as HTMLElement | null | undefined;

/**
 * The box a list or panel of the modal is portaled into, when `el` is in one: beside `container`, in the modal's own layer.
 * Null for one on the page, such as a toast.
 */
function panelBox(container: HTMLElement, el: HTMLElement | null) {
    const box = el?.closest<HTMLElement>("[data-bey-portal]");
    const layer = box?.parentElement;
    return box && layer && layer !== layer.ownerDocument.body && layer.contains(container) && !box.contains(container) ? box : null;
}

const FOLLOWING = 4;
/** Whether Tab from `el` still finds something in `box`. */
const moreIn = (box: HTMLElement, el: HTMLElement, back: boolean) =>
    tabbables(box).some((stop) => stop !== el && !!(el.compareDocumentPosition(stop) & FOLLOWING) !== back);

// Open traps, newest last. Only the top one in each document handles Tab, so a dialog opened
// over another keeps its own cycle, and one in a popout leaves the page's alone.
const traps: { doc: Document }[] = [];

/**
 * Keep Tab inside `container`, move focus in, and hand it back on release.
 *
 * Focus the content already moved inside stays there. Otherwise it goes to
 * `initialFocus`, else the first tabbable element, else the container.
 * Escape stays with the caller: only it knows whether closing is safe.
 * A panel portaled into the same layer is walked too, and Tab past its end comes back into `container`.
 * `loose` is for a trap that shares the page with live content: Tab only wraps
 * while focus is inside, and release only hands focus back if it was still there.
 * `restoreFocus` picks where focus goes back to, read on release; else the element
 * focused before. If that is gone, the first tabbable in its nearest surviving ancestor.
 * Returns the release function.
 */
export function trapFocus(
    container: HTMLElement,
    initialFocus?: HTMLElement | null,
    { loose = false, restoreFocus }: { loose?: boolean; restoreFocus?: FocusTarget } = {},
): () => void {
    const doc = ownerDocument(container);
    const self = { doc };
    traps.push(self);
    const active = deepActive(container);
    const inside = holds(container, active);
    const restoreTo = inside ? focusOrigin(container) : active;
    // A row of a menu that has closed by then gives way to the trigger.
    const panel = panelOf(restoreTo);
    const opener = panel?.opener();
    // Kept, so an opener that unmounts still tells where it was.
    const path: HTMLElement[] = [];
    for (let node = restoreTo && parentOf(restoreTo); node && node !== doc.body; node = parentOf(node)) path.push(node as HTMLElement);
    if (!inside) (initialFocus ?? tabbables(container)[0] ?? container).focus({ preventScroll: true });

    const onKey = (e: KeyboardEvent) => {
        if (e.key !== "Tab" || e.defaultPrevented || traps.filter((t) => t.doc === doc).at(-1) !== self) return;
        const focused = activeElement(container);
        if (loose && !container.contains(focused)) return;
        const panel = panelBox(container, focused);
        if (panel && moreIn(panel, focused!, e.shiftKey)) return;
        const items = tabbables(container);
        if (!items.length) {
            e.preventDefault();
            return;
        }
        const first = items[0];
        const last = items[items.length - 1];
        const inside = container.contains(focused);
        // A container holding focus itself is the start of the cycle.
        if (e.shiftKey && (focused === first || focused === container || !inside)) {
            e.preventDefault();
            last.focus();
        } else if (!e.shiftKey && (focused === last || !inside)) {
            e.preventDefault();
            first.focus();
        }
    };
    doc.addEventListener("keydown", onKey);

    return () => {
        traps.splice(traps.indexOf(self), 1);
        doc.removeEventListener("keydown", onKey);
        // An inert container drops its focus to the body, which still counts as inside.
        const held = focusLost(doc) || holds(container, deepActive(doc));
        if (loose && !held) return;
        const live = (el: HTMLElement | null | undefined) => (el?.isConnected && !inInert(el) ? el : null);
        const target = live(resolveFocusTarget(restoreFocus)) ?? (panel && !panel.open() ? null : live(restoreTo));
        if (target) return target.focus({ preventScroll: true });
        const by = live(opener);
        by?.focus({ preventScroll: true });
        // A region that takes no focus itself leaves it to the search below.
        if (by && holds(by, deepActive(doc))) return;
        // A tick later, so an app that moves focus itself on close wins; only lost focus is caught.
        queueMicrotask(() => {
            if (!focusLost(doc) && !holds(container, deepActive(doc))) return;
            for (const node of path) {
                // Never back into the closing container, which may sit in the same ancestor.
                const first = live(node) && tabbables(node).find((el) => !container.contains(el));
                if (first) return first.focus({ preventScroll: true });
            }
        });
    };
}

/** trapFocus while `active` is true. */
export function useFocusTrap(
    active: boolean,
    container: RefObject<HTMLElement | null>,
    initialFocus?: RefObject<HTMLElement | null>,
    restoreFocus?: FocusTarget,
): void {
    // Changes when Portal makes the container anew in its own document, see useModal.
    const doc = useOwnerDocument(container);
    const restore = useRef(restoreFocus);
    useEffect(() => {
        restore.current = restoreFocus;
    });
    useEffect(() => {
        const node = container.current;
        if (!active || !node) return;
        return trapFocus(node, initialFocus?.current, { restoreFocus: () => resolveFocusTarget(restore.current) });
    }, [active, container, initialFocus, doc]);
}
