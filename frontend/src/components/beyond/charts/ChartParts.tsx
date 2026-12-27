"use client";

import { useLayoutEffect, useRef, useState, type CSSProperties } from "react";

import { ownerWindow } from "../dom";
import { cx } from "../utils";
import { markPath } from "./chart";
import { ChartLegendBlank } from "./ChartState";
import type { ChartState } from "./useChartState";
import "./chartParts.css";

// Least space between two labels, and between a point and its panel, in px.
const ROOM = 8;

export type ChartSwatchProps = {
    /** The series' colour, any CSS colour. */
    color: string;
    /** Draws the series' own outline, as in the plot, instead of a square. */
    mark?: number;
    /** A piece of the series' dashed line, in forced colours and inside beyChartDashes. Else a square. */
    dash?: number;
    /** A square that takes the series' own pattern in forced colours, as its bars do. */
    fill?: number;
};

/** A series' colour beside its name. */
export function ChartSwatch({ color, mark, dash, fill }: ChartSwatchProps) {
    if (dash !== undefined || fill !== undefined) {
        const kind = dash !== undefined ? "beyChartDashSwatch" : "beyChartFill";
        return <span className={cx("beyChartSwatch beyChartSwatch--box", kind)} data-dash={dash} data-fill={fill} style={{ "--bey-series": color } as CSSProperties} aria-hidden="true" />;
    }
    return (
        <svg className="beyChartSwatch" viewBox="-1.5 -1.5 3 3" style={{ "--bey-series": color } as CSSProperties} aria-hidden="true" focusable="false">
            {mark === undefined ? <rect x={-1.3} y={-1.3} width={2.6} height={2.6} rx={0.6} /> : <path d={markPath(mark)} />}
        </svg>
    );
}

/** The series' colours and names in a row under the plot. */
export function ChartLegend({ items, className }: { items: (ChartSwatchProps & { name: string })[]; className?: string }) {
    return (
        <ul className={cx("beyChartLegend", className)}>
            {items.map(({ name, ...swatch }, i) => (
                <li key={i} className="beyChartLegend__item">
                    <ChartSwatch {...swatch} />
                    {name}
                </li>
            ))}
        </ul>
    );
}

/** The legend of a chart that takes series. Its row is there before the names are, and stays when they go. */
export function SeriesLegend({ state, items, hidden }: { state: ChartState; items: (ChartSwatchProps & { name: string })[]; hidden: boolean }) {
    if (state.waiting || (state.nothing && !items.length && state.room > 0)) return <ChartLegendBlank waiting={state.waiting} className="beyChartLegend" />;
    return !hidden && items.length > 0 && <ChartLegend items={items} />;
}

export type ChartReadoutProps = {
    /** Where it points, 0 to 100 across the plot. It slides from left aligned at 0 to right aligned at 100, so it stays inside. */
    x: number;
    /** 0 to 100 down the plot. The panel sits above it, or below where a scrolling or clipping box would cut it off. */
    y: number;
    /** Room between that point and the panel, in px. */
    gap?: number;
    /** The heading, such as the point's name. */
    title?: string;
    /** One line per series: its name, its value and its colour. */
    rows: { name: string; value: string; swatch?: ChartSwatchProps; /** A sum, set apart by a line. */ total?: boolean }[];
};

/** The top and bottom of what can be seen around `el`: the window, cut by every box that clips or scrolls. */
function seenAround(el: Element) {
    const page = ownerWindow(el);
    let [top, bottom] = [0, page.innerHeight];
    for (let box = el.parentElement; box; box = box.parentElement) {
        if (page.getComputedStyle(box).overflowY === "visible") continue;
        const rect = box.getBoundingClientRect();
        top = Math.max(top, rect.top);
        bottom = Math.min(bottom, rect.bottom);
    }
    return { top, bottom };
}

/** The panel over the entry being read. Screen readers hear the announcement instead. */
export function ChartReadout({ x, y, gap = 0, title, rows }: ChartReadoutProps) {
    const own = useRef<HTMLSpanElement>(null);
    const [below, setBelow] = useState(false);

    useLayoutEffect(() => {
        const el = own.current;
        const plot = el?.offsetParent?.getBoundingClientRect();
        if (!el || !plot) return;
        const point = plot.top + (y / 100) * plot.height;
        const needs = gap + ROOM + el.offsetHeight;
        const seen = seenAround(el);
        setBelow(point - needs < seen.top && point + needs <= seen.bottom);
    }, [x, y, gap, title, rows.length]);

    return (
        <span ref={own} className="beyChartReadout" data-below={below ? "" : undefined} style={{ "--bey-x": x, "--bey-y": y, "--bey-gap": `${gap}px` } as CSSProperties} aria-hidden="true">
            {title && <span className="beyChartReadout__title">{title}</span>}
            {rows.map((row, i) => (
                <span key={i} className={cx("beyChartReadout__row", row.total && "beyChartReadout__row--total")}>
                    {row.swatch && <ChartSwatch {...row.swatch} />}
                    <span className="beyChartReadout__name">{row.name}</span>
                    <span className="beyChartReadout__value">{row.value}</span>
                </span>
            ))}
        </span>
    );
}

export type ChartAxisProps = {
    /** Beside the plot, or under it. */
    side: "start" | "bottom";
    /** Each label and where it sits, 0 to 100 along the axis from the top or the left. */
    ticks: { at: number; label: string }[];
    className?: string;
};

/** Tick labels beside or under a plot. The start axis is as wide as its longest label, the bottom one leaves out labels that would touch. */
export function ChartAxis({ side, ticks, className }: ChartAxisProps) {
    const own = useRef<HTMLSpanElement>(null);
    const [every, setEvery] = useState(1);
    const labels = ticks.map((t) => t.label).join("\n");

    useLayoutEffect(() => {
        const el = own.current;
        if (side !== "bottom" || !el) return;
        const fit = () => {
            const widest = Math.max(0, ...[...el.querySelectorAll<HTMLElement>(".beyChartAxis__label")].map((l) => l.offsetWidth));
            const step = el.clientWidth / Math.max(1, el.children.length - 1);
            // The last label ends at its tick instead of sitting around it, so it needs half a label more.
            setEvery(step > 0 ? Math.max(1, Math.ceil((widest * 1.5 + ROOM) / step)) : 1);
        };
        const observer = new (ownerWindow(el).ResizeObserver)(fit);
        observer.observe(el);
        fit();
        return () => observer.disconnect();
    }, [side, labels]);

    return (
        <span ref={own} className={cx("beyChartAxis", `beyChartAxis--${side}`, className)} aria-hidden="true">
            {ticks.map(({ at, label }, i) => (
                <span key={i} className="beyChartAxis__tick" data-end={side === "bottom" && at > 96 ? "" : undefined} data-skipped={i % every ? "" : undefined} style={{ "--bey-at": at } as CSSProperties}>
                    <span className="beyChartAxis__label">{label}</span>
                </span>
            ))}
        </span>
    );
}
