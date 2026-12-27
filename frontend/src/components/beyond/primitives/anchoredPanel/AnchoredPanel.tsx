"use client";

import {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useId,
    useLayoutEffect,
    useRef,
    useState,
    type ComponentProps,
    type CSSProperties,
    type KeyboardEvent,
    type PointerEvent,
    type ReactNode,
    type Ref,
    type RefObject,
} from "react";

import { AnimatePresence, motion } from "../../animate/motion";
import type { AnimationName, SpringTuning } from "../../animate/presets";
import { POPOVER_SCALE, useSprings } from "../../animate/springs";
import { useEntrance } from "../../animate/useEntrance";
import { activeElement, deepActive, focusLost, ownerDocument, tellMoved } from "../../dom";
import { useClickOutside } from "../../events/useClickOutside";
import Portal from "../../overlay/Portal";
import { followAnchor, placeAt } from "../../position/followAnchor";
import { pointRect, popoverPosition, type Align, type PlaceSide } from "../../position/popoverPosition";
import { tabbables } from "../../overlay/useFocusTrap";
import { cx, composing, FOCUSABLE, useMergedRef, useOwnerDocument } from "../../utils";
import "./anchoredPanel.css";

// Closest the panel comes to a viewport edge, as in popoverPosition. The CSS max-width reads it too.
const MARGIN = 8;

// Panel roles an anchor announces as the popup it opens.
const POPUPS = new Set(["dialog", "menu", "listbox", "tree", "grid"]);

// Registers an open panel with the one around it, so Escape goes to the innermost.
const Nested = createContext<(() => () => void) | null>(null);

/** Focus to the anchor, or without one to what had it before. */
const focusBack = (anchor: RefObject<HTMLElement | null> | null, before: RefObject<HTMLElement | null>) => (anchor?.current ?? before.current)?.focus({ preventScroll: true });

/** A point in viewport px, such as where a right click landed. With a size it is a box the panel stays clear of, such as selected text, x and y its top left corner. */
export type PanelPoint = { x: number; y: number; width?: number; height?: number };

export type AnchoredPanelProps = {
    /** Controlled. The panel animates out of and back into the anchor. */
    open: boolean;
    /** Called with false on Escape and on a press outside both the panel and its anchor. While the anchor is scrolled out of view the panel hides, and comes back with it. */
    onOpenChange?: (open: boolean) => void;
    /** The trigger or field it hangs from, or a point in viewport px for a menu at the pointer. A point stays put on scroll. */
    anchor: RefObject<HTMLElement | null> | PanelPoint;
    /** The anchor is the control that opens it: the anchor gets aria-expanded, aria-controls pointing at the panel, and
     *  aria-haspopup from a dialog, menu, listbox, tree or grid role. */
    expands?: boolean;
    /** Preferred side. Default "bottom", flipping when the other side has more room. */
    side?: PlaceSide;
    /** Default "start", so the panel lines up with a field's leading edge. */
    align?: Align;
    /** Gap to the anchor in px. Default 6, 0 at a point without a size. */
    offset?: number;
    /** min is at least the anchor's width, match exactly it, auto sized by the content. A point always sizes by the content.
     *  Always capped to the viewport. */
    width?: "min" | "match" | "auto";
    /** Room on the preferred side that still counts as enough, in px. Less, and it flips when the other side has more. */
    minHeight?: number;
    /** A cap in pixels on top of the room the viewport leaves. Past either, the panel scrolls. */
    maxHeight?: number;
    /**
     * How it opens and closes. Left out, it blooms: grows out of its anchor. It never leaves the anchor, so `below`, `above`,
     * `start` and `end` all slide it out from the anchor's side, whichever side it opens on.
     */
    animation?: AnimationName;
    /** The spring it opens on, over its own. It still closes quickly. */
    spring?: SpringTuning;
    /** Moves focus in on open: the first focusable element, else the panel. Leave off when a field keeps focus. */
    focusOnOpen?: boolean;
    /** With focusOnOpen: the element that takes focus instead of the first focusable one. */
    initialFocus?: RefObject<HTMLElement | null>;
    children?: ReactNode;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "ref" | "children" | "onAnimationStart" | "onDrag" | "onDragStart" | "onDragEnd">;

/** A floating panel hung from an anchor: opens below, flips above when there is no room, and caps itself to the viewport. */
export default function AnchoredPanel({
    open,
    onOpenChange,
    anchor,
    expands = false,
    side = "bottom",
    align = "start",
    offset,
    width = "min",
    minHeight = 180,
    maxHeight,
    animation,
    spring,
    focusOnOpen = false,
    initialFocus,
    children,
    className,
    style,
    onPointerDownCapture,
    onKeyDown,
    ref,
    ...rest
}: AnchoredPanelProps) {
    // The anchor element's ref, or null for a point. Its numbers stand in for a point in effect deps, so a new object each render costs nothing.
    const at = "current" in anchor ? anchor : null;
    const x = at ? NaN : (anchor as PanelPoint).x;
    const y = at ? NaN : (anchor as PanelPoint).y;
    const boxWidth = (!at && (anchor as PanelPoint).width) || 0;
    const boxHeight = (!at && (anchor as PanelPoint).height) || 0;
    const gap = offset ?? (at || boxWidth || boxHeight ? 6 : 0);
    const autoId = useId();
    const id = rest.id ?? autoId;
    const role = rest.role;
    const springs = useSprings();
    // Grows out of the edge facing the anchor, and back into it. Every side is the same way for it, its CSS turns that to the anchor.
    const entrance = useEntrance("AnchoredPanel", {
        initial: { opacity: 0, scale: POPOVER_SCALE },
        animate: { opacity: 1, scale: 1 },
        exit: { opacity: 0, scale: POPOVER_SCALE, pointerEvents: "none" },
        transition: springs.popover,
    }, animation === "above" || animation === "start" || animation === "end" ? "below" : animation, spring);
    const panel = useRef<HTMLDivElement | null>(null);
    const merged = useMergedRef(panel, ref);
    // Placed again for a new one: open from the start, the portal may mount it later (hydration) or again (a dialog's layer).
    const [mountedPanel, setMountedPanel] = useState<HTMLDivElement | null>(null);
    const setPanel = useCallback((node: HTMLDivElement | null) => {
        merged(node);
        if (node) setMountedPanel(node);
    }, [merged]);
    // In the deps below: outside the page the panel may be mounted a second time, in its own document.
    const doc = useOwnerDocument(panel);
    const enter = useContext(Nested);
    const inner = useRef(0);
    const [nest] = useState(() => () => {
        inner.current++;
        return () => void inner.current--;
    });
    const change = useRef(onOpenChange);
    useEffect(() => {
        change.current = onOpenChange;
    });
    // Kept until the exit animation ends, so the portal outlives `open`.
    const [mounted, setMounted] = useState(open);
    if (open && !mounted) setMounted(true);
    // Takes focus back on close when there is no anchor element to take it.
    const returnTo = useRef<HTMLElement | null>(null);

    useLayoutEffect(() => {
        const el = panel.current, from = at?.current;
        if (!open || !el || (at && !from)) return;
        const fit = from ? width : "auto";
        const point = { getBoundingClientRect: () => pointRect(x, y, boxWidth, boxHeight) };
        return followAnchor(el, () => from ?? point, (space) => {
            const { viewport, dir } = space;
            let box = space.box;
            const scroll = el.scrollTop;
            // The CSS max-width caps a width, but a min-width would beat it, so that one carries its own cap.
            el.style.width = fit === "match" ? `${box.width}px` : "";
            el.style.minWidth = fit === "min" ? `min(${box.width}px, calc(100vw - ${2 * MARGIN}px))` : "";
            // Sides are chosen on at most minHeight, so a long list stays below while that much fits.
            el.style.maxHeight = "";
            const natural = { width: el.offsetWidth, height: Math.min(el.offsetHeight, minHeight) };
            let first = popoverPosition(box, natural, { side, align, dir, offset: gap, margin: MARGIN, viewport });
            // A box that fills the window leaves no room beside it, so the panel lies over its end.
            if (boxHeight && first.maxHeight < natural.height) {
                box = { ...box, top: box.top + box.height, height: 0 };
                first = popoverPosition(box, natural, { side, align, dir, offset: gap, margin: MARGIN, viewport });
            }
            el.style.maxHeight = `${Math.min(first.maxHeight, maxHeight ?? Infinity)}px`;
            placeAt(el, { ...space, box }, { side: first.side, align: first.align, offset: gap, margin: MARGIN, flip: false });
            el.scrollTop = scroll;
        }, { sizes: true });
    }, [open, mounted, doc, mountedPanel, at, x, y, boxWidth, boxHeight, side, align, gap, width, minHeight, maxHeight]);

    useLayoutEffect(() => {
        const from = at?.current;
        if (!expands || !from) return;
        const popup = role && POPUPS.has(role) ? role : null;
        from.setAttribute("aria-expanded", String(open));
        if (open) from.setAttribute("aria-controls", id);
        if (popup) from.setAttribute("aria-haspopup", popup);
        return () => {
            from.removeAttribute("aria-expanded");
            from.removeAttribute("aria-controls");
            if (popup) from.removeAttribute("aria-haspopup");
        };
    }, [expands, at, open, id, role]);

    // A press anywhere in the panel's React tree counts as inside, nested portals included.
    const outside = useClickOutside(at ? [panel, at] : panel, () => change.current?.(false), open);

    useEffect(() => {
        if (!open) return;
        const leave = enter?.();
        // Marked handled, so a dialog around it stays open for the next Escape.
        const onKey = (event: globalThis.KeyboardEvent) => {
            if (event.key !== "Escape" || event.defaultPrevented || composing(event) || inner.current > 0) return;
            event.preventDefault();
            change.current?.(false);
        };
        const page = ownerDocument(panel.current);
        page.addEventListener("keydown", onKey);
        return () => {
            leave?.();
            page.removeEventListener("keydown", onKey);
        };
    }, [open, doc, enter]);

    // The panel that was on screen when focus last moved. Another one while open was mounted again, its focus gone with it.
    const seen = useRef<HTMLElement | null>(null);
    useLayoutEffect(() => {
        const el = panel.current;
        if (!open) seen.current = null;
        if (!el) return;
        const same = seen.current === el, again = seen.current !== null && !same;
        if (open && el.isConnected) seen.current = el;
        if (open && !el.contains(activeElement(el)) && !((doc || again) && returnTo.current && focusLost(el))) returnTo.current = deepActive(el);
        // Run again on the same panel, it leaves focus where its content put it.
        if (open && focusOnOpen && !(same && el.contains(activeElement(el)))) (initialFocus?.current ?? el.querySelector<HTMLElement>(FOCUSABLE) ?? el).focus({ preventScroll: true });
        // Closing with focus inside hands it back to the anchor, so the keyboard keeps its place.
        if (!open && el.contains(activeElement(el))) focusBack(at, returnTo);
        // mountedPanel: the portal may mount it after the first run (hydration), or again (a dialog's layer).
    }, [open, mounted, doc, mountedPanel, focusOnOpen, initialFocus, at]);

    if (!mounted) return null;

    return (
        <Portal near={at ?? undefined}>
            <AnimatePresence onExitComplete={() => setMounted(false)}>
                {open && (
                    <motion.div
                        key="panel"
                        {...rest}
                        id={id}
                        ref={setPanel}
                        tabIndex={focusOnOpen ? -1 : rest.tabIndex}
                        className={cx("ui-content-container", "beyAnchoredPanel", "ui-text", className)}
                        // After style, so the CSS cap always agrees with the margin placement keeps.
                        style={{ ...style, "--bey-panel-margin": `${MARGIN}px` } as CSSProperties}
                        onPointerDownCapture={(event: PointerEvent<HTMLDivElement>) => {
                            onPointerDownCapture?.(event);
                            outside.onPointerDownCapture(event);
                        }}
                        onKeyDown={(event: KeyboardEvent<HTMLDivElement>) => {
                            onKeyDown?.(event);
                            // Where focus is now, not where the key came from: a panel inside may just have handed it back here.
                            if (event.key !== "Tab" || event.defaultPrevented || !event.currentTarget.contains(activeElement(event.currentTarget))) return;
                            const items = tabbables(event.currentTarget);
                            if (items.length && activeElement(event.currentTarget) !== (event.shiftKey ? items[0] : items[items.length - 1])) return;
                            // Portaled, so the page's tab order would skip it: leaving picks up at the anchor instead.
                            if (event.shiftKey) event.preventDefault();
                            focusBack(at, returnTo);
                            change.current?.(false);
                        }}
                        {...entrance}
                        // For a panel opened in this one while it was still growing.
                        onAnimationComplete={() => tellMoved(panel.current)}
                    >
                        <Nested.Provider value={nest}>{children}</Nested.Provider>
                    </motion.div>
                )}
            </AnimatePresence>
        </Portal>
    );
}
