// How the whole app moves, as plain numbers: the `motion` setting picks one of these. No client code, so a
// server can read them, and each one survives JSON.

export type MotionName = "default" | "snappy" | "calm" | "bouncy";

/**
 * The spring families that may overshoot. The others grow a panel, land on an edge or show a value,
 * where going past the end would open a gap or read wrong, so no personality can make them bounce.
 */
export type BounceFamily = "switcher" | "slide" | "shift" | "drop" | "notch" | "pop" | "goo" | "snap" | "needle";

export type MotionProfile = {
    /** Multiplies the time of the springs, the exit and the CSS durations. */
    pace: number;
    /** 0 lands without overshoot, 0.9 swings the most. A family left out keeps its own. */
    bounce: Partial<Record<BounceFamily, number>>;
};

export const MOTION_PROFILES: Record<MotionName, MotionProfile> = {
    default: { pace: 1, bounce: {} },
    snappy: { pace: 0.7, bounce: {} },
    calm: { pace: 1.4, bounce: { switcher: 0, slide: 0, notch: 0, pop: 0, goo: 0, snap: 0, needle: 0 } },
    // About 8% past the rest. What slides in a track is held inside it (useSwing), a long way in a list stops at SWING_MAX.
    // Goo and snap swing enough already, and a switcher that shows a value stays with its hint.
    bouncy: { pace: 1, bounce: { slide: 0.38, shift: 0.38, drop: 0.38, notch: 0.36, pop: 0.5 } },
};

/** An unknown name moves like the default. */
export const profileOf = (name: unknown): MotionProfile => (typeof name === "string" && Object.hasOwn(MOTION_PROFILES, name) ? MOTION_PROFILES[name as MotionName] : MOTION_PROFILES.default);
