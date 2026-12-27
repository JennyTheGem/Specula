"use client";

import { useEffect, useId, useRef, useState, type ComponentProps, type KeyboardEvent, type PointerEvent, type Ref } from "react";

import { useSeen } from "../animate/useSeen";
import { useSprings } from "../animate/springs";
import { ownerDocument, startedIn } from "../dom";
import { announce } from "../state/announce";
import { useMergedRef } from "../utils";
import { stepKey } from "./chart";
import { useChartState, type ChartStateOptions } from "./useChartState";

/** Where the pointer is over the plot, in CSS px from its top left corner. */
export type PlotPoint = { x: number; y: number; width: number; height: number };

export type UseChartOptions = {
    /** How many entries can be read. */
    count: number;
    label: string;
    /** What the entry says when a key moves to it. */
    spoken: (index: number) => string;
    /** The entry under the pointer, or null for none. Called with a point that can lie outside the plot. */
    indexAt: (point: PlotPoint) => number | null;
    /** A name for the entry that new data keeps, so the one being read stays the one being read. Without it that is its index. */
    keyOf?: (index: number) => string;
    /** The entries run downwards, so Down is the next one. */
    rows?: boolean;
    /** Replaces the arrow, page, Home and End keys. Null leaves a key alone. */
    keyMove?: (key: string, from: number | null) => number | null;
    interactive: boolean;
    showTable: boolean;
    drawIn: boolean;
    animate: boolean;
    /** Waiting for data, and having none. `filled` defaults to having entries to read. */
    state: Partial<Pick<ChartStateOptions, "loading" | "filled" | "count" | "room" | "empty">>;
    /** The rest of the root's own props. Its handlers run first, and can stop a press or a key. */
    props: Omit<ComponentProps<"div">, "children" | "className">;
};

/**
 * What every chart does around its drawing: one named tab stop, reading entries by pointer, tap and
 * keys, saying them, and starting once in view. Spread `root` on the box and `image` on the plot.
 */
export function useChart({ count, label, spoken, indexAt, keyOf, rows, keyMove, interactive, showTable, drawIn, animate, state: stateOptions, props }: UseChartOptions) {
    const { ref, onPointerDown, onPointerMove, onPointerCancel, onPointerLeave, onKeyDown, onBlur, ...rest } = props;
    const own = useRef<HTMLDivElement>(null);
    const setOwn = useMergedRef(own, ref as Ref<HTMLDivElement>);
    const plotRef = useRef<HTMLDivElement>(null);
    const id = useId().replace(/\W/g, "");
    const springs = useSprings();
    const seen = useSeen(own, drawIn);
    const state = useChartState(own, { filled: count > 0, ...stateOptions, drawIn, seen });
    const [active, setActive] = useState<{ index: number; key: string } | null>(null);

    // The table is always there for screen readers, so the chart is a group they can enter,
    // or a plain div whose plot is the image: an image's children are never read.
    const group = interactive && !showTable;
    const scrub = group && count > 0;
    const nameOf = (index: number) => (keyOf ? keyOf(index) : String(index));
    const setCurrent = (index: number | null) => setActive(index === null ? null : { index, key: nameOf(index) });
    const find = ({ index, key }: { index: number; key: string }) => {
        if (index < count && nameOf(index) === key) return index;
        for (let i = 0; keyOf && i < count; i++) if (keyOf(i) === key) return i;
        return null;
    };
    const current = scrub && active ? find(active) : null;
    // Gone from the data, or no longer readable: it does not come back by itself.
    if (active && current === null) setActive(null);

    // A tap keeps its entry until a press lands outside the chart.
    const showing = current !== null;
    useEffect(() => {
        if (!showing) return;
        const page = ownerDocument(own.current);
        const away = (e: Event) => {
            if (!startedIn(e, own.current)) setActive(null);
        };
        // On the way down, so a button that stops the event still counts.
        page.addEventListener("pointerdown", away, true);
        return () => page.removeEventListener("pointerdown", away, true);
    }, [showing]);

    const read = (e: PointerEvent<HTMLDivElement>) => {
        const box = (plotRef.current ?? e.currentTarget).getBoundingClientRect();
        setCurrent(indexAt({ x: e.clientX - box.left, y: e.clientY - box.top, width: box.width, height: box.height }));
    };

    return {
        id,
        state,
        springs,
        plotRef,
        /** The entry being read, or null. */
        current,
        /** Whether pointer and keys read it right now. */
        scrub,
        /** Whether new data moves on a spring. */
        morph: animate && !springs.reduceMotion,
        summaryId: `${id}-summary`,
        image: group ? { "aria-hidden": true } as const : { role: "img", "aria-label": label, "aria-describedby": `${id}-summary` } as const,
        root: {
            ref: setOwn,
            role: group ? "group" : undefined,
            "aria-label": group ? label : undefined,
            "aria-describedby": group ? `${id}-summary` : undefined,
            // Without entries no stop, but a chart being read keeps its focus when they go.
            tabIndex: scrub ? 0 : group ? -1 : undefined,
            ...state.root,
            "data-active": showing ? "" : undefined,
            onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
                onPointerDown?.(e);
                if (!scrub || e.defaultPrevented) return;
                if (e.pointerType !== "mouse") e.currentTarget.setPointerCapture?.(e.pointerId);
                read(e);
            },
            onPointerMove: (e: PointerEvent<HTMLDivElement>) => {
                onPointerMove?.(e);
                if (scrub && (e.pointerType === "mouse" || e.currentTarget.hasPointerCapture?.(e.pointerId))) read(e);
            },
            onPointerCancel: (e: PointerEvent<HTMLDivElement>) => { onPointerCancel?.(e); setActive(null); },
            onPointerLeave: (e: PointerEvent<HTMLDivElement>) => { onPointerLeave?.(e); if (e.pointerType === "mouse") setActive(null); },
            onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => {
                onKeyDown?.(e);
                // Alt+Left goes back and Ctrl+Home to the top of the page: those stay the browser's.
                if (!scrub || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
                // The readout covers part of the plot, so Escape puts it away.
                if (e.key === "Escape" && showing) {
                    e.preventDefault();
                    return setActive(null);
                }
                const next = keyMove ? keyMove(e.key, current) : stepKey(count, e.key, current, rows);
                if (next === null) return;
                e.preventDefault();
                setCurrent(next);
                announce(spoken(next), "polite", own.current);
            },
            onBlur: (e: React.FocusEvent<HTMLDivElement>) => { onBlur?.(e); setActive(null); },
            ...rest,
        },
    };
}
