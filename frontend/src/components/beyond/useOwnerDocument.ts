"use client";

import { createContext, createElement, useContext, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";

import { ownerDocument } from "./dom";

/** The document a BeyondProvider sits in when that is another one than the page's, else null. */
export const OwnerDocumentContext = createContext<Document | null>(null);

/**
 * The document `ref`'s element lives in when that is an iframe or a popout window, null for the page's own.
 * Hand it to ownerDocument() or ownerWindow() in an effect, with it in the dependencies. Without a ref, the provider's.
 */
export function useOwnerDocument(ref?: RefObject<Node | null>): Document | null {
    const provided = useContext(OwnerDocumentContext);
    // Undefined until an element was seen: null says it is in the page's own, also under a provider in another one.
    const [own, setOwn] = useState<Document | null>();
    const [around, setAround] = useState(provided);
    // Moved to another window (usePopout): what was seen before no longer counts.
    if (around !== provided) {
        setAround(provided);
        setOwn(undefined);
    }
    const known = own === undefined ? provided : own;
    // Every render, so an element mounted later is picked up. Compared first: React may render again even for an equal value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useLayoutEffect(() => {
        const node = ref?.current;
        if (!node) return;
        const next = ownerDocument(node) === ownerDocument() ? null : ownerDocument(node);
        if (next !== known) setOwn(next);
    });
    return known;
}

const noSubscribe = () => () => {};

/**
 * For a component that draws nothing where it is mounted, such as one that waits to open a dialog: draw the node there,
 * and the ref knows its window from the first commit on. A template is allowed in lists and tables too, and it is gone again
 * before it could be painted, so it never changes what is :last-child. Not in server markup.
 */
export function usePlaceMark(): [RefObject<HTMLTemplateElement | null>, ReactNode] {
    const ref = useRef<HTMLTemplateElement>(null);
    const client = useSyncExternalStore(noSubscribe, () => true, () => false);
    const [placed, setPlaced] = useState(false);
    useLayoutEffect(() => {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        if (client) setPlaced(true);
    }, [client]);
    // Handed to React as a ref, never read here.
    // eslint-disable-next-line react-hooks/refs
    return [ref, client && !placed ? createElement("template", { ref }) : null];
}
