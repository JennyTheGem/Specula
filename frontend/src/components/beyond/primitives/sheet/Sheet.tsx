"use client";

import {
    Fragment,
    useCallback,
    useEffect,
    useId,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
    useSyncExternalStore,
    type ComponentProps,
    type FocusEvent,
    type KeyboardEvent as ReactKeyboardEvent,
    type PointerEvent,
    type ReactNode,
    type Ref,
    type RefObject,
} from "react";

import { AnimatePresence, animate, motion, motionValue } from "../../animate/motion";
import { velocityOf, type Sample } from "../../animate/release";
import { useSprings } from "../../animate/springs";
import { activeElement, ownerDocument, ownerWindow, selectionOf } from "../../dom";
import Portal from "../../overlay/Portal";
import { PortalTargetContext, useModalTarget } from "../../overlay/portalTarget";
import { useBackButtonDismiss } from "../../overlay/useBackButtonDismiss";
import { tabbables, type FocusTarget } from "../../overlay/useFocusTrap";
import { useKeyboardInset } from "../../overlay/useKeyboardInset";
import { useModal } from "../../overlay/useModal";
import { DisabledContext } from "../../state/disabled";
import { composing, cx, haptic, mergeRef, useOwnerDocument, useStableHandler } from "../../utils";
import { pullOf, settleSheet, shadeAt, sheetRests, shownAt, type Limits } from "./sheetSnap";
import "./sheet.css";

export type SheetProps = {
    /** Shows it. Closing plays the exit before it unmounts. */
    open: boolean;
    /** Escape, a press on the backdrop, or a drag back out past the last rest. */
    onClose: () => void;
    /** Names the sheet, shown at its top. */
    title: ReactNode;
    /** Read after the title when it opens. */
    description?: ReactNode;
    /** Pinned under the title, above the scrolling content, such as tabs. */
    header?: ReactNode;
    /** The edge it slides in from, and is dragged back to. Left and right are physical, also in a right to left page. */
    side?: "bottom" | "left" | "right";
    /** Bottom only: visible heights as viewport fractions, ascending, such as [0.5, 0.9]. */
    snapPoints?: readonly number[];
    /** The index into snapPoints it opens at. */
    initialSnap?: number;
    /** Names the handle, which is a control once there is more than one snap point. */
    handleLabel?: string;
    /** What a screen reader hears for a snap point: its height in percent and its index. Defaults to "50%". */
    handleValueText?: (percent: number, index: number) => string;
    /** How far, in px, it gives when pulled past fully open, less the further it goes. 0 for none, as under reduce motion. */
    stretch?: number;
    /** False keeps Escape, the backdrop and the drag from closing it. Pulled away, it stretches and springs back. */
    dismissible?: boolean;
    /** The browser or phone back button closes it, through a history entry it removes again when closed another way. Only while dismissible. Off by default: a link inside that navigates and then closes it would leave that entry behind. */
    closeOnBack?: boolean;
    /** Takes focus on open. Defaults to the first focusable element, else the sheet itself. */
    initialFocus?: RefObject<HTMLElement | null>;
    /** Takes focus back on close: an element, a ref or a function read then. Defaults to the element focused before it opened. */
    restoreFocus?: FocusTarget;
    children?: ReactNode;
    className?: string;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "title" | "role" | "ref" | "children" | "onAnimationStart" | "onDrag" | "onDragStart" | "onDragEnd">;

// Movement before a press becomes a drag, a scroll or a swipe. Limits that tell them apart: a drawer
// waits longer, since a scroll inside it that starts a little sideways must stay a scroll.
const SLOP = 4;
const DRAWER_SLOP = 10;

// The longest a release's click trails it. Touch often sends none, and a later press must count.
const CLICK_MS = 300;

// These keep their own drag.
const OWN_DRAG = "input, select, textarea, [contenteditable], [role=slider], [role=switch], [draggable=true]";

type Gesture = {
    id: number;
    x: number;
    y: number;
    /** The pull the drag started from. */
    from: number;
    scroller: HTMLElement | null;
    /** Pressed on something that moves along this axis itself. */
    owned: boolean;
    /** A mouse pressed on text, which it may want to select. */
    text: boolean;
    mode: "pending" | "sheet" | "pass";
    samples: Sample[];
    limits: Limits;
};

const isContent = (el: Element) => el.classList.contains("beySheet__content");

/**
 * The nearest scrolled box between the press and the panel, which owns the gesture until it is at its end.
 * The content box itself only scrolls down: a child a little too wide must not cost a drawer its drag.
 */
function scrollerOf(target: HTMLElement, panel: HTMLElement, axis: "x" | "y"): HTMLElement | null {
    for (let el: HTMLElement | null = target; el && el !== panel; el = el.parentElement) {
        if (axis === "x" && isContent(el)) return null;
        const over = axis === "y" ? el.scrollHeight > el.clientHeight : el.scrollWidth > el.clientWidth;
        if (over && /auto|scroll/.test(getComputedStyle(el)[axis === "y" ? "overflowY" : "overflowX"])) return el;
    }
    return null;
}

/** Whether a pointer moving `way` (1 down or right, -1 up or left) has nothing left to scroll in `el`. */
function spent(el: HTMLElement, axis: "x" | "y", way: number): boolean {
    if (axis === "y") return way > 0 ? el.scrollTop <= 0 : el.scrollTop >= el.scrollHeight - el.clientHeight - 1;
    const room = el.scrollWidth - el.clientWidth;
    // Right to left counts from 0 down.
    const from = getComputedStyle(el).direction === "rtl" ? el.scrollLeft + room : el.scrollLeft;
    return way > 0 ? from <= 1 : from >= room - 1;
}

/**
 * Whether the press landed on something with a drag of its own along this axis. Its touch-action tells: a carousel,
 * a chart or a swipe row keeps the browser from panning the way it moves itself.
 */
function ownsDrag(target: HTMLElement, panel: HTMLElement, axis: "x" | "y"): boolean {
    const own = target.closest(OWN_DRAG);
    if (own && panel.contains(own)) return true;
    for (let el: HTMLElement | null = target; el && el !== panel; el = el.parentElement) {
        if (isContent(el)) return false;
        const { touchAction } = getComputedStyle(el);
        if (touchAction && !/auto|manipulation/.test(touchAction) && !touchAction.includes(`pan-${axis}`)) return true;
    }
    return false;
}

const covers = (range: Range, x: number, y: number) =>
    Array.from(range.getClientRects?.() ?? []).some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom);

/** Whether the press is on text that is selected already, which the browser drags. */
function onSelection(target: HTMLElement, x: number, y: number): boolean {
    const picked = selectionOf(target);
    return Boolean(picked?.rangeCount) && !picked!.isCollapsed && covers(picked!.getRangeAt(0), x, y);
}

/** Whether a mouse at this point would select text rather than grab the panel. */
function onText(target: HTMLElement, x: number, y: number): boolean {
    if (getComputedStyle(target).userSelect === "none" || target.closest("a[href]")) return false;
    const range = ownerDocument(target).createRange();
    return Array.from(target.childNodes).some((node) => {
        if (node.nodeType !== 3) return false;
        range.selectNodeContents(node);
        return covers(range, x, y);
    });
}

/** How much of the panel sits below the screen at its rest, so the content can pad its end into view. */
const setRest = (panel: HTMLElement, offset: number) => panel.style.setProperty("--bey-sheet-hidden", `${offset}px`);
const hiddenOf = (panel: HTMLElement) => parseFloat(panel.style.getPropertyValue("--bey-sheet-hidden")) || 0;

const percentOf = (snap: number) => Math.round(snap * 100);

const noSubscribe = () => () => {};

// A modal like Dialog: portaled to the body, the page inert and still, focus
// trapped and returned. It follows a drag by touch, pen or mouse and closes when
// pulled back out. A bottom sheet rests at each snap point on the way.
// Inside an OverlayFrame it portals into the frame instead and is not modal.
function Sheet({
    open,
    onClose,
    title,
    description,
    header,
    side = "bottom",
    snapPoints,
    initialSnap = 0,
    handleLabel = "Resize",
    handleValueText,
    stretch = 64,
    dismissible = true,
    closeOnBack = false,
    initialFocus,
    restoreFocus,
    children,
    className,
    style,
    ref,
    ...rest
}: SheetProps) {
    const springs = useSprings();
    const titleId = useId();
    const descId = useId();
    const panelId = useId();
    const layerRef = useRef<HTMLDivElement>(null);
    const panelRef = useRef<HTMLDivElement | null>(null);
    const [layer, setLayer] = useState<HTMLDivElement | null>(null);
    // In the deps below: outside the page the panel may be mounted a second time, in its own document.
    const doc = useOwnerDocument(layerRef);
    // Kept until the close animation ends, so the portal outlives `open`.
    const [mounted, setMounted] = useState(open);
    if (open && !mounted) setMounted(true);
    const hydrated = useSyncExternalStore(noSubscribe, () => true, () => false);
    const { frame, to } = useModalTarget();
    const client = hydrated && to !== undefined;
    // The panel's own x or y: 0 is fully open.
    const [pos] = useState(() => motionValue(0));
    // The backdrop, drawn from where the panel is.
    const [shade] = useState(() => motionValue(0));
    const backdropRef = useRef<HTMLDivElement>(null);
    // How far the panel reaches past its edge right now, in px, so a stretch opens no gap there.
    const skirt = useRef(0);
    const unstretch = useRef<(() => void) | null>(null);
    const give = springs.reduceMotion ? 0 : stretch;
    const gesture = useRef<Gesture | null>(null);
    const dragging = () => gesture.current?.mode === "sheet";
    // The rest it is at, an index into sheetRests: 0 is fully open.
    const restIndex = useRef(0);
    // When a drag let go, for the click that release may still bring.
    const draggedAt = useRef(-Infinity);
    const pressedBackdrop = useRef(false);
    // A drag's release speed, carried into the slide away.
    const [fling, setFling] = useState<number | null>(null);
    if (open && fling !== null) setFling(null);
    // Still on screen, sliding away, so a reopen turns it around where it is.
    const leaving = useRef(false);
    const bottom = side === "bottom";
    const axis = bottom ? "y" : "x";
    // Turns x or y into how far out it is, and back: a left drawer leaves toward 0.
    const sign = side === "left" ? -1 : 1;
    // Keyed by value, so an inline array does not replay the opening slide on every render.
    const snapKey = bottom ? snapPoints?.join() : undefined;
    const snaps = useMemo(() => (snapKey ? snapKey.split(",").map(Number) : undefined), [snapKey]);

    // A handle that takes the keyboard. With one rest there is nowhere to go.
    const stops = snaps && snaps.length > 1 ? snaps : undefined;
    const handleRef = useRef<HTMLDivElement>(null);

    // The handle comes first in the tab order, but opening starts on the content.
    const firstFocus = useMemo(() => ({
        get current() {
            const panel = panelRef.current;
            return initialFocus?.current ?? (panel && (tabbables(panel).find((el) => el !== handleRef.current) ?? panel));
        },
    }), [initialFocus]);

    useModal(open && client && !frame, layerRef, panelRef, { onEscape: dismissible ? onClose : undefined, initialFocus: firstFocus, restoreFocus });

    const setLayerNode = useCallback((node: HTMLDivElement | null) => {
        layerRef.current = node;
        setLayer(node);
    }, []);
    const setPanel = useMemo(() => mergeRef(panelRef, ref), [ref]);

    const sizeOf = useCallback((panel: HTMLElement) => (axis === "y" ? panel.offsetHeight : panel.offsetWidth) - skirt.current, [axis]);

    // Not modal in a frame, but Escape still closes it while focus is in it. On window, so a tooltip or menu inside goes first.
    useEffect(() => {
        if (!open || !frame || !dismissible) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key !== "Escape" || e.defaultPrevented || composing(e) || activeElement(frame)?.closest(".beySheet") !== layerRef.current) return;
            e.preventDefault();
            onClose();
        };
        const view = ownerWindow(frame);
        view.addEventListener("keydown", onKey);
        return () => view.removeEventListener("keydown", onKey);
    }, [open, frame, dismissible, onClose]);

    // Everything that follows the panel: a drag, a release and the way in and out all draw through here.
    useLayoutEffect(() => {
        const draw = () => {
            const panel = panelRef.current;
            if (!panel) return;
            const at = sign * pos.get();
            const size = sizeOf(panel);
            skirt.current = at < 0 ? Math.ceil(-at) + 1 : 0;
            // As a minimum, so it grows whatever width or height the app gave it.
            if (skirt.current) {
                const min = axis === "y" ? "minHeight" : "minWidth";
                const own = panel.style[min];
                unstretch.current ??= () => { panel.style[min] = own; };
                panel.style[min] = `${size + skirt.current}px`;
            } else {
                unstretch.current?.();
                unstretch.current = null;
            }
            panel.style.setProperty("--bey-sheet-skirt", `${skirt.current}px`);
            // Reduced motion fades it instead, except under a finger.
            if (!springs.reduceMotion || gesture.current?.mode === "sheet") shade.set(shadeAt(at, sheetRests(size, snaps).at(-1) ?? 0, size));
        };
        // Reduced motion switched off while it is open leaves the backdrop to this.
        draw();
        return pos.on("change", draw);
    }, [axis, sign, snaps, springs.reduceMotion, sizeOf, pos, shade]);

    // The snap points its rest was picked from.
    const restedOn = useRef(snaps);
    // Stable, so a new spring or snap point while it is open does not open it again.
    const enter = useStableHandler(() => {
        const panel = panelRef.current;
        if (!panel) return;
        restedOn.current = snaps;
        const turn = leaving.current;
        leaving.current = false;
        const size = sizeOf(panel);
        const rests = sheetRests(size, snaps);
        const rest = rests[Math.max(0, rests.length - 1 - initialSnap)] ?? 0;
        restIndex.current = Math.max(0, rests.indexOf(rest));
        setRest(panel, rest);
        if (springs.reduceMotion) {
            pos.jump(sign * rest);
            // Once more: strict mode mounts the panel twice, which puts it back to 0.
            const view = ownerWindow(panel);
            const again = view.requestAnimationFrame(() => { if (!dragging()) pos.jump(sign * rests[restIndex.current]); });
            return () => view.cancelAnimationFrame(again);
        }
        if (!turn) pos.jump(sign * size);
        const slide = animate(pos, sign * rest, springs.dialog);
        return () => slide.stop();
    });

    // Slide in from its edge to the opening rest, or from where it is when it was still leaving.
    useLayoutEffect(() => {
        // Closed while it is held, the exit has it and the drag is over.
        gesture.current = null;
        if (open) return enter();
        leaving.current = Boolean(panelRef.current);
        // client: a sheet open while hydrating has no panel until it flips.
    }, [open, client, doc, side, enter]);

    // Pointer events cannot stop a scroll, so a sheet drag cancels the touch.
    useEffect(() => {
        const panel = panelRef.current;
        if (!open || !panel) return;
        const hold = (e: TouchEvent) => { if (gesture.current?.mode === "sheet" && e.cancelable) e.preventDefault(); };
        // The browser's own link drag would take the pointer away. A draggable item or selected text keeps its own.
        const keep = (e: DragEvent) => {
            const g = gesture.current;
            if (g && g.mode !== "pass" && !g.owned && !g.text) e.preventDefault();
        };
        panel.addEventListener("touchmove", hold, { passive: false });
        panel.addEventListener("dragstart", keep);
        return () => {
            panel.removeEventListener("touchmove", hold);
            panel.removeEventListener("dragstart", keep);
        };
    }, [open, client, doc]);

    useEffect(() => () => pos.stop(), [pos]);

    // The rest is a ref, so the handle's value is written here instead of rendered.
    const tellRest = () => {
        const handle = handleRef.current;
        if (!handle || !stops) return;
        const index = Math.max(0, stops.length - 1 - restIndex.current);
        const percent = percentOf(stops[index]);
        handle.setAttribute("aria-valuenow", String(percent));
        handle.setAttribute("aria-valuetext", handleValueText?.(percent, index) ?? `${percent}%`);
    };
    useLayoutEffect(tellRest);

    /** Without a `velocity` it keeps the speed it has. */
    const settle = (panel: HTMLElement, target: number, velocity?: number, index = 0) => {
        // Moved now, the exit would never end.
        if (leaving.current) return;
        restIndex.current = index;
        setRest(panel, target);
        tellRest();
        if (springs.reduceMotion) {
            pos.jump(sign * target);
            if (backdropRef.current) animate(backdropRef.current, { opacity: 1 }, springs.release);
        }
        // The finger's speed carries into the spring, so there is no seam at release.
        else animate(pos, sign * target, { ...springs.release, ...(velocity !== undefined && { velocity: sign * velocity }) });
    };

    // Its rest again, after new snap points or a new size of its own moved it.
    const rerest = useStableHandler((slide: boolean) => {
        const panel = panelRef.current;
        if (!panel || leaving.current || dragging()) return;
        const rests = sheetRests(sizeOf(panel), snaps);
        const index = Math.min(restIndex.current, rests.length - 1);
        if (hiddenOf(panel) === rests[index] && !slide) return;
        // Already on its way it turns to the new rest, at rest it stays put on screen.
        if (slide || pos.isAnimating()) settle(panel, rests[index], undefined, index);
        else {
            setRest(panel, rests[index]);
            pos.jump(sign * rests[index]);
        }
    });

    useLayoutEffect(() => {
        if (restedOn.current === snaps) return;
        restedOn.current = snaps;
        if (open) rerest(true);
    }, [open, snaps, rerest]);

    // A turned phone or a resized window. The skirt is a border, which the observed content box leaves out.
    useEffect(() => {
        const panel = panelRef.current;
        if (!open || !panel) return;
        const view = ownerWindow(panel);
        if (!view.ResizeObserver) return;
        const observer = new view.ResizeObserver(() => rerest(false));
        observer.observe(panel);
        return () => observer.disconnect();
    }, [open, client, doc, rerest]);

    useBackButtonDismiss(open && closeOnBack && dismissible, onClose);
    // The keyboard comes up for a field in the sheet, so it opens fully to keep that field in view.
    useKeyboardInset(open && client && !frame, layerRef, () => {
        if (bottom && panelRef.current && !dragging()) settle(panelRef.current, 0);
    });

    // Keyboard focus below the screen opens the sheet fully, so focus is never hidden.
    const onFocus = (e: FocusEvent<HTMLDivElement>) => {
        rest.onFocus?.(e);
        const panel = e.currentTarget;
        const el = e.target as HTMLElement;
        const hidden = hiddenOf(panel);
        if (!hidden || el === panel || dragging() || !el.matches(":focus-visible")) return;
        if (el.getBoundingClientRect().bottom - panel.getBoundingClientRect().top > panel.offsetHeight - hidden) settle(panel, 0);
    };

    const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
        rest.onPointerDown?.(e);
        draggedAt.current = -Infinity;
        const target = e.target as HTMLElement;
        // Portaled children still bubble here.
        if (!e.isPrimary || e.button !== 0 || !e.currentTarget.contains(target)) return;
        const mouse = e.pointerType === "mouse";
        gesture.current = {
            id: e.pointerId, x: e.clientX, y: e.clientY, from: 0, mode: "pending", samples: [],
            scroller: scrollerOf(target, e.currentTarget, axis),
            owned: ownsDrag(target, e.currentTarget, axis) || (mouse && onSelection(target, e.clientX, e.clientY)),
            text: mouse && onText(target, e.clientX, e.clientY),
            limits: { low: 0, size: 1, stretch: give, closes: dismissible },
        };
    };

    const follow = (e: PointerEvent<HTMLDivElement>) => {
        const g = gesture.current;
        const panel = panelRef.current;
        if (!g || !panel || leaving.current || e.pointerId !== g.id || g.mode === "pass") return;
        if (g.mode === "pending") {
            // A mouse released outside never sent its pointerup.
            if (e.pointerType === "mouse" && !e.buttons) { gesture.current = null; return; }
            const dx = e.clientX - g.x;
            const dy = e.clientY - g.y;
            const slop = bottom ? SLOP : DRAWER_SLOP;
            if (Math.abs(dx) < slop && Math.abs(dy) < slop) return;
            // Something inside took the mouse as it was pressed, such as a scrollbar thumb.
            if (e.pointerType === "mouse" && e.target !== panel && (e.target as Element).hasPointerCapture?.(e.pointerId)) g.owned = true;
            const [along, across] = bottom ? [dy, dx] : [dx, dy];
            const moved = pos.get() !== 0;
            // Out: the sheet, once the list under the finger is at its end. In a drawer text goes first too, it is selected sideways.
            // In: the sheet until it is fully open, then the list or a text selection, else it stretches.
            const claims = !g.owned && Math.abs(along) > Math.abs(across)
                && (sign * along > 0
                    ? (!g.scroller || spent(g.scroller, axis, along)) && (bottom || moved || !g.text)
                    : moved || (!g.scroller && !g.text));
            g.mode = claims ? "sheet" : "pass";
            if (!claims) return;
            pos.stop();
            const size = Math.max(1, sizeOf(panel));
            g.limits = { low: sheetRests(size, snaps).at(-1) ?? 0, size, stretch: give, closes: dismissible };
            g.from = pullOf(sign * pos.get(), g.limits);
            g.x = e.clientX;
            g.y = e.clientY;
            panel.setPointerCapture?.(e.pointerId);
        }
        // A mouse drag would also select the text it passes over.
        if (e.pointerType === "mouse") selectionOf(panel)?.removeAllRanges();
        const shown = shownAt(g.from + sign * (bottom ? e.clientY - g.y : e.clientX - g.x), g.limits);
        g.samples.push({ x: shown, t: e.timeStamp });
        if (g.samples.length > 32) g.samples.shift();
        pos.set(sign * shown);
    };

    const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
        rest.onPointerMove?.(e);
        follow(e);
    };

    const onPointerEnd = (e: PointerEvent<HTMLDivElement>) => {
        (e.type === "pointercancel" ? rest.onPointerCancel : rest.onPointerUp)?.(e);
        const g = gesture.current;
        if (!g || e.pointerId !== g.id) return;
        gesture.current = null;
        if (g.mode !== "sheet") return;
        draggedAt.current = e.timeStamp;
        // A cancel (the system took the touch) is not a throw: it only settles.
        const cancel = e.type === "pointercancel";
        // The lift counts as a sample, so a finger that stopped first releases with no flick.
        g.samples.push({ x: sign * pos.get(), t: e.timeStamp });
        const velocity = cancel ? 0 : velocityOf(g.samples);
        const rests = sheetRests(sizeOf(e.currentTarget), snaps);
        let target = settleSheet(sign * pos.get(), velocity, rests);
        const dismiss = target === "close" && dismissible && !cancel;
        const index = target === "close" ? rests.length - 1 : rests.indexOf(target);
        // One tick as a release picks another rest or closes it, on devices that vibrate.
        if (dismiss || (!cancel && index !== restIndex.current)) haptic();
        if (target === "close") {
            if (dismiss) {
                setFling(velocity);
                onClose();
            }
            // Closed, the exit takes over from here at once. Kept open by onClose, it goes back up.
            target = rests[index];
        }
        const panel = e.currentTarget;
        const home = target;
        // Reduced motion fades it where it was let go, so it only goes back once it is known to stay open.
        if (dismiss && springs.reduceMotion) ownerWindow(panel).requestAnimationFrame(() => { if (!leaving.current) settle(panel, home, velocity, index); });
        else settle(panel, home, velocity, index);
    };

    /** To another snap point from the keyboard or a press on the handle, counted from fully open. */
    const goTo = (index: number) => {
        const panel = panelRef.current;
        if (!panel || !stops || gesture.current?.mode === "sheet") return;
        const at = Math.min(stops.length - 1, Math.max(0, index));
        if (at !== restIndex.current) settle(panel, sheetRests(sizeOf(panel), stops)[at], undefined, at);
    };
    // One taller, and from the tallest back to the lowest.
    const cycle = () => goTo(restIndex.current ? restIndex.current - 1 : Infinity);

    const onHandleKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
        if (e.altKey || e.ctrlKey || e.metaKey) return;
        if (e.key === "ArrowUp") goTo(restIndex.current - 1);
        else if (e.key === "ArrowDown") goTo(restIndex.current + 1);
        else if (e.key === "Home") goTo(Infinity);
        else if (e.key === "End") goTo(0);
        else if (e.key === "Enter" || e.key === " ") cycle();
        else return;
        e.preventDefault();
    };

    if (!mounted || !client) return null;

    // In a frame the fractions are of the frame.
    const full = snaps?.length ? `${snaps[snaps.length - 1] * 100}${frame ? "%" : "dvh"}` : undefined;
    const fade = springs.reduceMotion;
    const out = () => {
        const at = panelRef.current ? sign * sizeOf(panelRef.current) : 0;
        return bottom ? { y: at } : { x: at };
    };

    return (
        <Portal to={to}>
            <div
                ref={setLayerNode}
                // A quick mouse is off the panel before the drag has captured it.
                onPointerMove={(e) => { if (!panelRef.current?.contains(e.target as Node)) follow(e); }}
                className={cx("beySheet", `beySheet--${side}`, frame && "beySheet--framed", !open && "beySheet--closing")}
            >
                <DisabledContext.Provider value={false}>
                    <PortalTargetContext.Provider value={layer}>
                        <AnimatePresence custom={fling} onExitComplete={() => { leaving.current = false; setMounted(false); }}>
                            {open && (
                                <Fragment key="sheet">
                                    <motion.div
                                        ref={backdropRef}
                                        className="beySheet__backdrop"
                                        aria-hidden="true"
                                        onPointerDown={(e) => { pressedBackdrop.current = e.target === e.currentTarget; }}
                                        onMouseDown={(e) => e.preventDefault()}
                                        onClick={(e) => {
                                            if (dismissible && pressedBackdrop.current && e.target === e.currentTarget) onClose();
                                        }}
                                        style={{ opacity: shade }}
                                        initial={fade && { opacity: 0 }}
                                        animate={fade ? { opacity: 1 } : undefined}
                                        exit={fade ? { opacity: 0 } : undefined}
                                        transition={springs.popover}
                                    />
                                    <motion.div
                                        id={stops && panelId}
                                        {...rest}
                                        ref={setPanel}
                                        role="dialog"
                                        aria-modal={frame ? undefined : "true"}
                                        aria-labelledby={titleId}
                                        aria-describedby={cx(description && descId, rest["aria-describedby"]) || undefined}
                                        tabIndex={-1}
                                        className={cx("ui-content-container", "beySheet__panel", "ui-text", className)}
                                        style={{ [axis]: pos, ...(full && { height: full, maxHeight: "100%" }), ...style }}
                                        // A drag that ends over a row must not also press it.
                                        onClickCapture={(e) => {
                                            if (e.timeStamp - draggedAt.current < CLICK_MS) { e.preventDefault(); e.stopPropagation(); }
                                            else rest.onClickCapture?.(e);
                                        }}
                                        onFocus={onFocus}
                                        onPointerDown={onPointerDown}
                                        onPointerMove={onPointerMove}
                                        onPointerUp={onPointerEnd}
                                        onPointerCancel={onPointerEnd}
                                        initial={fade && { opacity: 0 }}
                                        animate={fade ? { opacity: 1 } : undefined}
                                        variants={{
                                            // A throw leaves at its own speed, with no seam. Anything else goes quickly the way it came.
                                            leave: (velocity: number | null) => (springs.reduceMotion
                                                ? { opacity: 0, transition: springs.exit }
                                                : { ...out(), transition: velocity ? { ...springs.release, velocity: sign * velocity } : springs.exit }),
                                        }}
                                        exit="leave"
                                        transition={springs.dialog}
                                    >
                                        {bottom && (stops ? (
                                            <div
                                                ref={handleRef}
                                                className="beySheet__handle"
                                                role="separator"
                                                tabIndex={0}
                                                aria-label={handleLabel}
                                                aria-orientation="horizontal"
                                                aria-controls={rest.id ?? panelId}
                                                aria-valuemin={percentOf(stops[0])}
                                                aria-valuemax={percentOf(stops[stops.length - 1])}
                                                onKeyDown={onHandleKey}
                                                onClick={cycle}
                                            />
                                        ) : <div className="beySheet__handle" aria-hidden="true" />)}
                                        <div className="beySheet__head">
                                            <h2 id={titleId} className="beySheet__title">{title}</h2>
                                            {description && <p id={descId} className="beySheet__description">{description}</p>}
                                        </div>
                                        {header && <div className="beySheet__header">{header}</div>}
                                        <div className="beySheet__content">{children}</div>
                                    </motion.div>
                                </Fragment>
                            )}
                        </AnimatePresence>
                    </PortalTargetContext.Provider>
                </DisabledContext.Provider>
            </div>
        </Portal>
    );
}

export default Sheet;
