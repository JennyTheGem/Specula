"use client";

import { useMemo } from "react";
import type { Transition } from "./motion";
import { profileOf, type BounceFamily } from "./profiles";
import { useReduceMotion } from "./useReduceMotion";
import { useBeyondSettings } from "../settings/settings";

// BeyondAnimate: the house springs, written as perceived duration and bounce.
// `visualDuration` is how long the element takes to visibly arrive, `bounce` is
// how far it overshoots before settling. Two numbers that read the same on every
// element and don't shift when mass changes.
//
// Read them through useSprings(), never inline: a JS spring is invisible to the
// --duration-* tokens, so the animation-speed setting only reaches a spring
// because the duration is scaled here.
//
// The `motion` setting retimes the families and sets how far some of them overshoot, see profiles.ts.
//
// Families arrive as the components that need them do, each listed in SPRINGS
// below with the job it is for. Reuse the family that fits the job before adding one.

// A thumb or blob going to the place of a new value. One object changing place, so it
// travels unhurried with only a hint of overshoot; a real bounce at this size
// reads as a wobble rather than a settle.
const SWITCHER = { visualDuration: 0.3, bounce: 0.18 };

// The pill sliding between the segments of a switcher, and what moves like it with room to
// swing. The switcher's numbers, apart because `motion` may let it swing further: draw it
// with useSwing, which keeps it inside its track.
const SLIDE = { visualDuration: 0.3, bounce: 0.18 };

// A row changing its place in a list. Nothing threw it, so no overshoot, and `settle`'s time.
// Apart from `settle` because a row may swing where a height or a pane edge would show a gap.
const SHIFT = { visualDuration: 0.25, bounce: 0 };

// A popover growing out of its trigger and back into it. Nothing threw it, so
// it settles without overshoot.
const POPOVER = { visualDuration: 0.18, bounce: 0 };

// A dialog arriving over the page. Bigger and further from any trigger than a
// popover, so it takes a little longer. Nothing threw it, so no overshoot.
const DIALOG = { visualDuration: 0.26, bounce: 0 };

// A chart line moving to new data. Each point is its own spring, so new data mid
// flight keeps each point's speed. Nothing threw it, so no overshoot.
const CHART = { visualDuration: 0.35, bounce: 0 };

// A takeover growing out of its trigger to cover the viewport, and back into it.
// The longest travel of any family, so it takes the most time. Nothing threw it,
// so no overshoot.
const TAKEOVER = { visualDuration: 0.5, bounce: 0 };

// A pane edge gliding to a new size: a key step, a reset, or a release past its
// limit settling back. Nothing threw it, so no overshoot.
const SETTLE = { visualDuration: 0.25, bounce: 0 };

// A notice dropping in at the top edge. It arrives on its own, so only a hint
// of settle, enough to read as an object rather than a fade.
const NOTCH = { visualDuration: 0.3, bounce: 0.15 };

// A number counting to a new value. Slow enough to read as counting, and it
// lands without overshoot, since a stat that passes its value reads as wrong.
const COUNT = { visualDuration: 0.8, bounce: 0 };

// A digit rolling into its slot as a clock ticks. Done well inside one tick. Nothing
// threw it, and it lands every second, so it settles without overshoot.
const ROLL = { visualDuration: 0.4, bounce: 0 };

// Text coming into focus as it arrives. Blur reads slower than movement, so it takes
// longer than a popover, and nothing threw it, so it never overshoots.
const FOCUS = { visualDuration: 0.7, bounce: 0 };

// A value following a jumpy live input, such as scroll speed. Long enough to smooth wheel
// steps into one motion and ease back when the input stops, never overshoots.
const DRIFT = { visualDuration: 0.5, bounce: 0 };

// A glyph popping into its on state when pressed, like a like. The one reaction a press
// earns, so it overshoots a little; it only ever plays on turning on.
const POP = { visualDuration: 0.3, bounce: 0.4 };

// The trailing drop of a gooey indicator. Slower and looser than the switcher it
// chases, so the two pull a neck between them and the tail wobbles as it lands.
const GOO = { visualDuration: 0.55, bounce: 0.3 };

// Content arriving in place as it scrolls into view, one item after another. Travels
// further than a popover and nothing threw it, so it glides in without overshoot.
const ARRIVE = { visualDuration: 0.45, bounce: 0 };

// A status orb changing what it shows: its speeds, weights and features crossing into a
// new preset. Slow enough to read as one shape becoming another, and nothing threw it,
// so no overshoot (a weight below 0 would flash the feature it fades).
const MORPH = { visualDuration: 0.6, bounce: 0 };

// A control giving under a pressing finger, and letting go. Feedback for the press itself,
// so it is the quickest family, and a press throws nothing, so no overshoot.
const PRESS = { visualDuration: 0.15, bounce: 0 };

// A needle swinging to a new reading. A pointer with weight, so it takes longer than a chart
// line and swings a little past before it settles, as a mechanism does. The number beside it
// shows the real value at once, so the swing never reads as a wrong value.
const NEEDLE = { visualDuration: 0.5, bounce: 0.2 };

/** The families as numbers, for tools that show or tune them. */
export const SPRINGS = { switcher: SWITCHER, slide: SLIDE, shift: SHIFT, popover: POPOVER, dialog: DIALOG, chart: CHART, takeover: TAKEOVER, settle: SETTLE, notch: NOTCH, count: COUNT, roll: ROLL, focus: FOCUS, drift: DRIFT, pop: POP, goo: GOO, arrive: ARRIVE, morph: MORPH, press: PRESS, needle: NEEDLE };

// These answer a finger or a live value, so no personality makes them late.
const STEADY = new Set<keyof typeof SPRINGS>(["press", "drift"]);

// A released drag going home or away. Physical on purpose: a visualDuration
// spring drops the velocity it inherits, so a flick would stop dead first.
// Critically damped at a 0.3s response, so it carries the flick and never wobbles.
const RELEASE = { stiffness: 440, damping: 42, mass: 1 };

// Something pulled off its rest and let go, like a stretched band. Physical, so it keeps
// the speed it had, and underdamped (ratio about 0.4) so it overshoots and settles.
const SNAP = { stiffness: 500, damping: 18, mass: 1 };

// Tracking a live pointer. Retargeted every frame, so it has to be physical to keep its
// speed between frames, and just under critical (ratio about 0.9) so it feels attached.
const FOLLOW = { stiffness: 350, damping: 34, mass: 1 };

/** The furthest, in px, a long way may swing past its rest when `motion` lets it. */
export const SWING_MAX = 12;

// The quickest catch-up `followAt` gives, in seconds, so a stiff spring stays stable.
const MIN_RESPONSE = 0.05;

// Leaving is not arriving in reverse: short, accelerating, never overshoots.
const EXIT_SECONDS = 0.14;

export const INSTANT: Transition = { duration: 0 };

/** The scale a popover or menu grows from out of its trigger, and shrinks back to. */
export const POPOVER_SCALE = 0.96;
/** The scale content arriving in place starts from (a list item, a message, a page). Bigger than a popover, so it moves less. */
export const ARRIVE_SCALE = 0.97;

/** Seconds a physical spring takes for one undamped swing, the `response` the lens props speak in. */
export const responseOf = ({ stiffness, mass }: typeof FOLLOW) => 2 * Math.PI * Math.sqrt(mass / stiffness);
/** How fast `follow` catches up, in seconds: the default of every `response` prop built on it. */
export const FOLLOW_RESPONSE = Math.round(responseOf(FOLLOW) * 100) / 100;

/** A physical spring retuned to overshoot by `bounce`: 0 settles without passing its rest, toward 1 swings more. Reduced motion stays as is. */
export function withBounce(t: Transition, bounce: number): Transition {
    const { stiffness, mass = 1 } = t as { stiffness?: number; mass?: number };
    if (stiffness === undefined) return t;
    const b = Number.isFinite(bounce) ? Math.min(0.9, Math.max(0, bounce)) : 0;
    return { ...t, damping: 2 * (1 - b) * Math.sqrt(stiffness * mass) } as Transition;
}

/** How far, in px, a spring of `stiffness` (mass 1) and `bounce` swings past the end of `way` px, begun at `speed` px a second along it. */
const swingPast = (stiffness: number, bounce: number, way: number, speed: number) => {
    const w = Math.sqrt(stiffness), damp = 1 - bounce, wave = w * Math.sqrt(1 - damp * damp);
    // The angle at which it first stands still, past its end. Begun backwards, that is a turn later.
    const angle = Math.atan2(speed * wave, damp * w * speed - w * w * way);
    const turn = angle < 0 ? angle + 2 * Math.PI : angle;
    return Math.exp((-damp * w * turn) / wave) * Math.sqrt(Math.max(0, way * way - (2 * damp * way * speed) / w + (speed / w) ** 2));
};

/** `bounce`, or as much of it as swings at most `room` px past the end of `way` px. No room: none. */
const bounceWithin = (bounce: number, room: number, stiffness: number, way: number, speed: number) => {
    if (!(room > 0)) return 0;
    let b = bounce;
    while (b > 0.01 && swingPast(stiffness, b, way, speed) > room) b -= 0.01;
    return b > 0.01 ? b : 0;
};

// Reduced motion: nothing travels, scales or overshoots, but opacity and colour
// still fade briefly, so a change reads as a change. Matches --duration-reduced.
const FADE = { duration: 0.12, ease: "easeOut" } as const;
export const REDUCED: Transition = { duration: 0, opacity: FADE, color: FADE, backgroundColor: FADE, borderColor: FADE };

export function useSprings() {
    const reduceMotion = useReduceMotion();
    const { animationSpeed, motion } = useBeyondSettings();
    return useMemo(() => {
        const speed = animationSpeed > 0 ? animationSpeed : 1;
        const { pace, bounce } = profileOf(motion);
        const timed = (seconds: number, swing: number): Transition => (reduceMotion ? REDUCED : { type: "spring", visualDuration: seconds / speed, bounce: swing });
        const spring = (family: keyof typeof SPRINGS): Transition => {
            const own = SPRINGS[family];
            const seconds = own.visualDuration * (STEADY.has(family) ? 1 : pace);
            const swing = bounce[family as BounceFamily] ?? own.bounce;
            if (reduceMotion || swing <= own.bounce) return timed(seconds, swing);
            // Only movement gets the extra swing. `inherit`: a delay beside the family counts for these too.
            const flat = { inherit: true, ...timed(seconds, 0) };
            return { ...timed(seconds, swing), opacity: flat, color: flat, backgroundColor: flat, borderColor: flat } as Transition;
        };
        // Stiffness by speed squared and damping by speed: the same curve, faster, with the same damping ratio.
        const physical = (s: typeof RELEASE, stretch = 1): Transition => {
            const rate = speed / stretch;
            return reduceMotion ? REDUCED : ({ type: "spring", stiffness: s.stiffness * rate * rate, damping: s.damping * rate, mass: s.mass } as Transition);
        };
        const snap = physical(SNAP, pace);
        return {
            reduceMotion,
            switcher: spring("switcher"),
            slide: spring("slide"),
            shift: spring("shift"),
            popover: spring("popover"),
            dialog: spring("dialog"),
            chart: spring("chart"),
            takeover: spring("takeover"),
            settle: spring("settle"),
            notch: spring("notch"),
            count: spring("count"),
            roll: spring("roll"),
            focus: spring("focus"),
            drift: spring("drift"),
            pop: spring("pop"),
            goo: spring("goo"),
            arrive: spring("arrive"),
            morph: spring("morph"),
            press: spring("press"),
            needle: spring("needle"),
            release: physical(RELEASE, pace),
            /**
             * `release` for a row or a chip that makes room or lands `way` px along an axis, at `speed` px a second. It may swing past its
             * place, no further than SWING_MAX and `room()`, which is only asked when it does. A throw too fast for that swings as `release` would.
             */
            drop: (way: number, speed = 0, room: () => number = () => SWING_MAX): Transition => {
                const home = physical(RELEASE, pace);
                if (reduceMotion || bounce.drop === undefined) return home;
                const along = way || speed;
                const { stiffness } = home as { stiffness: number };
                const swing = bounceWithin(bounce.drop, Math.min(SWING_MAX, room()), stiffness, Math.abs(way), along < 0 ? -speed : speed);
                return swing ? withBounce(home, swing) : home;
            },
            snap: bounce.snap === undefined ? snap : withBounce(snap, bounce.snap),
            follow: physical(FOLLOW),
            /** `settle` retimed to arrive in `seconds`, for a duration a prop sets, which `motion` leaves alone. 0: instant. Not a number: `settle` itself. */
            settleAt: (seconds?: number): Transition => {
                if (!(typeof seconds === "number" && Number.isFinite(seconds))) return spring("settle");
                return seconds > 0 ? timed(seconds, 0) : reduceMotion ? REDUCED : INSTANT;
            },
            /** `follow` retimed to swing in `response` seconds, the same damping ratio. Not a positive number: `follow` itself. */
            followAt: (response?: number): Transition => {
                if (!(typeof response === "number" && response > 0 && Number.isFinite(response))) return physical(FOLLOW);
                const r = responseOf(FOLLOW) / Math.max(MIN_RESPONSE, response);
                return physical({ stiffness: FOLLOW.stiffness * r * r, damping: FOLLOW.damping * r, mass: FOLLOW.mass });
            },
            exit: reduceMotion ? REDUCED : ({ duration: (EXIT_SECONDS * pace) / speed, ease: [0.4, 0, 1, 1] } as Transition),
        };
    }, [reduceMotion, animationSpeed, motion]);
}
