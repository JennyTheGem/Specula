import type { MeterProps } from "./Meter";

export type MeterZone = "optimum" | "suboptimal" | "worst";
export type MeterTone = "accent" | "success" | "warning" | "danger";

/** The tone each zone paints in. */
export const ZONE_TONE: Record<MeterZone, MeterTone> = { optimum: "accent", suboptimal: "warning", worst: "danger" };

export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
export const finite = (n?: number) => (Number.isFinite(n) ? n : undefined);

type Range = Pick<MeterProps, "min" | "max" | "low" | "high" | "optimum">;

/** The range with its thresholds clamped as the HTML meter clamps them. */
export function bounds({ min = 0, max = 100, low, high, optimum }: Range) {
    const hi = Math.max(min, max);
    const lo = clamp(finite(low) ?? min, min, hi);
    const top = clamp(finite(high) ?? hi, lo, hi);
    return { hi, lo, top, best: clamp(finite(optimum) ?? (min + hi) / 2, min, hi) };
}

/** Where the value sits, by the rules of the HTML meter element. Undefined without low or high. */
export function meterZone(value: number, range: Range): MeterZone | undefined {
    if (finite(range.low) === undefined && finite(range.high) === undefined) return undefined;
    const min = range.min ?? 0;
    const { hi, lo, top, best } = bounds(range);
    const v = Number.isFinite(value) ? clamp(value, min, hi) : min;
    if (best < lo) return v < lo ? "optimum" : v <= top ? "suboptimal" : "worst";
    if (best > top) return v > top ? "optimum" : v >= lo ? "suboptimal" : "worst";
    return v >= lo && v <= top ? "optimum" : "suboptimal";
}
