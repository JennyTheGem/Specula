"use client";

import { useEffect, useRef, type RefObject } from "react";

import { holds, isElement, isShadowRoot, ownerDocument, ownerWindow } from "../dom";
import { useOwnerDocument } from "../useOwnerDocument";
import { composing } from "../utils";
import { resolveFocusTarget, trapFocus, type FocusTarget } from "./useFocusTrap";
import { lockScroll } from "./useScrollLock";

// Open modals, newest last. Only the top one in each window answers Escape.
const layers: { view: Window }[] = [];

// Live regions stay live, so announcements still reach a screen reader while a modal is open.
const KEEP = "[aria-live], [role=status], [role=alert], script, style";

// Layers made modal by inertOutside, oldest first, with what each made inert.
const inerted: { layer: HTMLElement; changed: Set<Element> }[] = [];

/** Give back any inert an older modal put on `layer` or around it, so a modal opened over it stays live. */
function reclaim(layer: HTMLElement) {
    for (const { changed } of inerted) {
        for (const el of changed) {
            if (!holds(el, layer)) continue;
            el.removeAttribute("inert");
            changed.delete(el);
        }
    }
}

/**
 * Make everything outside `layer` inert, from the layer up to the body (through
 * a shadow root's host), and return the undo. Siblings added while it holds (a late portal, a new host) go
 * inert too, except a newer modal's layer. The undo lifts only what it set.
 */
export function inertOutside(layer: HTMLElement): () => void {
    reclaim(layer);
    const own = { layer, changed: new Set<Element>() };
    inerted.push(own);
    // Each parent on the way up, with its child that leads to the layer. Portal boxes beside it have none.
    const paths = new Map<Node, Element | null>();
    const mark = (el: Element, path: Element | null) => {
        if (el === path) return;
        // What is portaled is judged one by one, so a toast stays usable.
        if (el.hasAttribute("data-bey-portal")) {
            paths.set(el, null);
            observer.observe(el, { childList: true });
            for (const child of Array.from(el.children)) mark(child, null);
            return;
        }
        if (el.hasAttribute("inert") || el.matches(KEEP)) return;
        if (inerted.slice(inerted.indexOf(own) + 1).some((newer) => holds(el, newer.layer))) return;
        el.setAttribute("inert", "");
        own.changed.add(el);
    };
    const observer = new (ownerWindow(layer).MutationObserver)((records) => {
        for (const { target, addedNodes } of records) {
            const path = paths.get(target);
            for (const added of Array.from(addedNodes)) {
                if (path !== undefined && isElement(added) && added.parentNode === target) mark(added, path);
            }
        }
    });
    const { body } = ownerDocument(layer);
    for (let node: Element = layer; node !== body; ) {
        const parent = node.parentNode as Element | ShadowRoot | null;
        if (!parent) break;
        paths.set(parent, node);
        observer.observe(parent, { childList: true });
        for (const sibling of Array.from(parent.children)) mark(sibling, node);
        if (isShadowRoot(parent)) node = parent.host;
        else if (isElement(parent)) node = parent;
        else break;
    }
    return () => {
        observer.disconnect();
        inerted.splice(inerted.indexOf(own), 1);
        for (const el of own.changed) {
            // It stays inert for a modal that is still open, unless it is inside that one or holds it or a newer one.
            const open = inerted.find((other, i) => other.layer.ownerDocument === layer.ownerDocument && !holds(other.layer, el) && !inerted.slice(i).some((modal) => holds(el, modal.layer)));
            if (open) open.changed.add(el);
            else el.removeAttribute("inert");
        }
    };
}

export type ModalOptions = {
    /** Called on Escape when this is the top modal. Leave it out for one that must be answered. */
    onEscape?: () => void;
    initialFocus?: RefObject<HTMLElement | null>;
    /** Takes focus back on close, read at that moment. Defaults to the element focused before it opened. */
    restoreFocus?: FocusTarget;
};

/**
 * Everything a modal needs while `active`: focus trapped in `box` and returned
 * on close, the page outside `layer` inert, scrolling locked, Escape routed to
 * the top modal only.
 */
export function useModal(
    active: boolean,
    layer: RefObject<HTMLElement | null>,
    box: RefObject<HTMLElement | null>,
    { onEscape, initialFocus, restoreFocus }: ModalOptions = {},
): void {
    // In an iframe without a provider Portal may make the layer anew: this changes with it, so the effect finds the new one.
    const doc = useOwnerDocument(layer);
    const escape = useRef(onEscape);
    const restore = useRef(restoreFocus);
    useEffect(() => {
        escape.current = onEscape;
        restore.current = restoreFocus;
    });

    useEffect(() => {
        const layerNode = layer.current;
        const boxNode = box.current;
        if (!active || !layerNode || !boxNode) return;
        const view = ownerWindow(layerNode);
        const self = { view };
        layers.push(self);
        // An older modal may have made this layer inert before it got here, which would block focus.
        reclaim(layerNode);
        // Focus is taken before the page goes inert, which would drop it.
        const release = trapFocus(boxNode, initialFocus?.current, { restoreFocus: () => resolveFocusTarget(restore.current) });
        const lift = inertOutside(layerNode);
        const unlock = lockScroll(layerNode);
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== "Escape" || e.defaultPrevented || composing(e) || layers.filter((l) => l.view === view).at(-1) !== self || !escape.current) return;
            e.preventDefault();
            escape.current();
        };
        // On window, so a tooltip or menu inside that takes Escape on document runs first.
        view.addEventListener("keydown", onKey);
        return () => {
            layers.splice(layers.indexOf(self), 1);
            view.removeEventListener("keydown", onKey);
            unlock();
            // The opener can only take focus back once it is no longer inert.
            lift();
            release();
        };
    }, [active, layer, box, initialFocus, doc]);
}
