"use client";

import { useEffect, useLayoutEffect, useReducer, useRef, useState, type ComponentProps, type KeyboardEvent, type PointerEvent, type Ref, type RefObject } from "react";

import { animate, motionValue } from "../../animate/motion";
import { heading, rubberband, velocityOf, type Sample } from "../../animate/release";
import { useSprings } from "../../animate/springs";
import { ownerDocument } from "../../dom";
import { useDisabled, useStopWhenOff } from "../../state/disabled";
import { useHydrated } from "../../state/useHydrated";
import { usePersistentState } from "../../state/usePersistentState";
import { cx, useMergedRef } from "../../utils";
import "./resizeHandle.css";

export type ResizeHandleProps = {
    /** Controlled: the pane's committed size, in unit. Refuse a change by not updating it, and the edge glides back. */
    value: number;
    /** Called once per change: on release, on a key, on a reset. Never during a drag. */
    onChange: (value: number) => void;
    /** Called live while a drag moves the size, with what a release there would commit. Escape reports the size it went back to. */
    onDrag?: (value: number) => void;
    /** Smallest size. A drag past it resists, then settles back on it. */
    min: number;
    /** Largest size. A drag past it resists, then settles back on it. */
    max: number;
    /** Where Enter and a double click go. Leave out for no reset. */
    resetValue?: number;
    /** A size below `min` the pane can fold to: a drag past the halfway point, a release heading there, or a key at `min`. */
    collapsedValue?: number;
    /** A % is measured against the target's content box. */
    unit?: "px" | "%";
    /** The arrow key step. Defaults to 2% or 16px. */
    step?: number;
    /** The Shift + arrow step. Defaults to five steps. */
    bigStep?: number;
    /** "vertical" sits between columns and resizes a width, "horizontal" between rows and resizes a height. */
    orientation?: "vertical" | "horizontal";
    /** The pane sits after the handle (right or below), so moving the handle toward it shrinks it. */
    reverse?: boolean;
    /** The custom property the live size is written to, on `target`. */
    cssVar?: string;
    /** The element that carries `cssVar`, and the box a % is measured against. Defaults to the parent. */
    target?: RefObject<HTMLElement | null>;
    /** The id of the pane it resizes, for aria-controls. */
    controls?: string;
    /** Names the separator for screen readers. */
    label?: string;
    /** What a screen reader hears for a size. Defaults to "40%", "280 pixels", or "Collapsed". */
    valueText?: (value: number) => string;
    /** Remembers the size in localStorage under this key: a valid stored size is sent through onChange on mount, and every change made with the handle is stored. */
    storageKey?: string;
    /** Locks the size and leaves the tab order. */
    disabled?: boolean;
    /** Draws nothing: no line, no grip and no room taken, only the hit area over the panes' edges. Focus still draws a ring. */
    bare?: boolean;
    className?: string;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "children" | "ref" | "role" | "onChange" | "onDrag" | "defaultValue">;

// Past this many px a press is a drag, so a click or a double click never nudges the size.
const SLOP = 3;

/** The size kept under `key` (null with no key or nothing valid stored), clamped to the limits, and its setter. */
export function useStoredSize(key: string | undefined, min: number, max: number, collapsed?: number): [number | null, (n: number) => void] {
    const [raw, set] = usePersistentState<number | null>(key ?? "", null, { validate: (v) => v === null || (typeof v === "number" && Number.isFinite(v)) });
    const stored = key && raw !== null ? (raw === collapsed ? raw : Math.min(max, Math.max(min, raw))) : null;
    return [stored, (n) => key && set(n)];
}

const round = (n: number) => Math.round(n * 100) / 100;

const track = (list: Sample[], x: number, t: number) => {
    list.push({ x, t });
    if (list.length > 32) list.shift();
};

type Drag = {
    from: number;
    start: number;
    perPx: number;
    // Where the pointer puts the edge, and where it shows after the rubber band and the fold.
    raw: number;
    to: number;
    moved: boolean;
    folded: boolean;
    // The size last sent through onDrag.
    sent: number;
    raws: Sample[];
    shows: Sample[];
};

// Two fingers can drag two handles, so <html> keeps its mark until the last one ends.
const held = new Set<{ root: HTMLElement; way: "vertical" | "horizontal" }>();
const mark = (root: HTMLElement) => {
    const ways = [...held].filter((each) => each.root === root).map((each) => each.way);
    if (ways.length) root.dataset.beyResizing = ways.includes("horizontal") ? "horizontal" : "vertical";
    else delete root.dataset.beyResizing;
};

/** A separator that resizes a pane: drag, arrow keys, Home and End, Enter or double click to reset. */
export default function ResizeHandle({
    value,
    onChange,
    onDrag,
    min,
    max,
    resetValue,
    collapsedValue,
    unit = "%",
    step = unit === "%" ? 2 : 16,
    bigStep = step * 5,
    orientation = "vertical",
    reverse = false,
    cssVar = "--bey-resize-size",
    target,
    controls,
    label = "Resize",
    valueText,
    storageKey,
    disabled: disabledProp = false,
    bare = false,
    className,
    onKeyDown,
    onDoubleClick,
    ref,
    ...rest
}: ResizeHandleProps) {
    const disabled = useDisabled(disabledProp);
    const springs = useSprings();
    const own = useRef<HTMLDivElement>(null);
    const setOwn = useMergedRef(own, ref);
    const [size] = useState(() => motionValue(value));
    // A fold or unfold mid drag: the distance left to the snap, springing shut while the edge follows the pointer.
    const [gap] = useState(() => motionValue(0));
    const [dragging, setDragging] = useState(false);
    const [, rerender] = useReducer((n: number) => n + 1, 0);
    // The size last sent or animated to. When `value` differs after a render, the app moved it or refused ours.
    const goal = useRef(value);
    const drag = useRef<Drag | null>(null);
    const vertical = orientation === "vertical";
    const lowest = collapsedValue ?? min;

    const [stored, store] = useStoredSize(storageKey, min, max, collapsedValue);
    const restored = useRef(false);
    const restoring = useRef<number | null>(null);
    const hydrated = useHydrated();
    const wasHydrated = useRef(hydrated);

    // Said on <html>, for the cursor everywhere. A :has() there would restyle the whole page on every change in it.
    useLayoutEffect(() => {
        if (!dragging) return;
        const root = ownerDocument(own.current).documentElement;
        const mine = { root, way: orientation };
        held.add(mine);
        mark(root);
        return () => {
            held.delete(mine);
            mark(root);
        };
    }, [dragging, orientation]);

    const el = () => target?.current ?? own.current?.parentElement ?? null;
    const clamp = (n: number) => Math.min(max, Math.max(min, n));
    const text = (n: number) => valueText?.(n) ?? (n === collapsedValue ? "Collapsed" : unit === "%" ? `${n}%` : `${n} pixels`);
    // What a release would commit right now, without the rubber band.
    const live = (d: Drag) => round(d.folded && collapsedValue !== undefined ? collapsedValue : clamp(d.to));

    useLayoutEffect(() => {
        const write = (n: number) => {
            el()?.style.setProperty(cssVar, `${round(n)}${unit}`);
            // A drag reports what a release would commit, live. Otherwise the committed value.
            const d = drag.current;
            const now = d ? live(d) : round(value);
            own.current?.setAttribute("aria-valuenow", String(now));
            own.current?.setAttribute("aria-valuetext", text(now));
        };
        write(size.get());
        return size.on("change", write);
    });

    useEffect(() => {
        const off = gap.on("change", (g) => {
            if (drag.current) size.jump(drag.current.to + g);
        });
        return () => {
            off();
            gap.stop();
            size.stop();
        };
    }, [gap, size]);

    // A release passes its speed on, so the edge carries on without a seam. Keys and app changes start still.
    const glide = (to: number, velocity?: number) => {
        goal.current = to;
        if (springs.reduceMotion || (velocity !== undefined && Math.abs(size.get() - to) < 0.01)) size.jump(to);
        else animate(size, to, velocity === undefined ? springs.settle : { ...springs.release, velocity });
    };

    // Runs after every render, so a refused change glides back and an outside change glides in. A restored size jumps, so it never slides in on load:
    // the one stored here, or one the app stored, which arrives as hydration ends.
    useEffect(() => {
        const landed = hydrated !== wasHydrated.current;
        wasHydrated.current = hydrated;
        if (drag.current || value === goal.current) return;
        if (landed || value === restoring.current) {
            restoring.current = null;
            goal.current = value;
            size.jump(value);
        } else glide(value);
    });

    // Before paint. Hydration shows nothing stored at first, so wait for a value.
    useLayoutEffect(() => {
        if (restored.current || stored === null) return;
        restored.current = true;
        if (stored === value) return;
        restoring.current = stored;
        onChange(stored);
    });

    const commit = (next: number, velocity?: number) => {
        restored.current = true;
        restoring.current = null;
        glide(next, velocity);
        store(next);
        if (next !== value) onChange(next);
        rerender();
    };

    const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
        rest.onPointerDown?.(e);
        const box = el();
        if (disabled || e.button !== 0 || !box || e.defaultPrevented) return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        const css = getComputedStyle(box);
        const length = vertical
            ? box.clientWidth - (parseFloat(css.paddingLeft) || 0) - (parseFloat(css.paddingRight) || 0)
            : box.clientHeight - (parseFloat(css.paddingTop) || 0) - (parseFloat(css.paddingBottom) || 0);
        const flip = (reverse ? -1 : 1) * (vertical && css.direction === "rtl" ? -1 : 1);
        const perPx = (unit === "%" ? 100 / Math.max(1, length) : 1) * flip;
        // From the size on screen, so grabbing a gliding edge never jumps it.
        size.stop();
        gap.stop();
        gap.jump(0);
        const from = size.get();
        drag.current = {
            from, raw: from, to: from, start: vertical ? e.clientX : e.clientY, perPx, moved: false,
            folded: collapsedValue !== undefined && value === collapsedValue,
            sent: value,
            raws: [{ x: from, t: e.timeStamp }], shows: [{ x: from, t: e.timeStamp }],
        };
        setDragging(true);
    };

    /** Ends the drag and hands back the speed a snap still had. */
    const letGo = () => {
        const d = drag.current;
        drag.current = null;
        setDragging(false);
        const spin = gap.getVelocity();
        gap.stop();
        gap.jump(0);
        return { d, spin };
    };

    // Puts the edge back where the drag found it.
    const putBack = () => {
        if (!drag.current) return;
        const { d } = letGo();
        glide(value);
        if (d && d.sent !== value) onDrag?.(value);
    };
    useStopWhenOff(disabled, putBack);

    const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
        rest.onPointerMove?.(e);
        const d = drag.current;
        if (!d) return;
        const px = (vertical ? e.clientX : e.clientY) - d.start;
        if (!d.moved && Math.abs(px) < SLOP) return;
        d.moved = true;
        const raw = d.from + px * d.perPx;
        const folded = collapsedValue !== undefined && raw < (collapsedValue + min) / 2;
        const give = (max - min) / 4;
        const shown = folded ? collapsedValue
            : raw > max ? max + rubberband(raw - max, give)
            : raw < min ? min - rubberband(min - raw, give)
            : raw;
        track(d.raws, raw, e.timeStamp);
        track(d.shows, shown, e.timeStamp);
        d.raw = raw;
        d.to = shown;
        const snap = folded !== d.folded;
        d.folded = folded;
        // The edge always moves with the pointer. A fold or unfold also opens a gap from where the edge was, which springs shut.
        if (snap && !springs.reduceMotion) {
            const spin = gap.getVelocity();
            gap.jump(size.get() - shown);
            animate(gap, 0, { ...springs.release, velocity: spin });
        }
        else size.jump(shown + gap.get());
        const now = live(d);
        if (now !== d.sent) {
            d.sent = now;
            onDrag?.(now);
        }
    };

    const endDrag = (t: number) => {
        if (!drag.current) return;
        const { d, spin } = letGo();
        if (!d?.moved) return;
        track(d.raws, d.raw, t);
        track(d.shows, d.to, t);
        // Folds by where the release is heading, so a flick toward the fold folds. A release past a limit settles back onto it.
        const fold = collapsedValue !== undefined && heading(d.raw, velocityOf(d.raws)) < (collapsedValue + min) / 2;
        commit(round(fold ? collapsedValue : clamp(d.raw)), velocityOf(d.shows) + spin);
    };

    const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
        onKeyDown?.(e);
        if (disabled || e.defaultPrevented) return;
        if (drag.current && e.key === "Escape") {
            e.preventDefault();
            return putBack();
        }
        const back = vertical ? "ArrowLeft" : "ArrowUp";
        const forth = vertical ? "ArrowRight" : "ArrowDown";
        const rtl = vertical && getComputedStyle(e.currentTarget).direction === "rtl";
        const dir = (e.key === forth ? 1 : e.key === back ? -1 : 0) * (reverse ? -1 : 1) * (rtl ? -1 : 1);
        const amount = e.shiftKey ? bigStep : step;
        let next: number | undefined;
        if (dir) {
            const folded = collapsedValue !== undefined && value === collapsedValue;
            if (folded) next = dir > 0 ? min : collapsedValue;
            else if (collapsedValue !== undefined && dir < 0 && value <= min) next = collapsedValue;
            else next = clamp(value + dir * amount);
        }
        else if (e.key === "Home") next = lowest;
        else if (e.key === "End") next = max;
        else if (e.key === "Enter") next = resetValue;
        if (next === undefined) return;
        e.preventDefault();
        commit(next);
    };

    return (
        <div
            aria-label={rest["aria-labelledby"] ? undefined : label}
            {...rest}
            ref={setOwn}
            role="separator"
            tabIndex={disabled ? undefined : 0}
            aria-orientation={orientation}
            aria-controls={controls}
            aria-valuenow={round(value)}
            aria-valuetext={text(round(value))}
            aria-valuemin={lowest}
            aria-valuemax={max}
            aria-disabled={disabled || undefined}
            data-orientation={orientation}
            className={cx("beyResize", bare && "beyResize--bare", dragging && "beyResize--dragging", disabled && "deactive", className)}
            onKeyDown={handleKeyDown}
            onDoubleClick={(e) => {
                onDoubleClick?.(e);
                if (!disabled && resetValue !== undefined) commit(resetValue);
            }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={(e) => { rest.onPointerUp?.(e); endDrag(e.timeStamp); }}
            onPointerCancel={(e) => { rest.onPointerCancel?.(e); endDrag(e.timeStamp); }}
            onLostPointerCapture={(e) => { rest.onLostPointerCapture?.(e); endDrag(e.timeStamp); }}
        />
    );
}
