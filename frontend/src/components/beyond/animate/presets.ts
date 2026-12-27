// How something enters and leaves, by name: the `animation` prop. No client code, so a server can read them.

import type { Transition } from "./motion";
import { isDev } from "../utils";

/**
 * `fade` only fades, `bloom` grows a little in place, the rest travel a short way in from that side and leave the way
 * they came. `start` and `end` follow the reading direction.
 */
export type AnimationName = "fade" | "bloom" | "below" | "above" | "start" | "end";

/** Where each name stands while it is away, in travel distances: towards the end of a line, and down. */
export const AWAY: Record<AnimationName, readonly [across: number, down: number]> = { fade: [0, 0], bloom: [0, 0], below: [0, 1], above: [0, -1], start: [-1, 0], end: [1, 0] };

/** A spring as a prop: seconds until it has visibly arrived, up to 3, and how far it overshoots, 0 to 0.9. What is left out stays the component's own. */
export type SpringTuning = { visualDuration?: number; bounce?: number };

// A spring of 0 seconds has no shape, this is as good as at once. Past the other end nobody waits for it.
const MIN_SECONDS = 0.01;
const MAX_SECONDS = 3;

const within = (given: number | undefined, low: number, high: number, own: number) => (Number.isFinite(given) ? Math.min(high, Math.max(low, given!)) : own);

/** The numbers of a `spring` prop, over `own` where it gives none. */
export const tune = (given: SpringTuning, own: Required<SpringTuning>): Required<SpringTuning> => ({
    visualDuration: within(given.visualDuration, MIN_SECONDS, MAX_SECONDS, own.visualDuration),
    bounce: within(given.bounce, 0, 0.9, own.bounce),
});

/**
 * `own`, a family of useSprings, on the numbers a `spring` prop gives. The `motion` setting leaves those alone, the animation
 * speed does not. Under reduce motion a family is no spring, and stays as it is.
 */
export function tuned(given: SpringTuning | undefined, own: Transition, animationSpeed: number): Transition {
    const { type, ...now } = own as Required<SpringTuning> & { type: string };
    if (!given || !now.visualDuration) return own;
    const speed = animationSpeed > 0 ? animationSpeed : 1;
    const { visualDuration, bounce } = tune(given, { visualDuration: now.visualDuration * speed, bounce: now.bounce });
    const spring = { type, visualDuration: visualDuration / speed, bounce };
    // A fade never overshoots. `inherit`: a delay beside the spring counts for it too.
    return { ...own, ...spring, opacity: { ...spring, bounce: 0, inherit: true } } as Transition;
}

const warned = new Set<string>();

/** The name if it is one, else undefined, the component's own look. Something that is none warns once in dev. */
export function animationOf(name: unknown, component: string): AnimationName | undefined {
    if (typeof name === "string" && Object.hasOwn(AWAY, name)) return name as AnimationName;
    if (isDev && name !== undefined) {
        const text = `[${component}] knows no animation "${name}", so it moves as it does without one.`;
        if (!warned.has(text)) console.warn(text);
        warned.add(text);
    }
}
