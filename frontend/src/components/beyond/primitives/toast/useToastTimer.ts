"use client";

import { useEffect, useRef, type RefObject } from "react";

import { useIdle } from "../../timing/useIdle";
import { toast, type ToastEntry } from "./toastQueue";

// The least a toast stays, in ms, once someone is back from being away: enough to notice and read it.
const READ = 3000;

/** Dismisses the toast on screen after `duration` ms, not counting the time it is paused or, with `idleAfter`, nobody is there, in the window `near` is in. */
export function useToastTimer(active: ToastEntry | undefined, duration: number, paused: boolean, idleAfter: number, near: RefObject<Node | null>) {
    const idle = useIdle(idleAfter, { disabled: !(idleAfter > 0), near });
    const held = paused || idle;
    const left = useRef<{ entry: ToastEntry | null; ms: number }>({ entry: null, ms: 0 });

    useEffect(() => {
        // setTimeout fires at once for Infinity, so that stays like 0.
        if (!active || duration <= 0 || !Number.isFinite(duration)) return;
        // A toast back from the queue, or updated, gets its full time again.
        if (left.current.entry !== active) left.current = { entry: active, ms: duration };
        if (idle) left.current.ms = Math.max(left.current.ms, READ);
        if (held) return;
        const started = Date.now();
        const timer = setTimeout(() => toast.dismiss(active.id), Math.min(left.current.ms, 2 ** 31 - 1));
        return () => {
            clearTimeout(timer);
            left.current.ms -= Date.now() - started;
        };
    }, [active, duration, held, idle]);
}
