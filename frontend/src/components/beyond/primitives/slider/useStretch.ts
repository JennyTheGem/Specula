"use client";

import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent, type RefObject } from "react";

import { animate, motionValue } from "../../animate/motion";
import { rubberband, velocityOf, type Sample } from "../../animate/release";
import { useSprings, withBounce } from "../../animate/springs";
import { trackPoint } from "./sliderParts";

type StretchOptions = {
    /** The track, a direct child of the element with the `beySlider` class. */
    track: RefObject<HTMLDivElement | null>;
    /** How far, in px, the track gives. 0 for none. */
    stretch: number;
    /** How much it swings past rest as it springs back. */
    bounce: number;
    vertical: boolean;
    /** The whole pill stretches, not only what the track draws. */
    inset: boolean;
    /** The slider sits in a `beySliderEdit` wrapper. */
    edit?: boolean;
};

/** How far `pos` lies past either end of a track `length` px long: below 0 past the start, 0 inside. */
export const pastEnd = (pos: number, length: number) => (pos < 0 ? pos : pos > length ? pos - length : 0);

/**
 * The give both sliders have when a drag pulls past an end: the track stretches 1:1 with the pointer, less the
 * further it goes, and springs back at the speed it was let go. The value never leaves the end.
 */
export function useStretch({ track, stretch, bounce, vertical, inset, edit = false }: StretchOptions) {
    const springs = useSprings();
    // How far a drag past an end stretches the track in px, which end (1 max, -1 min), and the length it stretches.
    const [pull] = useState(() => motionValue(0));
    const side = useRef(1);
    const span = useRef(1);
    const samples = useRef<Sample[]>([]);

    // The scale along the track. Below 1 only while the spring back overshoots.
    const bandScale = () => 1 + (pull.get() * side.current) / span.current;

    // inset stretches the whole pill, the others only what the track draws, anchored at the far end.
    // What sits past the stretching end (the value, the icon) is pushed along by as much, so it is never covered.
    useLayoutEffect(() => {
        const root = track.current?.parentElement;
        if (!root) return;
        // Written where the typed value field sees them too.
        const host = root.parentElement?.classList.contains("beySliderEdit") ? root.parentElement : root;
        const write = (v: number) => {
            const end = side.current > 0 ? "--bey-slider-push-max" : "--bey-slider-push-min";
            for (const name of ["--bey-slider-band", "--bey-slider-anchor", "--bey-slider-push-max", "--bey-slider-push-min"]) {
                if (v === 0 || name !== end) host.style.removeProperty(name);
            }
            if (v === 0) return;
            host.style.setProperty("--bey-slider-band", String(Math.round(bandScale() * 10000) / 10000));
            host.style.setProperty("--bey-slider-anchor", vertical ? (side.current > 0 ? "bottom" : "top") : side.current > 0 ? "left" : "right");
            host.style.setProperty(end, `${Math.round(v * side.current * 100) / 100}px`);
        };
        write(pull.get());
        return pull.on("change", write);
        // bandScale reads refs only. edit wraps the slider in a new host, so it subscribes again.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pull, vertical, edit]);

    useEffect(() => () => pull.stop(), [pull]);

    /** The point unscaled: a stretched inset pill scales the track the pointer is measured on. */
    const pointOf = (e: PointerEvent<HTMLDivElement>) => {
        const point = trackPoint(e, vertical);
        const k = inset ? bandScale() : 1;
        return k === 1 ? point : { ...point, pos: point.pos / k, length: point.length / k };
    };

    /** A new press: its speed is counted from here. */
    const press = () => {
        samples.current = [];
    };

    /** `over` px past an end, 0 inside. Always 1:1, never a spring. */
    const pullTo = (over: number, length: number, t: number) => {
        const shown = stretch > 0 && !springs.reduceMotion ? Math.sign(over) * rubberband(Math.abs(over), stretch) : 0;
        samples.current.push({ x: shown, t });
        if (samples.current.length > 8) samples.current.shift();
        // Inside the range a spring back still running from the last drag plays out.
        if (shown === 0 && pull.isAnimating()) return;
        if (shown !== 0) {
            // Measured before the side changes, as the scale on screen still has the old one.
            span.current = Math.max(1, inset ? (track.current?.parentElement?.getBoundingClientRect().width ?? 0) / bandScale() : length);
            side.current = Math.sign(shown);
        }
        if (pull.get() !== shown) pull.jump(shown);
    };

    /** Let go stretched: it springs back at the speed it was let go. `t` is the release, so a pause before it reads as still. */
    const letGo = (t?: number) => {
        if (t !== undefined && samples.current.length) samples.current.push({ x: pull.get(), t });
        const v = velocityOf(samples.current);
        samples.current = [];
        if (pull.get() !== 0 && !pull.isAnimating()) animate(pull, 0, { ...withBounce(springs.snap, bounce), velocity: v });
    };

    return { pointOf, press, pullTo, letGo };
}
