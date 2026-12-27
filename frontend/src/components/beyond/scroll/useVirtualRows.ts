"use client";

import { useCallback, useMemo, useState, type CSSProperties, type RefObject } from "react";

import { useVirtualSizes } from "./useVirtualSizes";

export type VirtualRowsOptions<K> = {
    on: boolean;
    /** One stable key per row, in order. */
    keys: readonly K[];
    /** The mounted rows by key. */
    entries: () => Iterable<readonly [K, HTMLElement]>;
    /** The element holding the rows: its padding and row gap place them. */
    list: RefObject<HTMLElement | null>;
    /** The scroller, when it is not `list` itself. */
    scrollRef?: RefObject<HTMLElement | null>;
    /** A row's height until the first rows are measured: the rest then takes the average of those with the same estimate. Keep a function stable. */
    estimate?: number | ((key: K) => number);
    /** Px after a row besides the list's gap. Keep it stable. */
    after?: (row: number) => number;
    /** The user sorts the rows by hand: a new order leaves the scroll position alone. */
    sorts?: boolean;
    /** Runs whenever heights are read, for gaps of your own. */
    onRead?: () => void;
    overscan?: number;
};

/** The `[data-entry]` elements inside `root`, keyed by their `data-entry`. */
export const dataEntries = (root: HTMLElement | null) =>
    Array.from(root?.querySelectorAll<HTMLElement>("[data-entry]") ?? [], (el) => [el.dataset.entry!, el] as const);

const itself = <K,>(key: K) => key;

/**
 * The window of rows to mount, each at its measured height (by key), placed absolutely inside the list's padding.
 * A render costs the rows it mounts, however long the list is.
 */
export function useVirtualRows<K extends string | number | bigint = string>({ on, keys: given, entries, list, scrollRef, estimate = 36, after, sorts, onRead, overscan = 4 }: VirtualRowsOptions<K>) {
    // Equal keys in a new array lay nothing out anew.
    const [held, setHeld] = useState(given);
    const keys = held === given || (held.length === given.length && held.every((k, i) => k === given[i])) ? held : given;
    if (keys !== held) setHeld(keys);
    const rowOf = useMemo(() => new Map(on ? keys.map((k, i) => [k, i]) : []), [on, keys]);
    // Learned once: a truer length for the scrollbar, without laying the list out anew as it scrolls.
    const [learned, setLearned] = useState<ReadonlyMap<number, number> | null>(null);
    if (!on && learned) setLearned(null);
    const guess = useCallback((row: number) => {
        const by = typeof estimate === "number" ? estimate : estimate(keys[row]);
        return learned?.get(by) ?? by;
    }, [estimate, keys, learned]);
    const learn = () => {
        const sums = new Map<number, [sum: number, n: number]>();
        for (const [key, el] of entries()) {
            const height = el.offsetHeight;
            if (!height || !rowOf.has(key)) continue;
            const by = typeof estimate === "number" ? estimate : estimate(key);
            const [sum, n] = sums.get(by) ?? [0, 0];
            sums.set(by, [sum + height, n + 1]);
        }
        if (sums.size) setLearned(new Map([...sums].map(([by, [sum, n]]) => [by, sum / n])));
    };

    // The list's padding, and `edges`: padding and border top plus bottom.
    const [box, setBox] = useState({ top: 0, left: 0, right: 0, edges: 0 });
    const read = () => {
        onRead?.();
        if (!learned) learn();
        if (!list.current) return;
        const css = getComputedStyle(list.current);
        const px = (v: string) => parseFloat(v) || 0;
        const next = {
            top: px(css.paddingTop), left: px(css.paddingLeft), right: px(css.paddingRight),
            edges: px(css.paddingTop) + px(css.paddingBottom) + px(css.borderTopWidth) + px(css.borderBottomWidth),
        };
        if ((Object.keys(next) as (keyof typeof next)[]).some((k) => next[k] !== box[k])) setBox(next);
    };

    const { start, end, offsets, shift, total, reveal } = useVirtualSizes<K>({
        on, items: keys, itemKey: itself, itemSize: guess, measure: true, gap: 0, after, overscan,
        scrollRef: scrollRef ?? list, contentRef: list, outside: !!scrollRef, fromTop: true, sorts, onRead: read,
        rows: function* () {
            for (const [key, el] of entries()) {
                const row = rowOf.get(key);
                if (row !== undefined) yield [row, el] as const;
            }
        },
    });

    const place = (row: number): CSSProperties | undefined => (on ? { top: box.top + offsets.start(row) - shift, left: box.left, right: box.right } : undefined);
    return { start, end, offsets: on ? offsets : null, reveal, place, box, height: on ? total : 0 };
}
