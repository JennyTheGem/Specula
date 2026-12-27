"use client";

// reduce-motion: a frame here only waits for a layout, nothing moves by itself.

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";

import { ownerDocument, ownerWindow, scaleOf } from "../dom";
import { RowOffsets } from "./rowOffsets";
import { watchHold } from "./watchHold";
import type { EndStatus, RevealAlign } from "./useVirtualWindow";

type Key = string | number | bigint;

/** The space between rows: a step of the gap tokens, which follow density, or px. */
export type VirtualGap = number | "2xs" | "xs" | "sm" | "md" | "lg" | "xl" | "default";

// The tokens at normal density, until the real one is read.
const GAPS = { "2xs": 2, xs: 4, sm: 8, md: 12, lg: 16, xl: 24, default: 16 };

/** A gap as CSS. */
export const gapCss = (gap: VirtualGap) => (typeof gap === "number" ? `${gap}px` : `var(--gap-${gap})`);

// Before the box is measured, and on the server, the view is about one screen long.
const SCREEN = 800;
// Corrections in a row before the rest waits a frame. Each one measures new rows, so a few are normal.
const CHAIN = 20;
// A smooth reveal starts this many views away at most: the rows on its way are measured first, so it lands in one go.
const RUN_UP = 2;
// Sizes kept of items that went, since search results come and go.
const SPARE = 1000;

export type VirtualSizesOptions<T> = {
    on: boolean;
    items: readonly T[];
    itemKey: (item: T, index: number) => Key;
    /** Items per row. */
    per?: number;
    /** `per` is still a guess: no size is read and nothing held by it. */
    rough?: boolean;
    /** After a resize, before any size is read: draws the rows anew if another `per` fits now, and says so. */
    regroup?: () => boolean;
    /** One size for every row, or a row's own. With `measure` only the guess until a row is measured. */
    itemSize: number | ((row: number) => number);
    /** Reads each row's size from its content. */
    measure: boolean;
    gap?: VirtualGap;
    /** Px after a row besides the gap. Keep it stable: another function lays every row out anew. */
    after?: (row: number) => number;
    horizontal?: boolean;
    overscan: number;
    scrollRef: RefObject<HTMLElement | null>;
    /** The element holding the rows. Its CSS row-gap is the gap. */
    contentRef: RefObject<HTMLElement | null>;
    /** The scroller is not the list's own box: the rows start somewhere inside it. */
    outside: boolean;
    /** For a list that is in flow while it is short: at the very top, rows that come in above show, and one that goes virtual keeps its scroll position. */
    fromTop?: boolean;
    /** The user sorts the rows by hand: a new order leaves the scroll position alone. */
    sorts?: boolean;
    /** The mounted rows, each with its index. */
    rows: () => Iterable<readonly [row: number, el: HTMLElement]>;
    /** Runs whenever sizes are read, for what else the CSS decides. */
    onRead?: () => void;
    /** The active item's index, and how to change it: it follows its key when the items change. */
    active?: number;
    setActive?: (index: number) => void;
    onEnd?: () => void;
    endStatus?: EndStatus;
    endThreshold?: number;
};

type Model<T> = Pick<VirtualSizesOptions<T>, "on" | "items" | "itemKey" | "itemSize" | "measure" | "gap" | "after" | "fromTop" | "sorts"> & { per: number; rough: boolean; horizontal: boolean; offsets: RowOffsets };

type Goal = { item: number; key: Key; align: RevealAlign; /** Gliding there, or about to. */ smooth: boolean; ready: boolean; tries: number };

/** The rows among an element's children, by the attribute with their position, counted from 1. */
export const childRows = (content: Element | null, attribute: "aria-posinset" | "aria-rowindex") =>
    Array.from(content?.children ?? [], (el) => [Number(el.getAttribute(attribute)) - 1, el as HTMLElement] as const);

// Scrollers whose own scroll anchoring is off, for how many lists, and what their style said before.
const quieted = new WeakMap<HTMLElement, { lists: number; was: string }>();

const keyAt = <T>(m: Model<T>, index: number) => m.itemKey(m.items[index], index);

/** Where an item with this key is now, -1 for gone. `guess` is where it was. */
function find<T>(m: Model<T>, key: Key, guess: number) {
    if (guess < m.items.length && keyAt(m, guess) === key) return guess;
    return m.items.findIndex((item, i) => m.itemKey(item, i) === key);
}

/** The same items in another order. */
function reordered<T>(was: Model<T>, now: Model<T>) {
    if (was.items.length !== now.items.length) return false;
    const had = new Set(was.items.map((_, i) => keyAt(was, i)));
    return now.items.every((_, i) => had.has(keyAt(now, i)));
}

/** The row to hold still: the first that starts in view, else the one that fills it. */
function holdRow(o: RowOffsets, y: number, view: number) {
    const row = o.at(y);
    return o.start(row) < y && row + 1 < o.count && o.start(row + 1) < y + view ? row + 1 : row;
}

/**
 * The item to hold: `held` while it is in view, else one of the row to hold. The first when the items per row change to `per`,
 * the middle one when items come or go: they push some over into the next row, and it stays with most of its row.
 */
function leadOf<T>(m: Model<T>, y: number, view: number, held: Key | null, per: number) {
    const o = m.offsets;
    const first = holdRow(o, y, view);
    if (held !== null) {
        for (let row = first; row < o.count && o.start(row) < y + view; row++) {
            for (let i = row * m.per; i < Math.min(m.items.length, (row + 1) * m.per); i++) if (keyAt(m, i) === held) return i;
        }
    }
    return Math.min(first * m.per + (m.per === per ? (m.per - 1) >> 1 : 0), m.items.length - 1);
}

/** `y` after the items or the items per row changed, so the rows in view stay where they are. */
function carry<T>(was: Model<T>, now: Model<T>, y: number, view: number, outside: boolean, held: Key | null = null) {
    const o = was.offsets;
    // Above the rows the page is what the user looks at.
    if (!o.count || !now.offsets.count || (outside && y < 0) || (now.fromTop && y <= 0)) return y;
    const added = Math.max(0, now.items.length - was.items.length);
    const lead = leadOf(was, y, view, held, now.per);
    let from = -1;
    let to = -1;
    let old = -1;
    for (let row = Math.floor(lead / was.per); row < o.count && o.start(row) < y + view; row++) {
        const first = row * was.per;
        let i = Math.max(lead, first);
        let at = find(now, keyAt(was, i), i);
        if (at < 0 && i > first) at = find(now, keyAt(was, (i = first)), first);
        if (at < 0) continue;
        if (from < 0) [from, to, old] = [row, at, i];
        else {
            if (at <= to || at - to > i - old + added) return y;
            break;
        }
    }
    if (now.sorts && to !== old && reordered(was, now)) return y;
    return from < 0 ? y : now.offsets.start(Math.floor(to / now.per)) + y - o.start(from);
}

/**
 * The window of rows to mount when rows have sizes of their own, a gap, or run sideways. Sizes are kept by key.
 * What is in view stays where it is when a row outside it turns out taller, rows come or go, or everything wraps anew.
 * While the user scrolls, that correction moves the rows instead of the scroll position (`shift`), which a fling or
 * a held scrollbar would throw away. The scroll position takes it over once scrolling stops.
 */
export function useVirtualSizes<T>({
    on, items, itemKey, per = 1, rough = false, regroup, itemSize, measure, gap, after, horizontal = false, overscan, scrollRef, contentRef, outside, fromTop, sorts, rows: mounted, onRead, active = -1, setActive, onEnd,
    endStatus = "idle", endThreshold = 0,
}: VirtualSizesOptions<T>) {
    // Per direction: a row's height says nothing about its width.
    const [kept] = useState(() => [0, 1].map(() => ({ sizes: new Map<Key, number>(), read: new Map<"every" | "floor" | VirtualGap, number>() })));
    const { sizes, read } = kept[horizontal ? 1 : 0];

    const sizeOf = (): number | ((row: number) => number) => {
        if (measure) {
            return (row) => {
                let size = 0;
                for (let i = row * per; i < Math.min(items.length, (row + 1) * per); i++) size = Math.max(size, sizes.get(itemKey(items[i], i)) ?? 0);
                return (size || (typeof itemSize === "number" ? itemSize : itemSize(row))) + (after?.(row) ?? 0);
            };
        }
        const floor = read.get("floor") ?? 0;
        return typeof itemSize === "number" ? (read.get("every") ?? itemSize) : (row) => Math.max(floor, itemSize(row));
    };
    const make = (): Model<T> => ({
        on, items, itemKey, per, rough, itemSize, measure, gap, after, fromTop, sorts, horizontal,
        offsets: new RowOffsets(on ? Math.ceil(items.length / per) : 0, on ? sizeOf() : 0, gap === undefined ? 0 : (read.get(gap) ?? (typeof gap === "number" ? gap : GAPS[gap]))),
    });

    const [view, setView] = useState({ y: 0, height: 0, screen: SCREEN, shift: 0, frozen: 0, reach: null as number | null, turn: 0 });
    const [model, setModel] = useState(make);
    let now = model;
    if (model.on !== on || (on && (model.items !== items || model.per !== per || model.rough !== rough || model.itemSize !== itemSize || model.measure !== measure || model.gap !== gap || model.after !== after || model.horizontal !== horizontal))) {
        now = make();
        setModel(now);
        if (on && model.on) {
            // Keeps the rows in view mounted. The exact position follows once the commit is in.
            const y = model.rough ? view.y : carry(model, now, view.y, view.height || view.screen, outside);
            if (y !== view.y) setView({ ...view, y });
            const to = active >= 0 && active < model.items.length ? find(now, keyAt(model, active), active) : -1;
            if (to >= 0 && to !== active) setActive?.(to);
        }
    }
    const { offsets } = now;
    /** The rows for a view at `y`, and all the way to `reach`. */
    const windowOf = (y: number, length: number, reach: number | null): [number, number] => {
        const near = offsets.range(y, length, overscan);
        if (reach === null) return near;
        const far = offsets.range(reach, length, overscan);
        return [Math.min(near[0], far[0]), Math.max(near[1], far[1])];
    };
    const [start, end] = windowOf(view.y, view.height || view.screen, view.reach);
    const drawn = view.frozen || offsets.total - view.shift;

    const box = useRef({
        offset: 0, height: 0, screen: SCREEN, rtl: false,
        // The last known scroll position, the last one set here, and what was asked for: browsers round it to device pixels.
        seen: 0, got: NaN, want: 0,
        shift: 0,
        // Where the view goes once the sizes just read are drawn.
        owed: null as number | null,
        model: null as Model<T> | null,
        // Just switched on, maybe in the middle of a scroll: which rows are in view is known once they are measured.
        fresh: false,
        goal: null as Goal | null,
        // The item held while items come and go or the items per row change. Picked anew each time, the view would slip a little with every change.
        held: null as Key | null,
        moving: false, touching: false,
        // The user holds the scrollbar. Its grip slips when the length changes, so that waits too.
        bar: false,
        // A scroll reached the very end, and the rows there are not all measured yet.
        end: false,
        frame: 0, later: 0, chain: 0, asked: -1,
        quiet: null as HTMLElement | null,
        // The scroller listened to, undefined for none yet.
        heard: undefined as HTMLElement | null | undefined,
        observer: null as ResizeObserver | null, watched: new Set<Element>(),
    });

    const raw = (s: HTMLElement) => (horizontal ? (box.current.rtl ? -s.scrollLeft : s.scrollLeft) : s.scrollTop);
    const scrolled = (s: HTMLElement) => {
        const at = raw(s);
        return at === box.current.got ? box.current.want : at;
    };
    const put = (s: HTMLElement, to: number) => {
        const b = box.current;
        if (Math.abs(to - scrolled(s)) < 0.01) return;
        const at = horizontal && b.rtl ? -to : to;
        // A page with CSS smooth scrolling would glide through every correction.
        if ("scrollTo" in s) s.scrollTo({ [horizontal ? "left" : "top"]: at, behavior: "instant" });
        else (s as HTMLElement)[horizontal ? "scrollLeft" : "scrollTop"] = at;
        b.got = raw(s);
        b.want = Math.abs(to - b.got) < 1 ? to : b.got;
        b.seen = b.want;
    };
    /** Taken off the page, by a closed tab for one: it reads as empty and at the top, until it is back. */
    const gone = (s: HTMLElement) => (box.current.height > 0 && !(horizontal ? s.clientWidth : s.clientHeight))
        // An outside scroller stays: only the list in it is hidden. Older browsers cannot tell.
        || (outside && (contentRef.current as { checkVisibility?: () => boolean } | null)?.checkVisibility?.() === false);

    const place = (s: HTMLElement) => {
        const b = box.current;
        const css = getComputedStyle(s);
        const px = (v: string) => parseFloat(v) || 0;
        const win = ownerWindow(s);
        b.rtl = horizontal && css.direction === "rtl";
        b.height = horizontal ? s.clientWidth : s.clientHeight;
        b.screen = horizontal ? win.innerWidth : win.innerHeight;
        const content = contentRef.current;
        if (!outside || !content) {
            b.offset = px(horizontal ? (b.rtl ? css.paddingRight : css.paddingLeft) : css.paddingTop);
            return;
        }
        const page = s === ownerDocument(s).scrollingElement;
        const at = content.getBoundingClientRect();
        const outer = s.getBoundingClientRect();
        const zoom = scaleOf(s);
        const left = page ? 0 : outer.left + s.clientLeft * zoom;
        b.offset = raw(s) + (horizontal ? (b.rtl ? left + s.clientWidth * zoom - at.right : at.left - left) / zoom : (at.top - (page ? 0 : outer.top + s.clientTop * zoom)) / zoom + content.clientTop + px(getComputedStyle(content).paddingTop));
    };

    /** Reads what the mounted rows really take. True when anything changed. */
    const readSizes = () => {
        const content = contentRef.current;
        if (!content) return false;
        let changed = false;
        const space = gap === undefined ? NaN : parseFloat(getComputedStyle(content).rowGap);
        if (gap !== undefined && !Number.isNaN(space) && space !== offsets.gap) {
            read.set(gap, space);
            offsets.spread(space);
            changed = true;
        }
        const rows = Array.from(mounted()).filter(([row]) => row < offsets.count);
        if (measure) {
            for (const [row, el] of rows) {
                const size = horizontal ? el.offsetWidth : el.offsetHeight;
                if (!size) continue;
                for (let i = row * per; i < Math.min(items.length, (row + 1) * per); i++) sizes.set(itemKey(items[i], i), size);
                const all = size + (after?.(row) ?? 0);
                if (all === offsets.size(row)) continue;
                offsets.set(row, all);
                changed = true;
            }
        } else if (rows.length) {
            const el = rows[0][1];
            const own = typeof itemSize === "number";
            // A row with a size of its own still keeps the smallest its CSS allows, such as a touch target.
            const size = own ? (horizontal ? el.offsetWidth : el.offsetHeight) : parseFloat(horizontal ? getComputedStyle(el).minWidth : getComputedStyle(el).minHeight) || 0;
            if (own ? size && size !== offsets.size(0) : size !== (read.get("floor") ?? 0)) {
                read.set(own ? "every" : "floor", size);
                offsets.fill(sizeOf());
                changed = true;
            }
        }
        onRead?.();
        return changed;
    };

    /** Drops the sizes of items long gone. */
    const prune = () => {
        if (sizes.size <= items.length + SPARE) return;
        const live = new Set(items.map(itemKey));
        for (const key of sizes.keys()) if (!live.has(key)) sizes.delete(key);
    };

    /** The `y` that shows the goal. A row longer than the view shows its start. */
    const aim = (s: HTMLElement, { item, align }: Goal, y: number) => {
        const { rtl, height } = box.current;
        const css = getComputedStyle(s);
        const px = (v: string) => parseFloat(v) || 0;
        const row = Math.floor(item / per);
        const from = offsets.start(row) - px(horizontal ? (rtl ? css.scrollPaddingRight : css.scrollPaddingLeft) : css.scrollPaddingTop);
        const to = Math.min(from, offsets.start(row) + offsets.size(row) + px(horizontal ? (rtl ? css.scrollPaddingLeft : css.scrollPaddingRight) : css.scrollPaddingBottom) - height);
        if (align === "nearest") return y > from ? from : y < to ? to : y;
        return align === "start" ? from : align === "end" ? to : Math.round((from + to) / 2);
    };

    /**
     * Brings what is drawn and the scroll position together. Runs after every commit and resize, and with `full` off on a scroll.
     * True when it asked for another render, which must be in before the browser paints.
     */
    const pass = (full = true): boolean => {
        const b = box.current;
        const s = scrollRef.current;
        if (!on || !s || gone(s)) return false;
        const live = scrolled(s);
        // Fewer rows can pull the end up past the view: the browser moved it, not the user.
        const atEnd = raw(s) + (horizontal ? s.clientWidth : s.clientHeight) >= (horizontal ? s.scrollWidth : s.scrollHeight) - 1;
        // In the middle of a scroll that only counts when the rows changed.
        const cut = live < b.seen && atEnd && !(b.moving && b.model === now);
        const moved = live !== b.seen && !cut;
        if (full) place(s);
        const length = b.height || b.screen;
        if (moved && b.goal && !b.goal.smooth) b.goal = null;
        // The app scrolled before a jump was drawn: that wins too.
        const over = b.owed !== null && moved && !b.moving;
        let y = over ? live - b.offset + view.shift : b.owed ?? (cut ? b.seen : live) - b.offset + b.shift;
        b.owed = null;
        b.shift = view.shift;
        b.seen = live;
        if (moved) b.held = null;
        if (!b.model) b.fresh = !!fromTop;
        if (b.model !== now) {
            // Scrolled by the app in the same go: that wins.
            if (b.model?.on && !b.model.rough && !moved && !b.fresh) {
                if ((per > 1 || b.model.per !== per) && b.model.offsets.count) b.held = keyAt(b.model, leadOf(b.model, y, length, b.held, per));
                y = carry(b.model, now, y, length, outside, b.held);
            }
            if (b.goal) b.goal.item = find(now, b.goal.key, b.goal.item);
            if (b.goal && b.goal.item < 0) b.goal = null;
            b.model = now;
            prune();
            // Past the last row the length would shrink with every correction.
            const most = Math.max(0, offsets.total - length);
            if (cut && b.moving && !outside && y > most) {
                y = most;
                b.end = true;
            }
        }
        const row = holdRow(offsets, y, length);
        let into = y - offsets.start(row);
        const total = offsets.total;
        const size = offsets.size(row);
        const changed = full && !rough && readSizes();
        // A row that filled the view got shorter: it stays in view.
        if (into > 0 && offsets.size(row) < size) into = Math.min(into, Math.max(0, offsets.size(row) - length));
        if (!full) b.end = b.moving && atEnd;
        if (changed && !b.fresh) y = b.end ? y + offsets.total - total : offsets.start(row) + into;
        const frozen = b.moving && b.bar ? drawn : 0;
        if (frozen) {
            // The ends of the bar are the ends of the rows, whatever was measured on the way.
            const last = offsets.total + (horizontal ? s.scrollWidth : s.scrollHeight) - b.offset - drawn - length;
            if (live <= 0) y = live - b.offset;
            else if (atEnd || y > last) y = last;
            else if (y < -b.offset) y = -b.offset;
        }
        if (b.goal && !b.goal.smooth) y = aim(s, b.goal, y);

        const reach = b.goal?.smooth ? aim(s, b.goal, y) : null;
        const shift = b.moving ? y + b.offset - live : 0;
        if (changed || Math.abs(shift - view.shift) > 0.01 || frozen !== view.frozen) {
            const draw = () => setView({ y, height: b.height, screen: b.screen, shift, frozen, reach, turn: view.turn + 1 });
            b.owed = y;
            if (++b.chain <= CHAIN) draw();
            else {
                b.chain = 0;
                b.goal = null;
                b.later = ownerWindow(s).requestAnimationFrame(draw);
            }
            return true;
        }
        b.chain = 0;
        if (!b.moving) {
            put(s, y + b.offset);
            y = scrolled(s) - b.offset;
        }
        // Content after the rows moves with them, so the browser would hold on to it and correct a second time.
        if (outside) holdNative(s, y >= 0 && y + length > offsets.total);
        const seen = offsets.before(y + length);
        if (!onEnd || !offsets.count || seen < offsets.count - endThreshold) b.asked = -1;
        else if (b.asked !== items.length && endStatus === "idle") {
            b.asked = items.length;
            onEnd();
        }
        const [a, z] = windowOf(y, length, reach);
        if (a === start && z === end && b.height === view.height) {
            if (full) b.end = false;
            if (full && !rough) b.fresh = false;
            if (b.goal?.smooth && !b.goal.ready) glide(s, b.goal);
            return false;
        }
        setView({ ...view, y, height: b.height, screen: b.screen, reach });
        return true;
    };

    const holdNative = (s: HTMLElement, still: boolean) => {
        const b = box.current;
        if (still === (b.quiet !== null)) return;
        b.quiet = still ? s : null;
        const held = quieted.get(s);
        const lists = (held?.lists ?? 0) + (still ? 1 : -1);
        const was = held?.was ?? s.style.getPropertyValue("overflow-anchor");
        if (lists) quieted.set(s, { lists, was });
        else quieted.delete(s);
        s.style.setProperty("overflow-anchor", lists ? "none" : was);
    };

    const glide = (s: HTMLElement, goal: Goal) => {
        const b = box.current;
        const max = (horizontal ? s.scrollWidth - s.clientWidth : s.scrollHeight - s.clientHeight);
        const live = scrolled(s);
        const to = Math.max(0, Math.min(max, aim(s, goal, live - b.offset + b.shift) - b.shift + b.offset));
        goal.ready = true;
        goal.smooth = Math.abs(to - live) > 1;
        if (goal.smooth) s.scrollTo(horizontal ? { left: b.rtl ? -to : to, behavior: "smooth" } : { top: to, behavior: "smooth" });
    };

    /** Goes to where a glide to the goal starts. */
    const near = (s: HTMLElement, goal: Goal) => {
        const b = box.current;
        const y = scrolled(s) - b.offset + b.shift;
        const by = aim(s, goal, y) - y;
        const most = RUN_UP * (b.height || b.screen);
        if (Math.abs(by) > most) b.owed = y + by - Math.sign(by) * most;
    };

    /** Scrolling stopped: the scroll position takes over the shift, and a smooth reveal that missed goes on. */
    const rest = () => {
        const b = box.current;
        const s = scrollRef.current;
        if (!s || !b.moving || b.touching) return;
        b.moving = b.bar = false;
        flushSync(() => void pass());
        const { goal } = b;
        if (!goal?.smooth) return;
        // Something on the way changed after all: once more, then a jump.
        if (!goal.tries++) latest.current.glide(s, goal);
        else {
            goal.smooth = false;
            flushSync(() => void latest.current.pass());
        }
    };

    const watch = () => {
        const { observer, watched } = box.current;
        const s = scrollRef.current;
        if (!observer || !s) return;
        const next = new Set<Element>([s, ...Array.from(mounted(), ([, el]) => el)]);
        for (const el of watched) {
            if (next.has(el)) continue;
            observer.unobserve(el);
            watched.delete(el);
        }
        for (const el of next) {
            if (watched.has(el)) continue;
            observer.observe(el);
            watched.add(el);
        }
    };

    // Read through a ref, so a render never re-subscribes the scroll.
    const latest = useRef({ pass, rest, watch, glide, near, scrolled, gone, holdNative, regroup, active, now });
    const [again, setAgain] = useState(0);
    // Every render: rows mount and change, and what they turn out to be moves the ones after them.
    useLayoutEffect(() => {
        latest.current = { pass, rest, watch, glide, near, scrolled, gone, holdNative, regroup, active, now };
        if (!on) return;
        pass();
        watch();
    });

    // The scroller came or was swapped after all.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    useEffect(() => {
        if (box.current.heard !== undefined && box.current.heard !== scrollRef.current) setAgain((n) => n + 1);
    });

    useEffect(() => {
        const s = scrollRef.current;
        const b = box.current;
        b.heard = on ? s : undefined;
        if (!on || !s) return;
        const win = ownerWindow(s);
        const page = s === ownerDocument(s).scrollingElement;
        const target: HTMLElement | Window = page ? win : s;
        // The user takes over: no reveal goes on, and a row it showed is no longer held.
        const hold = watchHold(s, target, b, { horizontal, onInput: () => void (b.goal = null), onRest: () => latest.current.rest() });
        const onScroll = () => {
            if (latest.current.gone(s)) return;
            const at = horizontal ? (b.rtl ? -s.scrollLeft : s.scrollLeft) : s.scrollTop;
            if (b.moving || at !== b.got) {
                b.moving = true;
                b.got = NaN;
                b.owed = null;
                if (!b.goal?.smooth) b.goal = null;
                hold.wait();
            }
            // At the very top nothing above could be reached any more, and above the first row there is nothing.
            if ((at <= 0 || at - b.offset + b.shift < 0) && b.shift && !b.goal && !b.bar) {
                b.moving = false;
                flushSync(() => void latest.current.pass());
            } else if (b.bar) flushSync(() => void latest.current.pass(false)); // A held scrollbar jumps far, a frame later would show a hole.
            else latest.current.pass(false);
        };
        const onResize = () => {
            let changed = latest.current.regroup?.() ?? false;
            flushSync(() => {
                changed = latest.current.pass() || changed;
            });
            if (!changed || !b.observer) return;
            // Rows mounted or moved in here would count as a resize loop. Look again next frame.
            b.observer.disconnect();
            b.watched.clear();
            win.cancelAnimationFrame(b.frame);
            b.frame = win.requestAnimationFrame(() => latest.current.watch());
        };
        target.addEventListener("scroll", onScroll, { passive: true });
        if (page) win.addEventListener("resize", onResize);
        if (win.ResizeObserver) b.observer = new win.ResizeObserver(onResize);
        latest.current.pass();
        latest.current.watch();
        return () => {
            target.removeEventListener("scroll", onScroll);
            hold.stop();
            if (page) win.removeEventListener("resize", onResize);
            b.observer?.disconnect();
            b.observer = null;
            b.watched.clear();
            win.cancelAnimationFrame(b.frame);
            win.cancelAnimationFrame(b.later);
            b.end = false;
            b.model = b.goal = b.owed = null;
            b.height = 0;
            if (b.quiet) latest.current.holdNative(b.quiet, false);
        };
    }, [on, scrollRef, horizontal, again]);

    /** Scrolls a row into view, and keeps it there while rows around it are measured, until the user scrolls. */
    const reveal = useCallback((row: number, behavior?: ScrollBehavior, align: RevealAlign = "nearest") => {
        const b = box.current;
        const s = scrollRef.current;
        // Asked for before the first pass found its scroller: from a layout effect of a component around it.
        if (s && !b.model) latest.current.pass();
        const { now: m, gone } = latest.current;
        b.goal = null;
        if (!s || !b.model || !(row >= 0 && row < m.offsets.count)) return;
        // The active item where it is in that row: with fewer items per row the first one may end up far from it.
        const { active } = latest.current;
        const item = active < m.items.length && Math.floor(active / m.per) === row ? active : row * m.per;
        const goal: Goal = { item, key: keyAt(m, item), align, smooth: !!behavior && "scrollTo" in s, ready: false, tries: 0 };
        b.goal = goal;
        if (!gone(s)) b.seen = latest.current.scrolled(s);
        b.moving = false;
        if (goal.smooth) latest.current.near(s, goal);
        latest.current.pass(false);
    }, [scrollRef]);

    return { start, end, offsets, shift: view.shift, total: drawn, height: view.height, reveal };
}
