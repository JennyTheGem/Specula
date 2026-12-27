"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

import { hasDocument, ownerDocument, ownerWindow, parentOf, scaleOf } from "../dom";
import { announce } from "../state/announce";
import { isPromise } from "../state/status";
import { isDev } from "../utils";

/** Rows `[start, end)` that cover the viewport plus `overscan` rows past each edge. `top` is the scroll offset into the rows. */
export function windowRange(count: number, size: number, top: number, viewport: number, overscan: number): [number, number] {
    if (count <= 0 || size <= 0) return [0, 0];
    const start = Math.min(count, Math.max(0, Math.floor(top / size) - overscan));
    const end = Math.min(count, Math.max(start, Math.ceil((top + viewport) / size) + overscan));
    return [start, end];
}

/** Where each row starts, from the rows' sizes: one entry per row plus the total at the end. */
export function prefixOffsets(sizes: readonly number[]): number[] {
    const out = new Array<number>(sizes.length + 1);
    out[0] = 0;
    for (let i = 0; i < sizes.length; i++) out[i + 1] = out[i] + sizes[i];
    return out;
}

/** The row at `y` in rows laid out by `offsets` from prefixOffsets, clamped to the rows. */
export function rowAt(offsets: readonly number[], y: number): number {
    let lo = 0;
    let hi = Math.max(0, offsets.length - 2);
    while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (offsets[mid] <= y) lo = mid;
        else hi = mid - 1;
    }
    return lo;
}

/** windowRange for rows of their own sizes, laid out by `offsets` from prefixOffsets. */
export function measuredRange(offsets: readonly number[], top: number, viewport: number, overscan: number): [number, number] {
    const count = offsets.length - 1;
    if (count <= 0) return [0, 0];
    const bottom = top + viewport;
    const start = Math.max(0, rowAt(offsets, top) - overscan);
    if (bottom <= 0) return [start, start];
    // A row that starts right at the bottom edge is not in view.
    const last = rowAt(offsets, bottom);
    return [start, Math.max(start, Math.min(count, (offsets[last] < bottom ? last + 1 : last) + overscan))];
}

/** The nearest ancestor that scrolls on the y axis, else the page's scrolling element. */
export function scrollParent(el: Element | null): HTMLElement | null {
    if (!hasDocument()) return null;
    const doc = ownerDocument(el);
    const root = doc.documentElement;
    for (let n = el && parentOf(el); n && n !== root; n = parentOf(n)) {
        // The body's overflow goes to the viewport unless the root clips: then the page scrolls.
        if (n === doc.body && getComputedStyle(root).overflowY === "visible") break;
        if (/auto|scroll|overlay/.test(getComputedStyle(n).overflowY)) return n as HTMLElement;
    }
    return doc.scrollingElement as HTMLElement | null;
}

/**
 * The item a navigation key moves to in `count` items laid out `columns` per row, or null when it
 * does not move. `page` is the rows one PageUp or PageDown jumps. With one column it is a list.
 * Right to left swaps Left and Right.
 */
export function nextIndex(key: string, at: number, count: number, columns = 1, page = 1, ctrl = false, rtl = false): number | null {
    if (count <= 0) return null;
    if (rtl && (key === "ArrowLeft" || key === "ArrowRight")) key = key === "ArrowLeft" ? "ArrowRight" : "ArrowLeft";
    const col = at % columns;
    const rowStart = at - col;
    const lastRowStart = Math.floor((count - 1) / columns) * columns;
    const list = columns === 1;
    let to: number;
    switch (key) {
        case "ArrowDown":
            // A short last row: down lands on its last item instead of nowhere.
            to = at + columns < count ? at + columns : rowStart < lastRowStart ? count - 1 : at;
            break;
        case "ArrowUp": to = at - columns >= 0 ? at - columns : at; break;
        case "ArrowRight": to = !list && col < columns - 1 && at + 1 < count ? at + 1 : at; break;
        case "ArrowLeft": to = !list && col > 0 ? at - 1 : at; break;
        case "Home": to = ctrl || list ? 0 : rowStart; break;
        case "End": to = ctrl || list ? count - 1 : Math.min(count - 1, rowStart + columns - 1); break;
        case "PageDown": {
            const down = at + Math.max(1, page) * columns;
            to = down < count ? down : Math.min(count - 1, lastRowStart + col);
            break;
        }
        case "PageUp": {
            const up = at - Math.max(1, page) * columns;
            to = up >= 0 ? up : col;
            break;
        }
        default: return null;
    }
    return to === at ? null : to;
}

export type RowSizeOptions = {
    on?: boolean;
    /** The mounted rows. */
    rows: () => Iterable<HTMLElement>;
    /** Reads one row. Default: `offsetHeight`, which a scaled parent does not change. */
    height?: (row: HTMLElement) => number;
    /** Until a row is measured. */
    estimate: number;
    /** Starts the warning in dev when the rows differ, such as the component's name. */
    name: string;
    /** Ends that warning: what the app can do about it. */
    hint: string;
};

// Changes in a row, without a frame in between, after which the size settles.
const TRIES = 10;

/**
 * The one height of rows that all share it, read again after every render: text size and density change it without resizing the box.
 * It stays while rows it knows keep theirs. Read from whichever row is first, rows that differ would move the window back and forth forever.
 */
export function useRowSize({ on = true, rows, height: read = (row) => row.offsetHeight, estimate, name, hint }: RowSizeOptions): number {
    const [measured, setMeasured] = useState(0);
    const [box] = useState(() => ({ read: new WeakMap<HTMLElement, number>(), tries: 0, said: false }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useLayoutEffect(() => {
        if (!on) return;
        let first = 0;
        let most = 0;
        let least = Infinity;
        let known = false;
        let view: Window | null = null;
        for (const row of rows()) {
            const height = read(row);
            if (!height) continue;
            const was = box.read.get(row);
            if (was !== undefined && Math.abs(was - height) < 0.5) known = true;
            box.read.set(row, height);
            first ||= height;
            most = Math.max(most, height);
            least = Math.min(least, height);
            view ??= ownerWindow(row);
        }
        if (!view) return;
        if (isDev && !box.said && most - least > 1) {
            box.said = true;
            console.warn(`[${name}] rows differ in height (${Math.round(least)}px and ${Math.round(most)}px), but all get the same room. ${hint}`);
        }
        if ((known && measured) || Math.abs(first - measured) < 0.5) {
            box.tries = 0;
            return;
        }
        // Rows that grow with their width can bring the scrollbar and lose it again: the larger size stays.
        box.tries++;
        if (box.tries > (first < measured ? TRIES : 2 * TRIES)) return;
        // reduce-motion: the frame only ends the count.
        if (box.tries === 1) view.requestAnimationFrame(() => (box.tries = 0));
        setMeasured(first);
    });
    return measured || estimate;
}

export type VirtualWindowOptions = {
    /** How many rows there are. */
    count: number;
    /** Height of one row in px, including any gap after it. */
    size: number;
    /** Each row's own height in px, including any gap after it, for rows that differ. Overrides `size`. */
    sizes?: readonly number[];
    /** Rows kept mounted past each edge of the viewport, so a fast scroll shows no blank. */
    overscan?: number;
    /** The element that scrolls. The page's scrolling element (`document.scrollingElement`) scrolls the window. */
    scrollRef: RefObject<HTMLElement | null>;
    /** The element holding the rows, when the scroll container scrolls other content above it. Leave out when the rows are its first child. */
    contentRef?: RefObject<HTMLElement | null>;
    /** Px from the top of `contentRef` to its first row, such as its top border and padding. */
    inset?: number;
    /** One stable key per row, so a revealed row stays held in view when rows are added, removed or reordered. */
    keys?: readonly unknown[];
    /** Called once when the view comes within `endThreshold` rows of the end, and again once more rows arrive. A returned promise drives `endStatus`. */
    onEndReached?: () => void | Promise<unknown>;
    /** Rows from the end at which `onEndReached` fires. */
    endThreshold?: number;
    /** Drives `endStatus` from outside instead of the promise. */
    endStatus?: EndStatus;
    /** Announced when `endStatus` turns to error. */
    endErrorLabel?: string;
    /** Items behind the rows when a row holds several, so an item that starts no row still counts as new. Defaults to count. */
    total?: number;
};

/** Loading more rows at the end: idle, loading, or failed and waiting for a retry. */
export type EndStatus = "idle" | "loading" | "error";

/** Where `reveal` puts a row: just into view, or at the top, middle or bottom of it. */
export type RevealAlign = "nearest" | "start" | "center" | "end";

const rangeOf = (offsets: readonly number[] | null, count: number, size: number, top: number, viewport: number, overscan: number) =>
    offsets ? measuredRange(offsets, top, viewport, overscan) : windowRange(count, size, top, viewport, overscan);

// Before the box is measured, and on the server, the window is about one screen tall.
const SCREEN = 800;

type View = { top: number; height: number; width: number; offset: number; screen: number };

/**
 * The window of rows to mount for a scroll container. Re-renders only when the window or the
 * container's size changes, not on every scroll event. `reveal(row, behavior?, align?)` scrolls just far enough to show a row (or to `align`),
 * clear of the scroll padding. `loadMore()` asks for more rows at once, as a Retry does.
 */
export function useVirtualWindow({
    count, size, sizes, overscan = 3, scrollRef, contentRef, inset = 0, keys, onEndReached, endThreshold = 3, endStatus: controlled, endErrorLabel, total,
}: VirtualWindowOptions) {
    const [view, setView] = useState<View>({ top: 0, height: 0, width: 0, offset: 0, screen: SCREEN });
    const [own, setOwn] = useState<EndStatus>("idle");
    const endStatus = controlled ?? own;
    const items = total ?? count;

    const geometry = useRef({ height: 0, width: 0, offset: 0, screen: SCREEN });
    // Read through a ref, so new sizes never re-subscribe the scroll.
    const offsets = sizes ? prefixOffsets(sizes) : null;
    const layout = useRef(offsets);
    const rowKeys = useRef(keys);
    useLayoutEffect(() => {
        layout.current = offsets;
        rowKeys.current = keys;
    });

    // Read by the scroll handler, so a new callback or status never re-subscribes it.
    const latest = useRef({ onEndReached, endStatus, items });
    useLayoutEffect(() => {
        latest.current = { onEndReached, endStatus, items };
    });
    const live = useRef(true);
    const runs = useRef(0);
    // The item count it last asked at: once per reach, again when items arrive or after the view leaves the end.
    const fired = useRef(-1);
    useEffect(() => {
        live.current = true;
        return () => {
            live.current = false;
        };
    }, []);

    /** Asks for more rows. Auto loads skip a failed end, which waits for a retry. False when it did not ask. */
    const load = useCallback((auto = false) => {
        const { onEndReached: ask, endStatus: now, items: had } = latest.current;
        if (!ask || now === "loading" || (auto && now === "error")) return false;
        fired.current = had;
        const run = ask();
        if (!isPromise(run)) return true;
        latest.current.endStatus = "loading";
        setOwn("loading");
        // Only the newest load may settle.
        const id = ++runs.current;
        const done = (next: EndStatus) => live.current && id === runs.current && setOwn(next);
        run.then(() => done("idle"), () => done("error"));
        return true;
    }, []);
    const loadMore = useCallback(() => void load(), [load]);

    // A scroll only reads scrollTop. Size and offset are read again on mount and resize.
    const sync = useCallback((full = true) => {
        const scroller = scrollRef.current;
        if (!scroller) return;
        if (full) {
            const content = contentRef?.current;
            // The page's box is the viewport, its top at 0.
            const boxTop = scroller === ownerDocument(scroller).scrollingElement ? 0 : scroller.getBoundingClientRect().top;
            geometry.current = {
                height: scroller.clientHeight,
                width: scroller.clientWidth,
                screen: ownerWindow(scroller).innerHeight,
                // Scroll invariant. Without contentRef the rows start right inside the padding.
                offset: content ? (content.getBoundingClientRect().top - boxTop) / scaleOf(scroller) + scroller.scrollTop + inset : parseFloat(getComputedStyle(scroller).paddingTop) || 0,
            };
        }
        const next: View = { top: scroller.scrollTop, ...geometry.current };
        const laid = layout.current;
        const range = (v: View) => rangeOf(laid, count, size, v.top - v.offset, v.height || v.screen, overscan);
        const bottom = next.top - next.offset + (next.height || next.screen);
        const at = laid ? rowAt(laid, bottom) : 0;
        const seen = laid ? (bottom <= 0 ? 0 : laid[at] < bottom ? at + 1 : at) : Math.ceil(bottom / size);
        if (count <= 0 || seen < count - endThreshold) fired.current = -1;
        else if (fired.current !== items) load(true);
        setView((v) => {
            const sized = v.height === next.height && v.width === next.width && v.offset === next.offset;
            const [a, b] = range(v), [c, d] = range(next);
            return sized && a === c && b === d ? v : next;
        });
    }, [scrollRef, contentRef, inset, count, size, overscan, endThreshold, items, load]);

    // Before paint for an own scroll box. A parent's ref attaches after a child's layout
    // effects, so an outside container is picked up by the effect below.
    useLayoutEffect(() => sync(), [sync]);
    useEffect(() => {
        const scroller = scrollRef.current;
        if (!scroller) return;
        sync();
        const scrolled = () => sync(false);
        const resized = () => sync();
        // The page scrolls and resizes through the window.
        const page = scroller === ownerDocument(scroller).scrollingElement;
        const win = ownerWindow(scroller);
        const target: HTMLElement | Window = page ? win : scroller;
        target.addEventListener("scroll", scrolled, { passive: true });
        if (page) win.addEventListener("resize", resized);
        const observer = win.ResizeObserver ? new win.ResizeObserver(resized) : null;
        observer?.observe(scroller);
        return () => {
            target.removeEventListener("scroll", scrolled);
            if (page) win.removeEventListener("resize", resized);
            observer?.disconnect();
        };
    }, [scrollRef, sync]);

    // A settled load checks the end again: the rows may have come in while it was still loading.
    useEffect(() => {
        if (endStatus === "idle") sync(false);
    }, [endStatus, sync]);

    const said = useRef(endStatus);
    useEffect(() => {
        if (endStatus === "error" && said.current !== "error" && endErrorLabel) announce(endErrorLabel, "polite", contentRef?.current ?? scrollRef.current);
        said.current = endStatus;
    }, [endStatus, endErrorLabel, scrollRef, contentRef]);

    const [start, end] = rangeOf(offsets, count, size, view.top - view.offset, view.height || view.screen, overscan);

    // The row the last instant reveal showed, held in view while rows above it change height,
    // until anything else scrolls, or it goes: by key with `keys`, else on any change in the row count.
    const held = useRef<{ row: number; key: unknown; top: number; count: number } | null>(null);

    // Scroll padding keeps a revealed row clear of a sticky header or footer. A row taller than the view shows its top.
    // `nearest` scrolls just far enough, the others put the row at that edge or the middle.
    const reveal = useCallback((row: number, behavior?: ScrollBehavior, align: RevealAlign = "nearest") => {
        held.current = null;
        const scroller = scrollRef.current;
        if (!scroller || !(row >= 0 && row < count)) return;
        const css = getComputedStyle(scroller);
        const padTop = parseFloat(css.scrollPaddingTop) || 0;
        const padBottom = parseFloat(css.scrollPaddingBottom) || 0;
        const laid = layout.current;
        const offset = geometry.current.offset;
        const top = offset + (laid ? laid[row] : row * size);
        const bottom = offset + (laid ? laid[row + 1] : (row + 1) * size);
        const atStart = Math.max(0, top - padTop);
        const atEnd = Math.max(0, Math.min(top - padTop, bottom + padBottom - scroller.clientHeight));
        const to = align === "start" ? atStart : align === "end" ? atEnd : align === "center" ? Math.round((atStart + atEnd) / 2)
            : top - padTop < scroller.scrollTop ? atStart
            : bottom + padBottom > scroller.scrollTop + scroller.clientHeight ? atEnd
            : null;
        if (behavior && scroller.scrollTo) {
            if (to !== null) scroller.scrollTo({ top: to, behavior });
            return;
        }
        if (to !== null && to !== scroller.scrollTop) {
            scroller.scrollTop = to;
            // Mount the new window now, not a frame later on the scroll event.
            sync(false);
        }
        held.current = { row, key: rowKeys.current?.[row], top: scroller.scrollTop, count };
    }, [scrollRef, size, count, sync]);

    // Rows that mount near a revealed row measure, and move it: keep it in view.
    useLayoutEffect(() => {
        const h = held.current;
        if (!h) return;
        const now = rowKeys.current;
        const row = now && h.key !== undefined ? now.indexOf(h.key) : h.count === count ? h.row : -1;
        const s = scrollRef.current;
        // Rows that shrink pull the end up past it: the browser clamps scrollTop, nothing scrolled.
        const clamped = s && s.scrollHeight > 0 && s.scrollTop < h.top && s.scrollTop + s.clientHeight >= s.scrollHeight - 1;
        if (row < 0 || !s || (s.scrollTop !== h.top && !clamped)) held.current = null;
        else reveal(row);
    });

    return { start, end, offsets, height: view.height, width: view.width, reveal, endStatus, loadMore };
}
