"use client";

import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from "react";

import { AnimatePresence, motion, useIsPresent } from "../animate/motion";
import { useSprings } from "../animate/springs";
import { activeElement } from "../dom";
import Skeleton from "../primitives/skeleton/Skeleton";
import { cx } from "../utils";
import { saysSomething, type ChartState } from "./useChartState";
import "./chartState.css";

const FADE = { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 } };

export type ChartPlaceholderProps = {
    /** Shown while true. */
    waiting: boolean;
    /** The chart's shape as a CSS mask, from `maskOf`. */
    shape?: string;
    className?: string;
    style?: CSSProperties;
    /** Drawn instead of a shape, when the shape follows the chart's own rows. */
    children?: ReactNode;
};

/** Stands in for the plot until the first data. Goes in a positioned box as large as the plot. */
export function ChartPlaceholder({ waiting, shape, className, style, children }: ChartPlaceholderProps) {
    const springs = useSprings();
    return (
        <AnimatePresence initial={false}>
            {waiting && (
                <motion.span key="wait" className={cx("beyChartPlaceholder", className)} aria-hidden="true" {...FADE} transition={springs.chart}>
                    {shape && <Skeleton className="beyChartPlaceholder__shape" style={{ maskImage: shape, ...style }} />}
                    {children}
                </motion.span>
            )}
        </AnimatePresence>
    );
}

function Empty({ children }: { children: ReactNode }) {
    const own = useRef<HTMLDivElement>(null);
    const present = useIsPresent();
    const springs = useSprings();
    useLayoutEffect(() => {
        // A button in it that asked for the data leaves with it: its focus goes to the chart.
        const chart = own.current?.closest<HTMLElement>(".beyChart");
        if (present || !chart || !own.current?.contains(activeElement(own.current))) return;
        if (!chart.hasAttribute("tabindex")) chart.tabIndex = -1;
        chart.focus({ preventScroll: true });
    }, [present]);
    return (
        <motion.div ref={own} className="beyChartEmpty" inert={!present || undefined} {...FADE} transition={springs.chart}>
            <div className="beyChartEmpty__content" data-words={typeof children === "string" ? "" : undefined}>{children}</div>
        </motion.div>
    );
}

/** What a chart says when there is nothing to draw. Beside the plot, never in it: a plot is an image, or hidden from screen readers. */
export function ChartEmpty({ nothing, children }: { nothing: boolean; children: ReactNode }) {
    return (
        <AnimatePresence initial={false}>
            {nothing && saysSomething(children) && <Empty key="empty">{children}</Empty>}
        </AnimatePresence>
    );
}

/** One bar where a legend will be. Not `waiting`, it only keeps the row. */
export function ChartLegendBlank({ waiting, className }: { waiting: boolean; className: string }) {
    return (
        <div className={className} style={waiting ? undefined : { visibility: "hidden" }} aria-hidden="true">
            <Skeleton shape="text" className="beyChartBlank" />
        </div>
    );
}

/** What screen readers find in a chart while it loads. Never inside its image. */
export function ChartLoading({ state, label }: { state: ChartState; label: string }) {
    return state.loading && <span className="sr-only">{label}</span>;
}

export type ChartStateViewProps = Omit<ChartPlaceholderProps, "waiting"> & {
    /** Whether the chart waits for data or has none. */
    state: ChartState;
    /** Shown when there is nothing to draw. */
    empty: ReactNode;
    /** Left out where the chart renders `ChartLoading` itself, since this goes with the plot. */
    loadingLabel?: string;
};

/** The placeholder, the empty words and what screen readers hear while it loads. */
export function ChartStateView({ state, empty, loadingLabel, ...placeholder }: ChartStateViewProps) {
    return (
        <>
            <ChartPlaceholder waiting={state.waiting && Boolean(placeholder.shape)} {...placeholder} />
            <ChartEmpty nothing={state.nothing}>{empty}</ChartEmpty>
            {loadingLabel !== undefined && <ChartLoading state={state} label={loadingLabel} />}
        </>
    );
}
