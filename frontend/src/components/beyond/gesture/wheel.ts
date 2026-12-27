// Telling a mouse wheel from a trackpad: the browser never says which, so these are thresholds to tune.
// A gesture ends after this many ms without a wheel event, inertia included.
const WHEEL_PAUSE = 200;
/** Ms an unclear first event waits for a second one before it counts as a mouse wheel. */
export const WHEEL_UNSURE = 40;
// What wheelDelta says for one mouse notch, and for the smallest step of a high-resolution wheel.
const NOTCH_TICKS = 120;
const FINE_TICKS = 15;
// wheelDelta per px where it is worked out from exact px, as a Mac trackpad sends them.
const TICKS_PER_PX = 3;
// The px of the slowest mouse notch on a Mac; faster ones are whole multiples.
const MAC_NOTCH_PX = 4.000244140625;
// Without a wheelDelta, a gesture opening with this many px is a mouse notch: fingers start slower.
const NOTCH_PX = 40;

/** One wheel event: its px, wheelDelta (0 when the browser has none), whether it counts in lines, and when it came. */
export type WheelStep = { dx: number; dy: number; ticks: number; lines: boolean; shift: boolean; t: number };
/** `dx` and `dy` are what to act on now, with what an unclear first event held back. */
export type WheelGesture = { kind: "wheel" | "trackpad" | null; dx: number; dy: number; t: number };

// null: could be either. `second`: the event before it was unclear too.
function deviceOf(s: WheelStep, second: boolean, dpr: number): WheelGesture["kind"] {
    const px = Math.abs(s.dy || s.dx), ticks = Math.abs(s.ticks);
    // Shift turns a mouse wheel sideways, so only without it does a sideways part mean fingers.
    if (s.dx && (s.dy || !s.shift)) return "trackpad";
    if (s.lines || (ticks > 0 && ticks % NOTCH_TICKS === 0)) return "wheel";
    // Page zoom divides the px, and devicePixelRatio has it.
    const notches = (px * dpr) / MAC_NOTCH_PX;
    if (Math.abs(notches / Math.round(notches) - 1) < 1e-5) return "wheel";
    // A Windows touchpad says its px again, cut to whole ones. A mouse says more than its px.
    if (ticks === px * TICKS_PER_PX || ticks === Math.trunc(px)) return "trackpad";
    if (!ticks && px >= NOTCH_PX) return "wheel";
    if (ticks > 0 && ticks % FINE_TICKS === 0) return second ? "wheel" : null;
    return "trackpad";
}

/** The gesture after wheel event `s`. What it is, is decided once and holds until a pause; null waits for one more event. */
export function readWheel(g: WheelGesture | null, s: WheelStep, dpr = 1): WheelGesture {
    const live = g && s.t - g.t <= WHEEL_PAUSE ? g : null;
    if (live?.kind) return { kind: live.kind, dx: s.dx, dy: s.dy, t: s.t };
    return { kind: deviceOf(s, live !== null, dpr), dx: s.dx + (live?.dx ?? 0), dy: s.dy + (live?.dy ?? 0), t: s.t };
}

/** An event's wheelDelta, 0 when the browser has none. Not in the DOM types: every browser has it, 120 a notch. */
export function ticksOf(e: WheelEvent): number {
    const { wheelDeltaX = 0, wheelDeltaY = 0 } = e as WheelEvent & { wheelDeltaX?: number; wheelDeltaY?: number };
    return wheelDeltaY || wheelDeltaX;
}
