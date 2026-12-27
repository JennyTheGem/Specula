"use client";

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

import { ownerWindow } from "../dom";
import { useStableHandler } from "../hooks";
import { isHidden } from "./loopGate";
import { animate, motionValue } from "./motion";
import { useSprings, withBounce } from "./springs";

type GlideOptions = {
    /** Any element of the component, for its window. */
    near: RefObject<HTMLElement | null>;
    /** Seconds a glide takes to catch up. 0: every place is drawn at once. */
    response: number;
    /** Writes the drawn places to the elements. Render the targets themselves: that is what a server sends, and what stays at rest. */
    draw: (places: number[]) => void;
    /** The place that is an angle in degrees, so it goes round the short way. The others stay in 0 to 100. */
    angle?: number;
    /** Keeps places apart from each other, such as two thumbs that must not cross. */
    fit?: (places: number[]) => number[];
};

// Ends a glide well under a pixel from its target, on a wide track too.
const LAND = { restDelta: 0.02, restSpeed: 0.5 };

// The most time a new target makes up for, in ms: past a long pause it would leap.
const CATCH_UP = 40;

/** A glide under way: the rest and the speed it began with, and its clock. */
type Run = { from: number; speed: number; clock: { time: number } };

const same = (a: number[] | null, b: number[]) => a !== null && a.every((n, i) => n === b[i]);
const shortWay = (deg: number) => ((((deg + 180) % 360) + 360) % 360) - 180;

/**
 * Draws places (percent) that glide to a new target from where they are on screen, keeping their speed, while the
 * component renders the target at once. Each has its own spring. What springs is only the rest still missing, so a
 * drag moves the target 1:1 and a glide that was under way runs out beneath it. A pointer that comes back to a thumb
 * still on its way picks it up where it is. Nothing renders per frame.
 */
export function useGlideTo(target: number[], { near, response, draw, angle, fit }: GlideOptions) {
    const springs = useSprings();
    const still = springs.reduceMotion || !(response > 0);
    // Physical, so a retarget keeps the speed, and critically damped.
    const spring = { ...withBounce(springs.followAt(response), 0), ...LAND };
    const { stiffness = 1, mass = 1 } = spring as { stiffness?: number; mass?: number };
    const pace = Math.sqrt(stiffness / mass);
    const [rests] = useState(() => target.map(() => motionValue(0)));
    const drawnFor = useRef(target);
    const awake = useRef(false);
    // When a glide last drew, and the speed of each right then.
    const drew = useRef(0);
    const speeds = useRef<number[]>([]);
    const starting = useRef(false);
    const runs = useRef<Run[]>([]);
    const held = useRef(false);
    // What the last drag move sent, so one that lands after the release is not taken for a jump.
    const sent = useRef<number[] | null>(null);

    /** Where each is drawn right now. */
    const places = () => {
        const all = drawnFor.current.map((t, i) => (i === angle ? t + rests[i].get() : Math.min(100, Math.max(0, t + rests[i].get()))));
        return fit ? fit(all) : all;
    };
    const paint = useStableHandler(() => draw(places()));

    // Worked out from the spring, so it is right at any frame rate.
    const speedOf = useStableHandler(({ from, speed, clock: { time } }: Run) => {
        const b = speed + pace * from;
        return (b - pace * (from + b * time)) * Math.exp(-pace * time);
    });
    const start = (i: number, from: number, speed: number, delay = 0) => {
        starting.current = true;
        rests[i].jump(from);
        starting.current = false;
        speeds.current[i] = speed;
        runs.current[i] = { from, speed, clock: animate(rests[i], 0, { ...spring, velocity: speed, delay }) };
    };

    useLayoutEffect(() => {
        const offs = rests.map((rest, i) =>
            rest.on("change", () => {
                // Only a frame counts, not a place a new target starts from.
                if (starting.current) return;
                drew.current = performance.now();
                if (runs.current[i]) speeds.current[i] = speedOf(runs.current[i]);
                paint();
            }),
        );
        return () => {
            rests.forEach((rest) => rest.jump(0));
            offs.forEach((off) => off());
        };
    }, [rests, paint, speedOf]);

    const key = target.join(" ");
    useLayoutEffect(() => {
        const from = places();
        const old = drawnFor.current;
        const follow = held.current || same(sent.current, target);
        if (!held.current) sent.current = null;
        drawnFor.current = target;
        const since = Math.min(CATCH_UP, performance.now() - drew.current) / 1000;
        rests.forEach((rest, i) => {
            const gap = i === angle ? shortWay(from[i] - target[i]) : from[i] - target[i];
            // Motion takes its frames from the main page, also for a popout, so none come while that one is hidden. And no way to a value that is no number.
            if (still || !awake.current || isHidden() || !Number.isFinite(gap)) return rest.jump(0);
            if (target[i] === old[i]) return;
            const left = rest.get();
            // Stopped at an end of the track, it has no speed left to keep.
            const speed = rest.isAnimating() && from[i] === old[i] + left ? (speeds.current[i] ?? 0) : 0;
            // What is drawn is from the last frame. Counted from there, a held key never makes it wait.
            const delay = rest.isAnimating() ? -since : 0;
            if (!follow) return start(i, gap, speed, delay);
            // A pointer on its way back meets the thumb and takes it along, and never pushes it further back.
            if (gap * left <= 0 && Math.abs(gap) < 90) return rest.jump(0);
            const most = pace * Math.abs(gap);
            if (Math.abs(gap) < Math.abs(left)) start(i, gap, Math.max(-most, Math.min(most, speed)), delay);
        });
        // The render has just drawn the targets.
        if (rests.some((rest) => rest.get() !== 0)) paint();
        // The key stands for target, the rest is read as it is when the target moves.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key, still]);

    // A value that arrives before the first frame, like a saved one after hydration, is where it starts.
    useEffect(() => {
        if (still) return;
        const view = ownerWindow(near.current);
        const frame = view.requestAnimationFrame(() => {
            awake.current = true;
        });
        return () => {
            view.cancelAnimationFrame(frame);
            awake.current = false;
        };
    }, [near, still]);

    return {
        places,
        /** A drag move sends this target: it is drawn 1:1. */
        follow: (next: number[]) => {
            held.current = true;
            sent.current = next;
        },
        /** No drag any more: the next change glides. */
        letGo: () => {
            held.current = false;
        },
        /** Caught on its way: it stops under the pointer. */
        grip: (i: number) => {
            if (!still) start(i, rests[i].get(), 0);
        },
    };
}
