/** The palette's size: a seventh series starts over. */
const COLORS = 6;

/** One named set of values, for a chart that draws several. */
export type ChartSeries = {
    name: string;
    /** Values in order. */
    data: number[];
    /** Any CSS colour. Defaults to the chart colours, in order. */
    color?: string;
};

/** How many points or categories the longest series has. */
export const seriesLength = (series: ChartSeries[]) => series.reduce((most, s) => Math.max(most, s.data.length), 0);

/** Where each part of a stack starts and ends: positive values pile up from zero, negative ones down. */
export function stackSpans(values: number[]): [from: number, to: number][] {
    let [up, down] = [0, 0];
    return values.map((v): [number, number] => (v < 0 ? [down, (down += v)] : [up, (up += v)]));
}

/** What a key press says about several series: the point, then each name with its value. */
export const spokenRows = (title: string, rows: { name: string; value: string }[]) =>
    `${title}: ${rows.map((row) => `${row.name} ${row.value}`).join(", ")}`;

export const chartColor = (index: number, color?: string) => color ?? `var(--color-chart-${(index % COLORS) + 1})`;

/** Where a value sits between two ends, 0 to 100. The middle when both ends are the same. */
export const percentOf = (value: number, low: number, high: number) => (high === low ? 50 : ((value - low) / (high - low)) * 100);

export type Scale = { low: number; high: number; /** The space between two ticks. */ step: number; ticks: number[] };

/**
 * A scale over the values with about `count` round ticks. An end that is not given moves out to a
 * round number, so no value sits past the last tick. Two given ends that leave no room get some above the lower one.
 */
export function niceScale(values: number[], { min, max, count = 5 }: { min?: number; max?: number; count?: number } = {}): Scale {
    const known = values.filter(Number.isFinite);
    const least = known.reduce((a, b) => Math.min(a, b), Infinity);
    const most = known.reduce((a, b) => Math.max(a, b), -Infinity);
    let low = min ?? (known.length ? least : Math.min(0, max ?? 0));
    let high = max ?? (known.length ? most : Math.max(low + 1, 1));
    // One value, values apart by a rounding error only, or ends the wrong way round: some room around it.
    if (high - low <= Math.max(Math.abs(low), Math.abs(high)) * 1e-12) {
        const room = Math.abs(low) / 2 || 1;
        if (max === undefined || min !== undefined) high = low + room;
        if (min === undefined) low = high - 2 * room;
    }
    const rough = (high - low) / Math.max(1, count);
    const unit = 10 ** Math.floor(Math.log10(rough));
    const step = unit * ([1, 2, 5].find((m) => m * unit >= rough * 0.999) ?? 10);
    // Rounds the float noise off. An end never moves inside its values for it.
    const clean = (v: number) => Number(v.toPrecision(15));
    if (min === undefined) low = Math.min(low, clean(Math.floor(low / step + 1e-9) * step));
    if (max === undefined) high = Math.max(high, clean(Math.ceil(high / step - 1e-9) * step));
    const first = Math.ceil(low / step - 1e-9);
    const last = Math.floor(high / step + 1e-9);
    return { low, high, step, ticks: Array.from({ length: Math.max(0, last - first + 1) || 0 }, (_, i) => clean((first + i) * step)) };
}

/**
 * The entry a key moves to, or null for a key the chart leaves alone. `rows` is for entries
 * listed downwards, where Down is the next one. Keys that step back start from the end.
 */
export function stepKey(count: number, key: string, from: number | null, rows = false) {
    if (count < 1) return null;
    if (key === "Home") return 0;
    if (key === "End") return count - 1;
    const page = Math.max(1, Math.round(count / 10));
    const up = rows ? -1 : 1;
    const steps = new Map([["ArrowRight", 1], ["ArrowLeft", -1], ["ArrowUp", up], ["ArrowDown", -up], ["PageUp", up * page], ["PageDown", -up * page]]);
    const step = steps.get(key);
    if (!step) return null;
    return Math.min(count - 1, Math.max(0, (from ?? (step < 0 ? count : -1)) + step));
}

// One outline per series, so two of them are told apart without their colour. Drawn around 0,0 at
// about the same weight as a circle of radius 1.
const MARKS = [
    "M-1,0 A1,1 0 1 1 1,0 A1,1 0 1 1 -1,0 Z",
    "M-0.89,-0.89 H0.89 V0.89 H-0.89 Z",
    "M0,-1.25 L1.17,0.85 H-1.17 Z",
    "M0,-1.3 L1.3,0 L0,1.3 L-1.3,0 Z",
    "M-0.42,-1.2 H0.42 V-0.42 H1.2 V0.42 H0.42 V1.2 H-0.42 V0.42 H-1.2 V-0.42 H-0.42 Z",
    "M0,1.25 L1.17,-0.85 H-1.17 Z",
];

export const markPath = (index: number) => MARKS[index % MARKS.length];
