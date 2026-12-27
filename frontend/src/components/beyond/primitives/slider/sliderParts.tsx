import type { CSSProperties, PointerEvent } from "react";

import { AlertGlyph, CheckGlyph } from "../../icon/statusGlyphs";
import type { Status } from "../../state/status";
import { cx } from "../../utils";

export type SliderVariant = "minimal" | "classic" | "bar" | "inset" | "timeline";
export type SliderOrientation = "horizontal" | "vertical";
export type SliderMark = number | { value: number; label: string };

// The first number in the text, a decimal comma read as a point.
export const defaultParse = (text: string) => Number(/-?(?:\d+(?:[.,]\d*)?|[.,]\d+)/.exec(text)?.[0].replace(",", ".") ?? Number.NaN);
export const decimalsOf = (n: number) => (String(n).split(".")[1] ?? "").length;
// How far from the thumb's centre a press still counts as grabbing it, in px.
export const GRAB = { mouse: 8, touch: 16 };
// How far a touch or pen travels before it is a drag (mostly along the track) or the page's scroll (mostly across). Less is a tap.
export const SLOP = 8;

type ScaleOptions = { min: number; max: number; step: number; pageStep?: number; format?: (value: number) => string };

/** The value scale both sliders share: snapping, the shown text, positions and key steps. */
export function sliderScale({ min, max, step, pageStep, format }: ScaleOptions) {
    // Max counts too, or rounding a reachable max like 1.5 overshoots it.
    const decimals = Math.max(decimalsOf(step), decimalsOf(min), decimalsOf(max));
    // The ends are always reachable, even when the step does not divide the range.
    const snap = (n: number) =>
        Number((n >= max ? max : n <= min ? min : Math.min(max, Math.round((n - min) / step) * step + min)).toFixed(decimals));
    const page = pageStep ?? step * Math.max(1, Math.round((max - min) / step / 10));
    const show = (n: number) => (format ? format(n) : n.toFixed(decimals));
    const at = (n: number) => (max > min ? ((n - min) / (max - min)) * 100 : 0);
    const keyDelta: Record<string, number> = {
        ArrowRight: step, ArrowUp: step, ArrowLeft: -step, ArrowDown: -step,
        PageUp: page, PageDown: -page, Home: min - max, End: max - min,
    };
    return { decimals, snap, show, at, keyDelta, widest: widestText(show, snap, min, max) };
}

/** Where a pointer sits along the track in px from its start (the bottom when vertical), across it, and the track's length. */
export function trackPoint(e: PointerEvent<HTMLElement>, vertical: boolean) {
    const rect = e.currentTarget.getBoundingClientRect();
    return vertical
        ? { pos: rect.bottom - e.clientY, across: e.clientX, length: rect.height }
        : { pos: e.clientX - rect.left, across: e.clientY, length: rect.width };
}

export type TrackPoint = ReturnType<typeof trackPoint>;

// Touch and pen can scroll the page, so a press waits to see which way it goes.
export const defers = (e: PointerEvent<HTMLElement>) => e.pointerType === "touch" || e.pointerType === "pen";

/** null while a deferred press is inside SLOP, then a drag or, mostly across the track, the browser's scroll. */
export function touchIntent(down: TrackPoint, now: TrackPoint) {
    const along = Math.abs(now.pos - down.pos);
    const across = Math.abs(now.across - down.across);
    return Math.max(along, across) < SLOP ? null : along > across ? "drag" : "scroll";
}

// The longest text the value can show, from the ends and up to 100 steps between, so the box keeps one width.
function widestText(show: (n: number) => string, snap: (n: number) => number, min: number, max: number) {
    const samples = Array.from({ length: 101 }, (_, i) => show(snap(min + ((max - min) * i) / 100)));
    return samples.reduce((a, b) => (b.length > a.length ? b : a), show(min));
}

// One tick per step for true, else the listed values inside the range.
export function toTicks(marks: true | SliderMark[], min: number, max: number, step: number, decimals: number) {
    if (marks === true) {
        const count = max > min && step > 0 ? Math.floor((max - min) / step) : 0;
        const values = Array.from({ length: count + 1 }, (_, i) => Number((min + i * step).toFixed(decimals)));
        if (values[values.length - 1] !== max) values.push(max);
        return values.map((value) => ({ value, label: undefined as string | undefined }));
    }
    return marks
        .map((m) => (typeof m === "number" ? { value: m, label: undefined } : m))
        .filter((m) => m.value >= min && m.value <= max);
}

type TicksProps = { ticks: ReturnType<typeof toTicks>; min: number; max: number; at: (n: number) => number; on: (n: number) => boolean };

/** Under the fill and thumb, so neither is crossed. The slider announces its value, so the ticks are only drawn. */
export function Ticks({ ticks, min, max, at, on }: TicksProps) {
    return (
        <span className="beySlider__ticks" aria-hidden="true">
            {ticks.map((t) => (
                <span
                    key={t.value}
                    className={cx("beySlider__tick", on(t.value) && "beySlider__tick--on", (t.value === min || t.value === max) && "beySlider__tick--end")}
                    style={{ "--bey-slider-tick": `${at(t.value)}%` } as CSSProperties}
                >
                    {t.label && <span className="beySlider__tickLabel">{t.label}</span>}
                </span>
            ))}
        </span>
    );
}

/** Lights the drawn ticks from `lo` to `hi` percent, so they turn as the fill passes them. */
export function lightTicks(track: HTMLElement, ticks: ReturnType<typeof toTicks>, at: (n: number) => number, lo: number, hi: number) {
    if (!ticks.length) return;
    const drawn = track.querySelector(".beySlider__ticks")?.children;
    ticks.forEach((t, i) => drawn?.[i]?.classList.toggle("beySlider__tick--on", at(t.value) >= lo && at(t.value) <= hi));
}

/** The glyph a status shows in the value slot. */
export const statusMark = (status: Status) =>
    status === "loading" ? <span className="beySpinner" /> : status === "success" ? <CheckGlyph /> : status === "error" ? <AlertGlyph /> : null;

/** Vertical room for tick labels, in characters of the longest one. */
export const labelRoom = (ticks: ReturnType<typeof toTicks>) => Math.max(0, ...ticks.map((t) => t.label?.length ?? 0));
