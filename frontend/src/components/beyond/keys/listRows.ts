type GroupedOption = { value: string; group?: string };

/** Neighbouring options that share a `group`: the options from `start` up to `end`. */
export type ListRun = { key: string; group?: string; start: number; end: number };

/** One drawn row: the option at `option`, or with `heading` the title of the run it starts. */
export type ListRow = { key: string; option: number; run: number; heading?: string };

export type ListRows = {
    runs: ListRun[];
    rows: ListRow[];
    keys: string[];
    /** The row each option sits on. */
    rowOf: number[];
};

/** Lays options out as rows, with a heading row wherever the group changes. */
export function listRows(options: readonly GroupedOption[]): ListRows {
    const runs: ListRun[] = [];
    const rows: ListRow[] = [];
    const rowOf: number[] = [];
    const seen = new Map<string, number>();
    options.forEach((o, i) => {
        const group = o.group || undefined;
        let run = runs[runs.length - 1];
        if (!run || run.group !== group) {
            const nth = seen.get(group ?? "") ?? 0;
            seen.set(group ?? "", nth + 1);
            // Never an option's value, which can be any string the app gives.
            run = { key: `\u0000${nth}:${group ?? ""}`, group, start: i, end: i };
            runs.push(run);
            if (group) rows.push({ key: run.key, option: i, run: runs.length - 1, heading: group });
        }
        run.end = i + 1;
        rowOf.push(rows.length);
        rows.push({ key: o.value, option: i, run: runs.length - 1 });
    });
    return { runs, rows, keys: rows.map((r) => r.key), rowOf };
}

/** The rows a virtual list mounts: the window, plus the options at `keep` (-1 for none). */
export function mountedRows(list: ListRows, start: number, end: number, ...keep: number[]): number[] {
    const rows = new Set<number>();
    for (let r = start; r < end; r++) rows.add(r);
    for (const i of keep) if (i >= 0) rows.add(list.rowOf[i]);
    return [...rows].sort((a, b) => a - b);
}

/** Scrolls an option into view, and the heading above it when it is the first of its group. */
export function revealOption(list: ListRows, reveal: (row: number) => void, i: number) {
    const row = list.rowOf[i];
    if (list.rows[row - 1]?.heading) reveal(row - 1);
    reveal(row);
}

/** Brings options of one group together, groups in the order they first appear. */
export function gatherGroups<T extends { group?: string }>(options: T[]): T[] {
    if (!options.some((o) => o.group)) return options;
    const groups = new Map<string, T[]>();
    for (const o of options) {
        const key = o.group ?? "";
        const held = groups.get(key);
        if (held) held.push(o);
        else groups.set(key, [o]);
    }
    return [...groups.values()].flat();
}

/** The picked values in option order, then those of `before` the options no longer list, so none is dropped silently. */
export function orderPicks(options: readonly GroupedOption[], picked: ReadonlySet<string>, before: readonly string[]): string[] {
    const known = new Set(options.map((o) => o.value));
    return [...options.map((o) => o.value).filter((v) => picked.has(v)), ...before.filter((v) => !known.has(v) && picked.has(v))];
}
