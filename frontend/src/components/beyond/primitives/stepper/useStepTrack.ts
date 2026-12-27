"use client";

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";

import { animate, ended, motionValue } from "../../animate/motion";
import { heading } from "../../animate/release";
import { useSprings } from "../../animate/springs";
import { activeElement, eventTarget, parentOf, selectionOf } from "../../dom";
import { attachSwipe, band, unband, type Reach } from "../../gesture/swipe";
import { useStableHandler } from "../../utils";

// How far a slow pull has to come to move a step, in px, unless a third of the panel is less.
const COMMIT_MAX = 160;
// Seconds over which the speed of a resisted pull is read.
const DT = 0.001;

// A press here belongs to the control: a caret, a thumb, a chip that is dragged.
const OWN_DRAG =
    '.beyInput, input:not([type="checkbox"], [type="radio"], [type="button"], [type="submit"], [type="reset"]), textarea, select, audio, video, [contenteditable]:not([contenteditable="false"]), [role="slider"], [role="switch"], [role="scrollbar"], [draggable="true"], [data-no-drag]';

/** Whether a press on `from` may swipe `box`: not on a field, on something that moves sideways itself, or while text is selected. */
function maySwipe(from: Element | null, box: HTMLElement): boolean {
    for (let el = from; el && el !== box; el = parentOf(el)) {
        if (el.matches(OWN_DRAG)) return false;
        const css = getComputedStyle(el);
        // A child that keeps sideways touches for itself says so with its touch-action.
        if (/^(?:none|pan-y)/.test(css.touchAction) || (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(css.overflowX))) return false;
    }
    const picked = selectionOf(box);
    return !picked || picked.isCollapsed || !box.contains(picked.anchorNode);
}

export type StepTrackOptions = {
    on: boolean;
    /** Px of pull that move a step. */
    threshold?: number;
    /** Takes the swipe. */
    body: RefObject<HTMLElement | null>;
    /** Holds the panels, and cuts them off while they slide. */
    stage: RefObject<HTMLElement | null>;
    /** The Stepper, whose line follows. */
    rail: RefObject<HTMLElement | null>;
    /** The shown panel. */
    index: number;
    count: number;
    panelAt: (index: number) => HTMLElement | null | undefined;
    /** Whether the line after this step is lit once the wizard is past it. */
    lit: (index: number) => boolean;
    /** False leaves every press alone. */
    canStart: boolean;
    canBack: boolean;
    canNext: boolean;
    onGo: (way: 1 | -1) => void;
};

/**
 * Lays the wizard's panels side by side while one moves: under a swipe 1:1, after a step on a spring from the live
 * position and speed. `at` is how far the shown panel is from its place, in panels, toward the inline end.
 */
export function useStepTrack({ on, threshold, body, stage, rail, index, count, panelAt, lit, canStart, canBack, canNext, onGo }: StepTrackOptions) {
    const springs = useSprings();
    const [at] = useState(() => motionValue(0));
    const live = useRef({
        sliding: false,
        dragging: false,
        /** Pulled by hand, so the line ahead fills before the step has passed. */
        pulled: false,
        /** Off on a jump over several steps. */
        follow: true,
        side: 1,
        runs: 0,
        /** The release speed of a swipe that moves on, until its first frame. */
        fling: null as number | null,
        line: null as HTMLElement | null,
    });
    const reattach = useRef(() => {});

    const setLine = (line: HTMLElement | null, fill = 0) => {
        const s = live.current;
        if (s.line && s.line !== line) {
            s.line.style.removeProperty("--bey-stepper-fill");
            s.line.removeAttribute("data-live");
        }
        s.line = line;
        line?.style.setProperty("--bey-stepper-fill", String(fill));
        line?.setAttribute("data-live", "");
    };

    const paint = useStableHandler(() => {
        const s = live.current;
        const box = stage.current;
        if (!s.sliding || !box) return;
        const off = at.get();
        const place = index - off;
        for (let i = 0; i < count; i++) {
            const panel = panelAt(i);
            if (!panel) continue;
            const from = i - place;
            const near = i === index || Math.abs(from) < 1;
            panel.toggleAttribute("data-beside", near && i !== index);
            panel.style.transform = near ? `translateX(calc(${from * s.side} * (100% + 2 * var(--bey-wizard-bleed))))` : "";
        }
        // The box goes from one panel's height to the other's as they pass.
        const low = Math.floor(place);
        // Read on every frame, before the write below, so content that grows in mid slide is not cut off.
        const heightAt = (i: number) => panelAt(i)?.offsetHeight;
        const a = heightAt(low) ?? heightAt(low + 1) ?? 0;
        const b = heightAt(low + 1) ?? a;
        box.style.setProperty("height", `${a + (b - a) * (place - low)}px`);

        const shown = s.follow && Math.abs(off) < 1 && (low === index ? s.pulled || lit(low) : lit(low));
        setLine(shown ? ((rail.current?.querySelector(".beyStepper__list")?.children[low] as HTMLElement | undefined) ?? null) : null, place - low);
    });

    const settle = useStableHandler(() => {
        const s = live.current;
        s.runs++;
        s.sliding = s.pulled = false;
        s.follow = true;
        s.fling = null;
        at.jump(0);
        setLine(null);
        const box = stage.current;
        if (!box) return;
        box.removeAttribute("data-sliding");
        box.style.removeProperty("height");
        for (let i = 0; i < count; i++) {
            const panel = panelAt(i);
            panel?.removeAttribute("data-beside");
            if (panel) panel.style.transform = "";
        }
    });

    const begin = () => {
        const s = live.current;
        const box = stage.current;
        if (s.sliding || !box) return;
        s.sliding = true;
        s.side = getComputedStyle(box).direction === "rtl" ? -1 : 1;
        box.setAttribute("data-sliding", "");
    };

    const glide = (velocity: number) => {
        // Reduce motion: no travel, the wizard fades the next panel in.
        if (springs.reduceMotion) return settle();
        const run = ++live.current.runs;
        void ended(animate(at, 0, { ...springs.release, velocity }), at).then((done) => {
            if (done && run === live.current.runs) settle();
        });
    };

    /** The shown panel changed by `by` steps: slide there from where the last one is on screen. */
    const slide = useStableHandler((by: number) => {
        const s = live.current;
        // A step taken by a key or a button ends a drag that still runs.
        if (s.dragging) reattach.current();
        begin();
        const velocity = s.fling ?? at.getVelocity();
        s.pulled = false;
        s.follow = Math.abs(by) === 1;
        at.jump(at.get() + by);
        paint();
        glide(velocity);
    });

    const grip = useStableHandler((from: Element | null, el: HTMLElement) => canStart && maySwipe(from, el));
    // A press on Next takes focus out of a field, which commits what was typed. A swipe has to do that itself.
    const leaveField = useStableHandler(() => {
        const panel = panelAt(index);
        const el = activeElement(panel);
        if (panel && el !== panel && panel.contains(el)) panel.focus({ preventScroll: true });
    });
    const reachNow = useStableHandler((step: number): Reach => ({
        leading: canBack,
        // The next panel comes along once it is mounted. Before that the pull only gives.
        trailing: canNext && Boolean(panelAt(index + 1)),
        threshold: step,
        width: step,
        held: at.get() * step,
    }));
    const release = useStableHandler((offset: number, velocity: number | null, r: Reach) => {
        const s = live.current;
        s.dragging = false;
        // Reduce motion ended the slide under the finger: the next drag starts from rest.
        if (!s.sliding) return at.jump(0);
        const speed = velocity ?? 0;
        const travel = unband(offset, r);
        const rest = heading(travel, speed);
        const commit = threshold !== undefined && threshold > 0 ? threshold : Math.min(COMMIT_MAX, r.width / 3);
        const way = velocity === null ? 0 : canBack && rest >= commit ? -1 : canNext && rest <= -commit ? 1 : 0;
        // Home first, which is also where a slow check holds it. A step that is free to go takes over before the next frame.
        const shown = (band(travel + speed * DT, r) - offset) / DT;
        s.fling = way ? speed / r.width : null;
        glide((way ? speed : shown) / r.width);
        if (way) onGo(way);
    });
    const glideHome = useStableHandler(() => {
        live.current.dragging = false;
        if (live.current.sliding) glide(0);
        else at.jump(0);
    });

    useEffect(() => at.on("change", () => {
        live.current.fling = null;
        paint();
    }), [at, paint]);

    // Also when reduce motion flips mid slide. Before too: by the time of the cleanup the panels' refs are empty.
    useLayoutEffect(() => {
        settle();
        return settle;
    }, [on, springs.reduceMotion, settle]);

    useEffect(() => {
        const el = body.current;
        if (!on || !el) return;
        const s = live.current;
        let from: Element | null = null;
        let r: Reach = reachNow(1);
        const press = (e: PointerEvent) => { from = eventTarget(e); };
        const attach = () => {
            let ready = false;
            const detach = attachSwipe(el, {
                reach: () => {
                    if (!ready) return r;
                    leaveField();
                    begin();
                    return (r = reachNow(stage.current?.clientWidth || 1));
                },
                canStart: () => grip(from, el),
                current: () => at.get() * r.width,
                onCatch: () => at.stop(),
                onMove: (offset) => {
                    s.dragging = s.pulled = true;
                    // set, not jump, so what follows inherits the pointer's speed.
                    at.set(offset / r.width);
                },
                onEnd: (offset, velocity) => (velocity === null ? glideHome() : release(offset, velocity, r)),
            });
            ready = true;
            return detach;
        };
        el.addEventListener("pointerdown", press, true);
        let detach = attach();
        reattach.current = () => {
            detach();
            detach = attach();
        };
        return () => {
            el.removeEventListener("pointerdown", press, true);
            detach();
            reattach.current = () => {};
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- every callback reads the newest props through a stable handler
    }, [on, at]);

    return slide;
}
