// The typed time as numbers, each null until filled. Plain functions, so the
// typing rules are tested without a DOM.

export type Segment = "hour" | "minute" | "second" | "period";
export type Period = "am" | "pm";
export type Parts = { hour: number | null; minute: number | null; second: number | null; period: Period | null };
/** A 12 hour clock shows 1 to 12 and a period, seconds come from a step under 60. */
export type Shape = { twelve: boolean; seconds: boolean };

export const EMPTY: Parts = { hour: null, minute: null, second: null, period: null };

export const segmentsOf = ({ twelve, seconds }: Shape): Segment[] => [
    "hour",
    "minute",
    ...(seconds ? (["second"] as const) : []),
    ...(twelve ? (["period"] as const) : []),
];

export const rangeOf = (seg: Segment, twelve: boolean): [number, number] =>
    seg === "hour" ? (twelve ? [1, 12] : [0, 23]) : seg === "period" ? [0, 1] : [0, 59];

export const pad = (n: number) => String(n).padStart(2, "0");

/**
 * A digit typed into a segment that already holds `buffer`. Done when no further digit
 * could fit, so "9" in the hours moves on at once and "1" waits for a second digit.
 */
export function typeDigit(buffer: string, digit: string, [min, max]: [number, number]) {
    let next = buffer.length >= 2 ? digit : buffer + digit;
    if (Number(next) > max) next = digit;
    const n = Number(next);
    return { buffer: next, value: n >= min ? n : null, done: next.length >= 2 || n * 10 > max };
}

/**
 * Up or down to the next multiple of `by`, wrapping inside the range. An empty segment
 * starts at its first value going up, at its last going down.
 */
export function stepPart(value: number | null, delta: number, by: number, [min, max]: [number, number]) {
    const slots = Math.ceil((max - min + 1) / by);
    if (value === null) return delta > 0 ? min : min + (slots - 1) * by;
    const from = (value - min) / by;
    const to = delta > 0 ? Math.floor(from) + 1 : Math.ceil(from) - 1;
    return min + (((to % slots) + slots) % slots) * by;
}

/** "HH:MM" or "HH:MM:SS" in 24 hours once every segment is filled, else "". */
export function toValue(p: Parts, shape: Shape) {
    if (p.hour === null || p.minute === null || (shape.seconds && p.second === null) || (shape.twelve && !p.period)) return "";
    const hour = shape.twelve ? (p.hour % 12) + (p.period === "pm" ? 12 : 0) : p.hour;
    return [hour, p.minute, ...(shape.seconds ? [p.second ?? 0] : [])].map(pad).join(":");
}

const TIME = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/;

export function fromValue(value: string | undefined, shape: Shape): Parts {
    const m = TIME.exec(value ?? "");
    if (!m) return EMPTY;
    const hour = Number(m[1]);
    return {
        hour: shape.twelve ? hour % 12 || 12 : hour,
        minute: Number(m[2]),
        second: shape.seconds ? Number(m[3] ?? 0) : null,
        period: shape.twelve ? (hour < 12 ? "am" : "pm") : null,
    };
}

/** Seconds since midnight, so "09:30" and "09:30:00" compare equal. */
const secondsOf = (time: string) => {
    const [h, m, s = 0] = time.split(":").map(Number);
    return h * 3600 + m * 60 + s;
};

/** True when `time` falls outside min and max. A min after max is a range across midnight. */
export function outsideRange(time: string, min?: string, max?: string) {
    if (!time) return false;
    const t = secondsOf(time);
    const early = min !== undefined && t < secondsOf(min);
    const late = max !== undefined && t > secondsOf(max);
    return min !== undefined && max !== undefined && secondsOf(min) > secondsOf(max) ? early && late : early || late;
}

/** Times every `interval` minutes inside min and max, from min on when the range crosses midnight. */
export function slotsOf(interval: number, shape: Shape, min?: string, max?: string) {
    const all: string[] = [];
    for (let m = 0; m < 1440; m += Math.max(1, interval)) {
        all.push(toValue({ hour: Math.floor(m / 60), minute: m % 60, second: 0, period: null }, { ...shape, twelve: false }));
    }
    const kept = all.filter((t) => !outsideRange(t, min, max));
    const start = min !== undefined && max !== undefined && secondsOf(min) > secondsOf(max) ? kept.findIndex((t) => secondsOf(t) >= secondsOf(min)) : 0;
    return start > 0 ? [...kept.slice(start), ...kept.slice(0, start)] : kept;
}

/** The slot closest to `time` around the clock. */
export function nearest(slots: string[], time: string) {
    const t = secondsOf(time);
    let best = 0;
    slots.forEach((s, i) => {
        const d = (x: string) => Math.min(Math.abs(secondsOf(x) - t), 86400 - Math.abs(secondsOf(x) - t));
        if (d(s) < d(slots[best])) best = i;
    });
    return best;
}

/** A value as shown: "09:30" on a 24 hour clock, "9:30 AM" on a 12 hour one. */
export function timeLabel(value: string, shape: Shape, am: string, pm: string) {
    const p = fromValue(value, shape);
    if (p.hour === null || p.minute === null) return value;
    const text = [shape.twelve ? String(p.hour) : pad(p.hour), pad(p.minute), ...(shape.seconds ? [pad(p.second ?? 0)] : [])].join(":");
    return shape.twelve ? `${text} ${p.period === "am" ? am : pm}` : text;
}
