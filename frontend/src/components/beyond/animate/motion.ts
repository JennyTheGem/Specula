"use client";

// The single import point for the animation engine. Everything else in the
// library imports motion from here, never from "motion/react" directly, so the
// engine stays swappable. It exports `motion`, not `m`: `m` only animates
// inside LazyMotion, and components have to work without BeyondProvider.
import { frameData, frameSteps, visualElementStore, type MotionValue } from "motion/react";

import { ownerDocument } from "../dom";

export { motion, MotionConfig, LayoutGroup, AnimatePresence, useIsPresent, useVelocity, useSpring, animate, motionValue } from "motion/react";
export { useInView } from "./useInView";
export { useScroll } from "./useScroll";
export type { Transition, MotionValue, UseScrollOptions, PanInfo } from "motion/react";

/**
 * Settles when `run`, animating `value`, finishes (true) or is stopped, jumped or replaced (false).
 * An animation's own promise never settles once stopped, so awaiting it alone can hang forever.
 * An element animation has no value to watch: only the next animation on that element stops it,
 * so the caller's own run counter has to cover that case.
 */
export function ended(run: { finished: Promise<unknown> }, value?: MotionValue): Promise<boolean> {
    return new Promise((resolve) => {
        const off = value?.on("animationCancel", () => {
            off?.();
            resolve(false);
        });
        void run.finished.then(() => {
            off?.();
            resolve(true);
        });
    });
}

const STEPS = ["setup", "read", "resolveKeyframes", "preUpdate", "update", "preRender", "render", "postRender"] as const;

/**
 * Keeps springs going in `view`, a plain window still in sight, while the page is hidden: the engine takes its frames
 * from the page, which gets none then. Returns the undo. The frame the engine asked the page for stays asked for, so
 * it goes on by itself once the page is back. Not for a window that stays on top, a page keeps its frames beside one.
 */
export function lendFrames(view: Window): () => void {
    const page = ownerDocument();
    let frame = 0;
    // reduce-motion: runs what the components started, which follows the setting already
    const step = () => {
        frame = 0;
        if (!page.hidden) return;
        const now = performance.now();
        frameData.delta = Math.min(Math.max(now - frameData.timestamp, 1), 40);
        frameData.timestamp = now;
        frameData.isProcessing = true;
        for (const name of STEPS) frameSteps[name].process(frameData);
        frameData.isProcessing = false;
        frame = view.requestAnimationFrame(step);
    };
    const start = () => {
        if (page.hidden && !frame) frame = view.requestAnimationFrame(step);
    };
    page.addEventListener("visibilitychange", start);
    start();
    return () => {
        page.removeEventListener("visibilitychange", start);
        view.cancelAnimationFrame(frame);
    };
}

/** Before an element is mounted again in another place: it goes on as it stands there, and does not play its entrance again. */
export function keepPose(el: Element) {
    const node = visualElementStore.get(el) as unknown as { hasBeenMounted: boolean } | undefined;
    if (node) node.hasBeenMounted = false;
}
