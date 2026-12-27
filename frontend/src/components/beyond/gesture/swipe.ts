// A sideways swipe on any element, by touch, pen or mouse, in plain DOM, and the math behind it. Offsets are logical:
// positive reveals the leading action, negative the trailing one.
import { heading, rubberband, velocityOf, type Sample } from "../animate/release";
import { eventTarget, holds, ownerDocument, ownerWindow, parentOf, scaleOf, selectionOf, startedIn } from "../dom";

export { rubberband, velocityOf, type Sample };

/** Finger travel before the swipe decides between sideways and a scroll. */
export const SLOP = 10;

export type Side = "leading" | "trailing";

/**
 * What the row can reach: which sides have an action, the commit distance, the row width.
 * `held` is an offset grabbed mid glide: the band runs free up to it on its side, so the grab follows the finger 1:1.
 * `leadingOpen` and `trailingOpen` are the widths a side rests open at to show its buttons (0: it only fires).
 * `full` lets a side that rests open fire too, once pulled `threshold` past its buttons.
 */
export type Reach = { leading: boolean; trailing: boolean; threshold: number; width: number; held?: number; leadingOpen?: number; trailingOpen?: number; full?: boolean };

const openOf = (forward: boolean, r: Reach) => (forward ? r.leadingOpen : r.trailingOpen) ?? 0;

/** How far a side travels before it fires: the threshold, or that far past its buttons. Infinity when it never fires. */
export function fireAt(forward: boolean, r: Reach) {
    const open = openOf(forward, r);
    return !open ? r.threshold : r.full ? open + r.threshold : Infinity;
}

const unrubber = (shown: number, size: number, c = 0.55) => (shown * size) / (c * Math.max(1, size - shown));
// Guarded by a share of size, so a band over a small range (a zoom of 1 to 4) still inverts.
const unrubberRange = (shown: number, size: number) => (size > 0 ? (shown * size) / (0.55 * Math.max(size / 100, size - shown)) : 0);

/** Free from `lo` to `hi`, resisting past either end over `size`. */
export const bandRange = (v: number, lo: number, hi: number, size: number) =>
    v < lo ? lo - rubberband(lo - v, size) : v > hi ? hi + rubberband(v - hi, size) : v;

/** The value that `bandRange` shows as `v`, so a grab mid glide continues from what is on screen. */
export const unbandRange = (v: number, lo: number, hi: number, size: number) =>
    v < lo ? lo - unrubberRange(lo - v, size) : v > hi ? hi + unrubberRange(v - hi, size) : v;

// Toward an action: free up to the threshold, then resisting over the row width.
// Toward nothing: resisting from the start, so it gives a little and never far.
// A side with buttons runs free to where it fires, or to its buttons when it never does. An endless threshold runs free.
const limits = (travel: number, r: Reach) => {
    const has = travel > 0 ? r.leading : r.trailing;
    const held = r.held && Math.sign(r.held) === Math.sign(travel) ? Math.abs(r.held) : 0;
    const fire = fireAt(travel > 0, r);
    const reach = Number.isFinite(fire) ? fire : openOf(travel > 0, r) || fire;
    return { free: has ? Math.max(reach, held) : 0, size: has ? Math.max(r.width, r.threshold * 4) : r.threshold / 2 };
};

/** The offset shown for `travel` px of finger. */
export function band(travel: number, r: Reach) {
    const { free, size } = limits(travel, r);
    const t = Math.abs(travel);
    return Math.sign(travel) * (t <= free ? t : free + rubberband(t - free, size));
}

/** The finger travel that shows `shown`, so a grab mid glide continues from what is on screen. */
export function unband(shown: number, r: Reach) {
    const { free, size } = limits(shown, r);
    const s = Math.abs(shown);
    return Math.sign(shown) * (s <= free ? s : free + unrubber(s - free, size));
}

/** The side armed at `offset`: past where it fires, toward an action. */
export function armedAt(offset: number, r: Reach): Side | null {
    if (offset >= fireAt(true, r) && r.leading) return "leading";
    if (offset <= -fireAt(false, r) && r.trailing) return "trailing";
    return null;
}

/** The action a release fires, from where it is heading rather than where the finger let go. Only the side being shown can fire. */
export function decide(offset: number, velocity: number, r: Reach): Side | null {
    const rest = heading(offset, velocity);
    // A side with buttons fires only once pulled past them too, so a flick that meant to open them never fires the first.
    const fires = (forward: boolean, at: number) => {
        const fire = fireAt(forward, r);
        return Math.abs(rest) >= fire && (!openOf(forward, r) || Math.abs(at) >= fire);
    };
    if (offset > 0 && r.leading && rest > 0 && fires(true, offset)) return "leading";
    if (offset < 0 && r.trailing && rest < 0 && fires(false, offset)) return "trailing";
    return null;
}

/** Where a release that fires nothing comes to rest: open on the side shown when heading past half its buttons, else closed. */
export function restAt(offset: number, velocity: number, r: Reach): number {
    const open = offset > 0 && r.leading ? openOf(true, r) : offset < 0 && r.trailing ? openOf(false, r) : 0;
    const rest = heading(offset, velocity) * Math.sign(offset);
    return open && rest >= open / 2 ? Math.sign(offset) * open : 0;
}

export type SwipeOptions = {
    /** Read when the swipe claims a touch. */
    reach: () => Reach;
    /** Read on touch down. False leaves the touch alone. */
    canStart: () => boolean;
    /** The logical offset on screen right now. */
    current: () => number;
    /** Touch down: stop any glide, the finger has the row. */
    onCatch: () => void;
    onMove: (offset: number) => void;
    /** `velocity` is null when the touch was cancelled or never swiped. */
    onEnd: (offset: number, velocity: number | null) => void;
    /** A mouse drag may start on a button, link or image too. A plain click still presses it. */
    grabControls?: boolean;
};

export type WheelOptions = {
    /** Logical px the wheel moved, forward positive. */
    onWheel: (px: number) => void;
    /** The wheel has been still for `idle` ms. */
    onIdle: () => void;
    idle?: number;
};

// A wheel line in px, for wheels that count in lines.
const LINE = 16;

/**
 * Reports a horizontal wheel or trackpad, and Shift with a vertical wheel, on `el`. A vertical wheel is left to the page,
 * a pinch zoom to the browser and a sideways scroller under the pointer keeps its own wheel. Returns the cleanup.
 */
export function attachWheel(el: HTMLElement, { onWheel, onIdle, idle = 140 }: WheelOptions) {
    let timer = 0;
    const wheel = (e: WheelEvent) => {
        if (e.ctrlKey) return;
        const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.shiftKey ? e.deltaY : 0;
        if (!delta) return;
        for (let n = eventTarget(e); n && n !== el; n = parentOf(n)) {
            if (n.scrollWidth > n.clientWidth && /auto|scroll/.test(getComputedStyle(n).overflowX)) return;
        }
        e.preventDefault();
        const unit = e.deltaMode === 1 ? LINE : e.deltaMode === 2 ? el.clientWidth : 1;
        const dir = getComputedStyle(el).direction === "rtl" ? -1 : 1;
        onWheel(dir * delta * unit);
        window.clearTimeout(timer);
        timer = window.setTimeout(onIdle, idle);
    };
    el.addEventListener("wheel", wheel, { passive: false });
    return () => {
        window.clearTimeout(timer);
        el.removeEventListener("wheel", wheel);
    };
}

// A mouse press here keeps its own drag: a field's selection, a slider or switch, a control, a link or image drag.
const FIELDS = "input, textarea, select, [role='slider'], [role='switch'], [draggable='true'], [contenteditable]:not([contenteditable='false'])";
const OWN_DRAG = `${FIELDS}, button, a[href], img`;

/** Reports a horizontal swipe on `el`, by touch, pen or a main button mouse drag. Returns the cleanup. */
export function attachSwipe(el: HTMLElement, { reach, canStart, current, onCatch, onMove, onEnd, grabControls = false }: SwipeOptions) {
    const doc = ownerDocument(el);
    const view = ownerWindow(el);
    let id: number | null = null;
    // `zoom`: screen px per px of the row, which offsets count in.
    let x = 0, y = 0, base = 0, dir = 1, offset = 0, zoom = 1;
    let claimed = false, mouse = false, kind = "", swallow = 0;
    let r: Reach = reach();
    let samples: Sample[] = [];

    // What a mouse drag needs that a finger does not.
    const noSelect = (e: Event) => e.preventDefault();
    const key = (e: KeyboardEvent) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        finish(null);
    };
    const blur = () => finish(null);
    const listen = (on: boolean) => {
        const method = on ? "addEventListener" : "removeEventListener";
        doc[method]("selectstart", noSelect);
        view[method]("keydown", key as EventListener, true);
        view[method]("blur", blur);
    };

    // The pointer is captured only once it swipes. Let go beside the row before that, only the window hears it.
    const away = (e: PointerEvent) => {
        if (startedIn(e, el)) return;
        if (e.type === "pointerup") up(e);
        else cancel(e);
    };
    const watch = (on: boolean) => {
        const method = on ? "addEventListener" : "removeEventListener";
        view[method]("pointerup", away as EventListener, true);
        view[method]("pointercancel", away as EventListener, true);
    };

    const finish = (velocity: number | null) => {
        if (id === null) return;
        watch(false);
        if (el.hasPointerCapture?.(id)) el.releasePointerCapture(id);
        id = null;
        if (claimed) {
            claimed = false;
            if (mouse) listen(false);
            el.removeAttribute("data-dragging");
            // The lift after a swipe is not a press on the row.
            window.clearTimeout(swallow);
            swallow = window.setTimeout(() => { swallow = 0; }, 300);
            onEnd(offset, velocity);
        } else onEnd(current(), null);
    };

    const down = (e: PointerEvent) => {
        // A new first press of the same kind: the end of the last one never got here, a child stopped it.
        if (e.isPrimary && e.pointerType === kind) finish(null);
        window.clearTimeout(swallow);
        swallow = 0;
        if (id !== null || !e.isPrimary || !canStart()) return;
        mouse = e.pointerType === "mouse";
        if (mouse && e.button !== 0) return;
        const target = eventTarget(e);
        const hold = target?.closest?.(mouse ? `[data-no-swipe], ${grabControls ? FIELDS : OWN_DRAG}` : "[data-no-swipe]");
        if (hold && holds(el, hold)) return;
        id = e.pointerId;
        kind = e.pointerType;
        x = e.clientX;
        y = e.clientY;
        watch(true);
        onCatch();
    };

    const move = (e: PointerEvent) => {
        if (e.pointerId !== id) return;
        // Released where no window hears it, such as over an iframe.
        if (mouse && !(e.buttons & 1)) return finish(null);
        if (!claimed) {
            const dx = e.clientX - x, dy = e.clientY - y;
            if (Math.max(Math.abs(dx), Math.abs(dy)) <= SLOP) return;
            // Mostly vertical: the browser's scroll, or a mouse selecting text.
            if (Math.abs(dy) >= Math.abs(dx)) return finish(null);
            claimed = true;
            r = reach();
            zoom = scaleOf(el);
            dir = getComputedStyle(el).direction === "rtl" ? -1 : 1;
            // From the slop's edge, so the row starts at the finger without a jump.
            x += Math.sign(dx) * SLOP;
            base = unband(current(), r);
            samples = [];
            el.setAttribute("data-dragging", "");
            try { el.setPointerCapture?.(e.pointerId); } catch { /* the pointer already ended */ }
            if (mouse) listen(true);
        }
        if (mouse) {
            selectionOf(el)?.removeAllRanges();
            e.preventDefault();
        }
        const travel = base + (dir * (e.clientX - x)) / zoom;
        samples.push({ x: travel, t: e.timeStamp });
        if (samples.length > 8) samples.shift();
        offset = band(travel, r);
        onMove(offset);
    };

    const up = (e: PointerEvent) => {
        if (e.pointerId !== id) return;
        if (claimed) samples.push({ x: base + (dir * (e.clientX - x)) / zoom, t: e.timeStamp });
        finish(velocityOf(samples));
    };
    const cancel = (e: PointerEvent) => { if (e.pointerId === id) finish(null); };
    // Capture lost mid drag (the element left the page, the window took the pointer). A child's own capture
    // ends as the swipe takes over, and that event bubbles here too.
    const lost = (e: PointerEvent) => { if (e.target === el && e.pointerId === id && claimed) finish(null); };

    // The browser's own link or image drag would cancel the pointer.
    const dragstart = (e: DragEvent) => { if (grabControls && mouse && id !== null) e.preventDefault(); };

    const click = (e: MouseEvent) => {
        if (!swallow) return;
        e.preventDefault();
        e.stopPropagation();
        window.clearTimeout(swallow);
        swallow = 0;
    };

    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", cancel);
    el.addEventListener("lostpointercapture", lost);
    el.addEventListener("dragstart", dragstart);
    el.addEventListener("click", click, true);
    return () => {
        finish(null);
        window.clearTimeout(swallow);
        el.removeEventListener("pointerdown", down);
        el.removeEventListener("pointermove", move);
        el.removeEventListener("pointerup", up);
        el.removeEventListener("pointercancel", cancel);
        el.removeEventListener("lostpointercapture", lost);
        el.removeEventListener("dragstart", dragstart);
        el.removeEventListener("click", click, true);
    };
}
