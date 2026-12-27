"use client";

import { useCallback, useContext, useEffect, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

import { isShadowRoot, ownerDocument, ownerRoot, parentOf } from "../dom";
import { watchFocus } from "./focusOrigin";
import { useOwnerDocument } from "../useOwnerDocument";
import { PortalTargetContext } from "./portalTarget";

export type PortalProps = {
    children?: ReactNode;
    /** The element it belongs to. Its document and writing direction are used, and nothing is added next to it. Without one Portal looks where it is rendered itself. */
    near?: RefObject<Element | null>;
    /** Where to portal. Default the layer around it, else the body. null skips the layer, for a new top layer such as a modal. */
    to?: HTMLElement | null;
};

const noSubscribe = () => () => {};

// Boxes whose portal is mounted.
const held = new WeakSet<Element>();

function createBox(near?: Node | null) {
    // In the document it will be in: what React makes for it belongs to that window too. An element made in the page
    // and moved over still counts as the page's, and the motion engine would time its springs by the wrong clock.
    const box = ownerDocument(near).createElement("div");
    box.setAttribute("data-bey-portal", "");
    box.style.display = "contents";
    return box;
}

/** What hangs from an element in a dir="rtl" part of the page reads that way too. Nothing is set where it would inherit the same. */
function matchDirection(box: HTMLElement | null, near: RefObject<Element | null>) {
    const dir = near.current && getComputedStyle(near.current).direction;
    const host = box && parentOf(box);
    if (!dir || !host) return;
    if (dir === getComputedStyle(host).direction) box.removeAttribute("dir");
    else box.dir = dir;
}

/**
 * Draws its children at the end of the page, over everything else: the body of the document it is used in,
 * so also in an iframe or a popout window, or the shadow root around it, where its styles are.
 * Refs and layout effects see the children in place, as with createPortal. Renders nothing on the server.
 */
export default function Portal({ children, near, to }: PortalProps) {
    const layer = useContext(PortalTargetContext);
    const target = to === undefined ? layer : to;
    // False on the server and while hydrating: a portal there breaks hydration.
    const client = useSyncExternalStore(noSubscribe, () => true, () => false);
    if (!client || target === undefined) return null;
    if (!target) return <PagePortal near={near}>{children}</PagePortal>;
    return near && to === undefined ? <LayerPortal near={near} to={target}>{children}</LayerPortal> : createPortal(children, target);
}

function LayerPortal({ children, near, to }: { children?: ReactNode; near: RefObject<Element | null>; to: HTMLElement }) {
    const box = useRef<HTMLDivElement>(null);
    // As in PagePortal: before the layout effects of what follows, and once more for an anchor mounted together with it.
    const mark = useCallback((node: HTMLTemplateElement | null) => {
        if (node) matchDirection(node.parentElement, near);
    }, [near]);
    useEffect(() => matchDirection(box.current, near), [near]);
    return createPortal(
        <div ref={box} data-bey-portal="" style={{ display: "contents" }}>
            <template ref={mark} />
            {children}
        </div>,
        to,
    );
}

function PagePortal({ children, near }: PortalProps) {
    const provided = useOwnerDocument();
    // The anchor is normally there before what opens from it; place() corrects it when not.
    const [box, setBox] = useState(() => createBox(near?.current ?? provided));
    const [placed, setPlaced] = useState(false);
    const [around, setAround] = useState(provided);
    // Moved to another window (usePopout): a box made there, before what is in it looks for its place.
    // Not when a provider only now says where this is: place() has found that document already.
    if (around !== provided) {
        setAround(provided);
        if (ownerDocument(box) !== ownerDocument(provided)) {
            setBox(createBox(provided));
            setPlaced(false);
        }
    }

    const place = useCallback(
        (from?: Node | null) => {
            const root = ownerRoot(from);
            const host = isShadowRoot(root) ? root : root.body;
            if (ownerDocument(host) !== ownerDocument(box)) {
                // Another document than expected: a new box, so the children are mounted again, made there.
                const next = createBox(host);
                host.append(next);
                setBox(next);
            }
            if (box.parentNode !== host) host.append(box);
            watchFocus(host);
        },
        [box],
    );
    // Runs before the refs and layout effects of what follows it, so those find the box in the page.
    const mark = useCallback(
        (node: HTMLTemplateElement | null) => {
            if (!node) return;
            place(near ? near.current : node);
            if (near) matchDirection(box, near);
            else setPlaced(true);
        },
        [place, near, box],
    );

    useEffect(() => {
        held.add(box);
        // Hidden and shown again (Activity): the box was taken out, so a new marker finds its place.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        if (!box.parentNode) setPlaced(false);
        // An element mounted together with this one may only be known now.
        if (near?.current) {
            place(near.current);
            matchDirection(box, near);
        }
        return () => {
            held.delete(box);
            // A tick later: an effect run again (StrictMode) keeps the box, so focus inside it is not lost.
            queueMicrotask(() => {
                if (!held.has(box)) box.remove();
            });
        };
    }, [box, near, place]);

    return (
        <>
            {/* A template is allowed in lists and tables too. Gone again before the first paint, so it never changes what is :last-child. */}
            {!near && !placed && <template ref={mark} />}
            {createPortal(
                <>
                    {near && <template ref={mark} />}
                    {children}
                </>,
                box,
            )}
        </>
    );
}
