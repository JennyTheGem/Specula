"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type ComponentProps, type CSSProperties, type KeyboardEvent, type PointerEvent, type RefObject } from "react";

import { useSeen } from "../../animate/useSeen";
import { useMorph } from "../../animate/useMorph";
import { useSprings } from "../../animate/springs";
import { ownerDocument, ownerWindow, startedIn } from "../../dom";
import { useNumberText } from "../../settings/locale";
import { announce } from "../../state/announce";
import { cx, stableKeys, useMergedRef } from "../../utils";
import { chartColor, seriesLength, spokenRows, stackSpans, type ChartSeries } from "../../charts/chart";
import { ChartReadout, SeriesLegend } from "../../charts/ChartParts";
import { ChartLoading, ChartStateView } from "../../charts/ChartState";
import ChartTable from "../../charts/ChartTable";
import { maskOf, reachOf } from "../../charts/shapes";
import { useChartState, type ChartStateProps } from "../../charts/useChartState";
import { useSelect } from "../../charts/useSelect";
import Skeleton from "../skeleton/Skeleton";
import "./barChart.css";

/** One set of bars: `{ name, data, color? }`. */
export type BarSeries = ChartSeries;

export type BarChartProps = ({
    /** One value per bar, in order. Negative values hang below the zero line. None draws the zero line, the guides and empty.
     *  Give this or series. */
    data: number[];
    series?: never;
} | {
    /** Several values per category, in place of data: one entry per series, its data in the order of labels. A shorter series
     *  has no bar in the categories past its end. color is any CSS colour and defaults to the chart colours, in order. */
    series: BarSeries[];
    data?: never;
}) & {
    /** Grouped draws a category's bars side by side. Stacked adds them up, negative values downwards from the zero line.
     *  With series only. */
    stack?: "grouped" | "stacked";
    /** A row of each series' colour and name under the plot. With series only. */
    legend?: boolean;
    /** The sum row of the readout and the announcement when two or more series stack. */
    totalLabel?: string;
    /** What stands in the table where a series has no value. With series only. */
    noValueLabel?: string;
    /** What each bar is called, such as its month. Drawn under the bars, or beside the rows, and read out with each value. */
    labels?: string[];
    /** Draws the labels. Off, they are still read out. Many of them under thin bars are left out in even steps, a few long ones
     *  are cut. The readout has every name in full. */
    showLabels?: boolean;
    /** Writes each value in a column after the bars: with stacked series the total, with grouped ones each value beside its bar.
     *  Horizontal only: upright, a value is read by pointer or arrow keys. */
    showValues?: boolean;
    /** Horizontal lays the bars out as rows growing to the right, with room for long labels. */
    orientation?: "vertical" | "horizontal";
    /** The bottom of the scale. Defaults to the lowest value, or 0 if that is lower. */
    min?: number;
    /** The top of the scale. Defaults to the highest value, or 0 if that is higher. */
    max?: number;
    /** Values that get a dashed line across, such as a target. A guide outside the scale is left out. */
    guides?: number[];
    /** Any CSS colour per bar, in the order of data. One left out keeps the chart's own. For data or a single series only:
     *  several series are coloured by series. */
    colors?: (string | undefined)[];
    /** What the chart shows, in a sentence. Its accessible name. */
    label: string;
    /** Grows the bars from the zero line the first time it scrolls into view, one a beat after the last. */
    growIn?: boolean;
    /** New data moves each bar there on a spring, from wherever it is right now. Turn it off when a control drives the data live. */
    animate?: boolean;
    /** Pointer and arrow keys read each bar. Off, it is a plain image and takes no tab stop. */
    interactive?: boolean;
    /** Click, tap, Enter or Space on a bar or category, given its place in data. A drag that reads several does not pick one. The names in the
     *  values table become buttons too. */
    onSelect?: (index: number) => void;
    /** How many bars the placeholder draws, and rows get room for, before there is data. Defaults to one per label. */
    loadingCount?: number;
    /** How a value reads, on screen and to screen readers. */
    formatValue?: (value: number) => string;
    /** The description screen readers hear. Defaults to the count and the extremes. */
    summary?: string;
    /** Added to the description when it is interactive. With onSelect it also names Enter. */
    keyHint?: string;
    /** Shows the values as a table in the chart's box instead of the bars, so anyone can read them exactly. The box keeps its size
     *  and the rows scroll inside it. */
    showTable?: boolean;
    /** The table's header over the bar names. */
    nameHeader?: string;
    /** The table's header over the values. */
    valueHeader?: string;
} & ChartStateProps & Omit<ComponentProps<"div">, "children" | "role" | "onSelect">;

const SIZE = 100;

// Up to this many labels are cut where they do not fit. More of them would all be cut, so some are left out instead.
const FEW = 7;
// Room between two labels, in px.
const ROOM = 8;
// The most room one gets, in em. The stylesheet has the same limit.
const WIDEST = 8;

const DECIMALS = { maximumFractionDigits: 2 };

const isCut = (el: Element) => el.scrollWidth > el.clientWidth;

/** Bars of uneven height, or rows of uneven length, in the slots the real ones will take. */
const barsMask = (count: number, horizontal: boolean) => maskOf(Array.from({ length: count }, (_, i) => {
    const [slot, reach] = [SIZE / count, reachOf(i)];
    // Each runs on past the zero line, so only the far end is round.
    return horizontal
        ? `<rect x="-10%" y="${(i + 0.14) * slot}%" width="${reach + 10}%" height="${0.72 * slot}%" rx="4"/>`
        : `<rect x="${(i + 0.5) * slot}%" y="${SIZE - reach}%" width="${0.72 * slot}%" height="${reach + 10}%" rx="4" style="width:min(${0.72 * slot}%,48px);transform-box:fill-box;transform:translateX(-50%)"/>`;
}).join(""));

/** Every how many labels fit under upright bars without touching. 1 draws them all. */
function useLabelStep(row: RefObject<HTMLElement | null>, on: boolean, labels: string) {
    const [every, setEvery] = useState(1);
    useLayoutEffect(() => {
        const el = row.current;
        if (!on || !el) return;
        const fit = () => {
            const texts = [...el.querySelectorAll<HTMLElement>(".beyBarChart__text")];
            const widest = Math.max(0, ...texts.map((l) => l.offsetWidth));
            const most = texts.length ? WIDEST * parseFloat(ownerWindow(el).getComputedStyle(texts[0]).fontSize) || Infinity : 0;
            const slot = el.clientWidth / Math.max(1, el.children.length);
            // The first and the last start and end at their bar instead of sitting around it, so they need half a label more.
            setEvery(slot > 0 && widest + ROOM / 2 > slot ? Math.ceil((Math.min(widest, most) * 1.5 + ROOM) / slot) : 1);
        };
        const observer = new (ownerWindow(el).ResizeObserver)(fit);
        observer.observe(el);
        fit();
        return () => observer.disconnect();
    }, [row, on, labels]);
    return on ? every : 1;
}

function describe(data: number[], name: (i: number) => string, format: (value: number) => string) {
    if (!data.length) return "No values.";
    if (data.length === 1) return `One bar, ${name(0)}: ${format(data[0])}.`;
    const hi = data.indexOf(Math.max(...data));
    const lo = data.indexOf(Math.min(...data));
    return `${data.length} bars. Highest ${name(hi)}, ${format(data[hi])}. Lowest ${name(lo)}, ${format(data[lo])}.`;
}

/** One or several series as bars from a zero line, scaled to fill their box. */
export default function BarChart({
    data, series, stack = "grouped", legend = true, totalLabel = "Total", noValueLabel = "No value", labels, showLabels = true, showValues = false, orientation = "vertical", min, max, guides = [], colors, label,
    growIn = true, animate = true, interactive = true, onSelect,
    loading, empty = "No data yet", loadingLabel = "Loading data", loadingCount,
    formatValue: formatProp, summary, keyHint = onSelect ? "Arrow keys read each bar, Enter selects it." : "Arrow keys read each bar.",
    showTable: tableProp = false, nameHeader = "Bar", valueHeader = "Value",
    className, style, ref, onClick, onPointerDown, onPointerMove, onPointerCancel, onPointerLeave, onKeyDown, onBlur, ...rest
}: BarChartProps) {
    const formatValue = useNumberText(formatProp, DECIMALS);
    const own = useRef<HTMLDivElement>(null);
    const setOwn = useMergedRef(own, ref);
    const plot = useRef<HTMLDivElement>(null);
    const names = useRef<HTMLDivElement>(null);
    const id = useId().replace(/\W/g, "");
    const springs = useSprings();
    const seen = useSeen(own, growIn);
    const [active, setActive] = useState<number | null>(null);
    const [nameCut, setNameCut] = useState(false);

    // data is one series without a name, drawn as it always was.
    const sets: ChartSeries[] = series ?? [{ name: "", data: data ?? [] }];
    const m = sets.length;
    const n = seriesLength(sets);
    const stacked = !!series && stack === "stacked";
    const horizontal = orientation === "horizontal";
    // Where each category's bars start and end, in data units. A missing value takes no room in a stack.
    const spans = Array.from({ length: n }, (_, i): [number, number][] => {
        const values = sets.map((s) => s.data[i] ?? 0);
        return stacked ? stackSpans(values) : values.map((v) => [0, v]);
    });
    const ends = series ? spans.flat(2) : sets[0].data;
    const low = min ?? Math.min(0, ...ends);
    const high = max ?? Math.max(0, low, ...ends);
    const state = useChartState(own, { loading, filled: n > 0, count: n, room: loadingCount ?? (labels?.length || (horizontal ? 4 : 7)), empty, drawIn: growIn, seen });
    const { waiting } = state;
    // With nothing to list, the chart itself says so.
    const showTable = tableProp && n > 0;
    // 0 to 100 along the value axis, clamped so a bar never runs into the labels.
    const scale = (v: number) => (high === low ? 0 : Math.min(SIZE, Math.max(0, ((v - low) / (high - low)) * SIZE)));
    const shownGuides = waiting ? [] : guides.filter((g) => g >= low && g <= high);

    // The zero line and the guides spring with the bars, so a change of scale moves them together.
    // Guides get their own slots, so a new bar never starts from a guide.
    const morph = animate && !springs.reduceMotion;
    const ps = useMorph([0, ...(data ?? [])].map(scale), springs.chart, morph);
    const gs = useMorph(shownGuides.map(scale), springs.chart, morph);
    const name = (i: number) => labels?.[i] ?? `${i + 1} of ${n}`;

    // With series each bar springs on four numbers: its two ends along the value axis, and where and how wide it is in its
    // category, in percent of the category's group. Matched by series name, so one that comes or goes moves no other's values.
    const keys = stableKeys(sets, (s) => s.name);
    const bars = !series ? [] : sets.flatMap((s, k) => s.data.map((value, i) => {
        const [from, to] = spans[i][k].map(scale);
        return { k, i, value, from: Math.min(from, to), to: Math.max(from, to), left: stacked ? 0 : (k / m) * 100, width: stacked ? 100 : 100 / m };
    }));
    const SIDES = ["from", "to", "left", "width"] as const;
    const barKey = (side: (typeof SIDES)[number], k: number, i: number) => `${side} ${i} ${keys[k]}`;
    const slots = bars.flatMap((bar) => SIDES.map((side) => ({ bar, side })));
    const goal = series ? [scale(0), (stacked ? 1 : m) * 100, ...slots.map(({ bar, side }) => bar[side])] : [];
    const moved = useMorph(goal, springs.chart, morph, "start", series && {
        keys: ["zero", "cols", ...slots.map(({ bar, side }) => barKey(side, bar.k, bar.i))],
        start: (index, now, was) => {
            if (index < 2) return goal[index];
            const { bar: { k, i, value }, side } = slots[index - 2];
            // A new category starts where the one before it is.
            if (was.has(barKey("to", k, 0))) return now.get(barKey(side, k, i - 1)) ?? goal[index];
            if (side === "left") return goal[index];
            if (side === "width") return 0;
            // A new series grows from the part under it, or from the zero line.
            let under = k - 1;
            while (stacked && under >= 0 && !((sets[under].data[i] ?? 0) * value > 0)) under--;
            return (stacked && under >= 0 ? now.get(barKey(value < 0 ? "from" : "to", under, i)) : undefined) ?? now.get("zero")!;
        },
    });
    const zero = series ? moved[0] : ps[0];
    const barAt = (index: number) => {
        const [from, to, left, width] = moved.slice(2 + index * 4, 6 + index * 4);
        return { from, to, left, width };
    };
    // The ends of everything in a category, for the readout.
    const extent = (i: number) => {
        if (!series) return [Math.min(zero, ps[1 + i]), Math.max(zero, ps[1 + i])];
        const own = bars.flatMap((bar, at) => (bar.i === i ? [barAt(at)] : []));
        return [Math.min(zero, ...own.map((bar) => bar.from)), Math.max(zero, ...own.map((bar) => bar.to))];
    };
    const barVars = (i: number) => {
        const [from, to] = extent(i);
        return { "--bey-i": i, "--bey-from": from, "--bey-to": to } as CSSProperties;
    };
    const barLook = (i: number) => (colors?.[i] ? { ...barVars(i), "--bey-bar-chart-color": colors[i] } as CSSProperties : barVars(i));
    const labelled = showLabels && !!labels?.length;
    const valued = showValues && horizontal && n > 0;
    const categories = Array.from({ length: n }, (_, i) => i);
    const has = (k: number, i: number) => i < sets[k].data.length;
    const total = (i: number) => sets.reduce((sum, s) => sum + (s.data[i] ?? 0), 0);
    const texts = categories.map((i) => formatValue(series ? total(i) : sets[0].data[i]));
    const every = useLabelStep(names, labelled && !horizontal && !showTable && n > FEW, labelled ? categories.map((i) => labels?.[i]).join("\n") : "");
    const colorOf = (k: number) => chartColor(k, series?.[k].color);
    const swatchOf = (k: number) => ({ color: colorOf(k), fill: k % 6 });
    const rowsAt = (i: number) => [
        ...sets.flatMap((s, k) => (has(k, i) ? [{ name: s.name, value: formatValue(s.data[i]), swatch: swatchOf(k) }] : [])),
        // One series is its own total.
        ...(stacked && m > 1 ? [{ name: totalLabel, value: formatValue(total(i)), total: true }] : []),
    ];
    const select = useSelect(onSelect);

    const indexAt = (e: PointerEvent<HTMLDivElement>) => {
        const box = (plot.current ?? e.currentTarget).getBoundingClientRect();
        const size = horizontal ? box.height : box.width;
        const t = size ? (horizontal ? e.clientY - box.top : e.clientX - box.left) / size : 0;
        return Math.min(n - 1, Math.max(0, Math.floor(t * n)));
    };
    // The table is always there for screen readers, so the chart is a group they can enter,
    // or a plain div whose plot is the image: an image's children are never read.
    const group = interactive && !showTable;
    const scrub = group && n > 0;
    const read = (i: number) => {
        const el = valued ? names.current?.children[i] : null;
        if (el) setNameCut(isCut(el));
        setActive(i);
    };
    const point = (e: PointerEvent<HTMLDivElement>, press: "down" | "move") => {
        // A press on the legend reads nothing.
        if ((e.target as Element).closest(".beyChartLegend")) return;
        const i = indexAt(e);
        select[press](i);
        read(i);
    };
    const shownIndex = scrub && active !== null && active < n ? active : null;

    // Beside its value a bar needs no readout, only its name when that is cut off or not drawn.
    const readout = !series && shownIndex !== null && (!valued || ((!labelled || nameCut) && !!labels?.[shownIndex])) ? shownIndex : null;

    // The name can change or its column resize while the bar is being read.
    const besideName = valued && labelled && shownIndex !== null ? labels?.[shownIndex] : undefined;
    useEffect(() => {
        const el = besideName && shownIndex !== null ? names.current?.children[shownIndex] : null;
        if (!el) return;
        const observer = new (ownerWindow(el).ResizeObserver)(() => setNameCut(isCut(el)));
        observer.observe(el);
        return () => observer.disconnect();
    }, [shownIndex, besideName]);

    // A tap keeps its readout until a press lands outside the chart.
    const showing = shownIndex !== null;
    useEffect(() => {
        if (!showing) return;
        const doc = ownerDocument(own.current);
        const away = (e: Event) => {
            if (!startedIn(e, own.current)) setActive(null);
        };
        doc.addEventListener("pointerdown", away);
        return () => doc.removeEventListener("pointerdown", away);
    }, [showing]);

    // Rows run downwards, so in a horizontal chart Down is the next bar. Page keys go the same way as the arrows.
    const keyMove = (key: string, from: number | null) => {
        if (key === "Home") return 0;
        if (key === "End") return n - 1;
        const page = Math.max(1, Math.round(n / 10));
        const up = horizontal ? -1 : 1;
        const step = ({ ArrowRight: 1, ArrowLeft: -1, ArrowUp: up, ArrowDown: -up, PageUp: up * page, PageDown: -up * page } as Record<string, number>)[key];
        if (!step) return null;
        // Keys that step back start from the end.
        return Math.min(n - 1, Math.max(0, (from ?? (step < 0 ? n : -1)) + step));
    };

    return (
        <div
            ref={setOwn}
            role={group ? "group" : undefined}
            aria-label={group ? label : undefined}
            aria-describedby={group ? `${id}-summary` : undefined}
            tabIndex={scrub ? 0 : group ? -1 : undefined}
            className={cx("beyBarChart beyChart", scrub && "beyBarChart--interactive", (scrub || (interactive && !n && state.room > 0)) && "beyBarChart--tappable", scrub && onSelect && "beyBarChart--selectable", series && !stacked && m > 1 && "beyBarChart--grouped", series && legend && "beyBarChart--legend", className)}
            data-orientation={orientation}
            {...state.root}
            style={{ "--bey-n": Math.max(1, n, horizontal ? state.room : 0), ...(series && { "--bey-cols": stacked ? 1 : Math.max(1, m) }), ...style } as CSSProperties}
            onClick={(e) => {
                onClick?.(e);
                // The table's buttons select by themselves.
                if (scrub && !e.defaultPrevented && !(e.target as Element).closest(".beyChartTable")) select.click();
            }}
            onPointerDown={(e) => {
                onPointerDown?.(e);
                if (!scrub || e.defaultPrevented) return;
                if (e.pointerType !== "mouse") e.currentTarget.setPointerCapture?.(e.pointerId);
                point(e, "down");
            }}
            onPointerMove={(e) => {
                onPointerMove?.(e);
                if (scrub && (e.pointerType === "mouse" || e.currentTarget.hasPointerCapture?.(e.pointerId))) point(e, "move");
            }}
            onPointerCancel={(e) => { onPointerCancel?.(e); select.cancel(); setActive(null); }}
            onPointerLeave={(e) => { onPointerLeave?.(e); if (e.pointerType === "mouse") setActive(null); }}
            onKeyDown={(e: KeyboardEvent<HTMLDivElement>) => {
                onKeyDown?.(e);
                if (!scrub || e.defaultPrevented || select.key(e, shownIndex)) return;
                const next = keyMove(e.key, shownIndex);
                if (next === null) return;
                e.preventDefault();
                read(next);
                announce(series ? spokenRows(name(next), rowsAt(next)) : `${name(next)}: ${texts[next]}`, "polite", e.currentTarget);
            }}
            onBlur={(e) => { onBlur?.(e); setActive(null); }}
            {...rest}
        >
            {!showTable && (
                <>
                    <div
                        ref={plot}
                        className="beyBarChart__plot"
                        style={series && { "--bey-zero": zero, "--bey-group-cols": moved[1] / 100 } as CSSProperties}
                        {...(group ? { "aria-hidden": true } : { role: "img", "aria-label": label, "aria-describedby": `${id}-summary` })}
                    >
                        {shownIndex !== null && <span className="beyBarChart__band" style={barVars(shownIndex)} />}
                        {shownGuides.map((_, i) => (
                            <span key={i} className="beyBarChart__guide" style={{ "--bey-at": gs[i] } as CSSProperties} />
                        ))}
                        {bars.map(({ k, i, value }, index) => {
                            const at = barAt(index);
                            // Only the far end of a bar, or of a whole stack, is round. A part over another leaves a gap to it.
                            const same = (other: number) => sets.some((s, j) => (other > 0 ? j > k : j < k) && (s.data[i] ?? 0) * value > 0);
                            const end = value < 0 ? "start" : "end";
                            const inner = stacked && value !== 0 && (same(-1) || (value < 0 && sets.some((s) => (s.data[i] ?? 0) > 0)));
                            return (
                                <span
                                    key={`${i} ${keys[k]}`}
                                    className="beyBarChart__bar beyBarChart__bar--series beyChartFill"
                                    data-fill={k % 6}
                                    data-sign={value < 0 ? "negative" : undefined}
                                    data-cap={stacked && same(1) ? undefined : end}
                                    data-gap={inner ? (value < 0 ? "end" : "start") : undefined}
                                    data-active={i === shownIndex || undefined}
                                    style={{
                                        "--bey-i": i, "--bey-from": at.from, "--bey-to": at.to, "--bey-left": at.left / 100, "--bey-width": at.width / 100,
                                        "--bey-bar-chart-color": (m === 1 && colors?.[i]) || colorOf(k),
                                    } as CSSProperties}
                                />
                            );
                        })}
                        {!series && sets[0].data.map((_, i) => (
                            <span
                                key={i}
                                className="beyBarChart__bar"
                                data-sign={ps[1 + i] < zero ? "negative" : undefined}
                                data-active={i === shownIndex || undefined}
                                style={barLook(i)}
                            />
                        ))}
                        <span className="beyBarChart__zero" style={{ "--bey-at": zero } as CSSProperties} />
                        {readout !== null && (
                            <span className="beyBarChart__readout" style={barVars(readout)}>
                                {!valued && <span className="beyBarChart__value">{texts[readout]}</span>}
                                <span className="beyBarChart__name">{name(readout)}</span>
                            </span>
                        )}
                        {series && shownIndex !== null && (
                            <ChartReadout
                                x={horizontal ? extent(shownIndex)[1] : ((shownIndex + 0.5) / n) * 100}
                                y={horizontal ? (shownIndex / n) * 100 : 100 - extent(shownIndex)[1]}
                                title={name(shownIndex)}
                                rows={rowsAt(shownIndex)}
                            />
                        )}
                    </div>
                    <ChartStateView
                        state={state}
                        empty={empty}
                        shape={waiting ? barsMask(state.room, horizontal) : undefined}
                    />
                    {labelled && (
                        <div
                            ref={names}
                            className="beyBarChart__labels"
                            data-room={!n && state.room > 0 ? "" : undefined}
                            data-stepped={every > 1 ? "" : undefined}
                            style={every > 1 ? { "--bey-every": every } as CSSProperties : undefined}
                            aria-hidden="true"
                        >
                            {categories.map((i) => (
                                <span
                                    key={i}
                                    className="beyBarChart__label truncate"
                                    data-active={i === shownIndex || undefined}
                                    data-skipped={i % every ? "" : undefined}
                                    data-end={every > 1 && i + every / 2 > n - 0.5 ? "" : undefined}
                                >
                                    <span className="beyBarChart__text">{labels?.[i]}</span>
                                </span>
                            ))}
                            {!n && waiting && horizontal && Array.from({ length: state.room }, (_, i) => (
                                <Skeleton key={`wait${i}`} shape="text" className="beyBarChart__blank" style={{ width: `${3 + reachOf(i) / 25}rem` }} />
                            ))}
                        </div>
                    )}
                    {valued && (
                        <div className="beyBarChart__amounts" aria-hidden="true">
                            {texts.map((text, i) => (series && !stacked ? (
                                <span key={i} className="beyBarChart__amount beyBarChart__amount--group" data-active={i === shownIndex || undefined}>
                                    {sets.map((s, k) => <span key={keys[k]}>{has(k, i) ? formatValue(s.data[i]) : ""}</span>)}
                                </span>
                            ) : (
                                <span key={i} className="beyBarChart__amount" data-active={i === shownIndex || undefined}>{text}</span>
                            )))}
                        </div>
                    )}
                </>
            )}
            <ChartLoading state={state} label={loadingLabel} />
            <ChartTable
                caption={label}
                rows={series
                    ? categories.map((i): [string, ...string[]] => [name(i), ...sets.map((s, k) => (has(k, i) ? formatValue(s.data[i]) : noValueLabel))])
                    : texts.map((text, i) => [name(i), text])}
                nameHeader={nameHeader}
                valueHeader={series ? series.map((s) => s.name) : valueHeader}
                visible={showTable}
                describedBy={showTable ? `${id}-summary` : undefined}
                onSelectRow={interactive ? onSelect : undefined}
            />
            {series && legend && (
                <SeriesLegend state={state} hidden={showTable} items={series.map((s, k) => ({ name: s.name, ...swatchOf(k) }))} />
            )}
            <span id={`${id}-summary`} hidden>
                {waiting ? loadingLabel : summary ?? (series
                    ? series.map((s) => `${s.name}: ${describe(s.data, name, formatValue)}`).join(" ") || "No series."
                    : describe(sets[0].data, name, formatValue))}{scrub ? ` ${keyHint}` : ""}
            </span>
        </div>
    );
}
