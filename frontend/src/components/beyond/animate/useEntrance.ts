"use client";

import { useState } from "react";

import { useBeyondSettings } from "../settings/settings";
import type { Transition } from "./motion";
import { animationOf, AWAY, tuned, type AnimationName, type SpringTuning } from "./presets";
import "./entrance.css";

type Pose = { opacity: number; scale?: number; y?: number; "--bey-enter-x"?: number; "--bey-enter-y"?: number };
type Exit = Pose & { pointerEvents?: "none"; transition?: Transition };

/** What an element that enters and leaves hands to motion. */
export type Entrance = { initial: Pose; animate: Pose; exit: Exit; transition: Transition; "data-bey-enter"?: "" };

/** How far off its place, in travel distances. In this order, entrance.css reads the pair. */
const off = ([x, y]: readonly [number, number]) => ({ "--bey-enter-x": x, "--bey-enter-y": y });
const THERE = off([0, 0]);

/**
 * The props of a motion element that enters and leaves: `own` as it is, or with the look of `animation` and the `spring`
 * it arrives on. Leaving keeps the component's own quick exit, back the way it came.
 */
export function useEntrance(component: string, own: Entrance, animation?: AnimationName, spring?: SpringTuning): Entrance {
    const { animationSpeed } = useBeyondSettings();
    const name = animationOf(animation, component);
    // Once named, always written: a name that changes or goes mid way still ends at rest, from where it stands.
    const [named, setNamed] = useState(false);
    if (name && !named) setNamed(true);

    const { initial, animate, exit } = own;
    const transition = tuned(spring, own.transition, animationSpeed);
    // An exit without a transition of its own would take the given spring.
    const leaving = spring ? { transition: own.transition, ...exit } : exit;
    if (!name && !named) return { initial, animate, exit: leaving, transition };

    // Under reduce motion a family is no spring, and nothing travels or grows.
    const moves = "visualDuration" in transition;
    const away = <P extends Pose>(pose: P): P => ({
        ...pose,
        ...(name && { ...animate, opacity: 0, scale: moves && name === "bloom" ? pose.scale : 1 }),
        ...(name && moves ? off(AWAY[name]) : THERE),
    });
    return { initial: away(initial), animate: { ...animate, scale: 1, ...THERE }, exit: away(leaving), transition, "data-bey-enter": "" };
}
