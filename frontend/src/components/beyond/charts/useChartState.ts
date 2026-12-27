"use client";

import { useLayoutEffect, useState, type ReactNode, type RefObject } from "react";

/** The props every chart takes for having no data, or not yet. */
export type ChartStateProps = {
    /** The data is on its way. Until the first of it is there a placeholder stands in, and data already drawn stays, a little quieter. */
    loading?: boolean;
    /** Shown in the middle when there is nothing to draw: words, or any node such as a button. Null for nothing. */
    empty?: ReactNode;
    /** What screen readers hear while it loads. */
    loadingLabel?: string;
};

export type ChartStateOptions = {
    loading?: boolean;
    /** There is something to draw. */
    filled: boolean;
    /** How many entries need room, in a chart whose size follows them. */
    count?: number;
    /** Room for this many while they are not known yet, and for the empty words. */
    room?: number;
    empty?: ReactNode;
    drawIn: boolean;
    /** It has been in view, so it may draw itself in. */
    seen: boolean;
};

export type ChartState = {
    loading: boolean;
    /** Loading with nothing to draw yet: the placeholder shows. */
    waiting: boolean;
    /** Nothing to draw, and nothing on its way. */
    nothing: boolean;
    /** Entries to make room for: the ones there are, else the ones there were last, so the box keeps its size. */
    room: number;
    drawn: "shown" | "hidden" | undefined;
    /** For the root, beside the class `beyChart`. */
    root: { "aria-busy": true | undefined; "data-loading": "wait" | "refresh" | undefined; "data-state": "shown" | "hidden" | undefined };
};

/** Whether `empty` puts anything on screen. */
export const saysSomething = (empty: ReactNode) => empty !== null && empty !== undefined && empty !== false && empty !== "";

/** Whether a chart waits, has nothing or has data, and when it draws itself in. */
export function useChartState(own: RefObject<HTMLElement | null>, { loading = false, filled, count = 0, room = 0, empty, drawIn, seen }: ChartStateOptions): ChartState {
    const waiting = loading && !filled;
    const [last, setLast] = useState(count);
    if (count && count !== last) setLast(count);
    const asks = waiting || (!filled && saysSomething(empty));
    const [asked, setAsked] = useState(asks);
    if (asks && !asked) setAsked(true);
    const known = count || last || (asked ? room : 0);

    // The first data after a wait is hidden for one commit, so there is something to draw in from.
    const [held, setHeld] = useState(waiting);
    if (waiting && !held) setHeld(true);
    useLayoutEffect(() => {
        if (!held || waiting) return;
        // Makes the browser take the hidden look as the start. Nothing is painted in between.
        void own.current?.offsetWidth;
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setHeld(false);
    }, [held, waiting, own]);

    const drawn = drawIn ? (seen && !waiting && !(held && filled) ? "shown" : "hidden") : undefined;
    return {
        loading,
        waiting,
        nothing: !loading && !filled,
        room: known,
        drawn,
        root: { "aria-busy": loading || undefined, "data-loading": loading ? (filled ? "refresh" : "wait") : undefined, "data-state": drawn },
    };
}
