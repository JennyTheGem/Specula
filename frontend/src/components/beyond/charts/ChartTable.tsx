"use client";

import { useId, useLayoutEffect, useMemo, useRef, useState, type ComponentProps } from "react";

import { ownerWindow } from "../dom";
import { cx, mergeRef } from "../utils";
import "./chartTable.css";

export type ChartTableProps = {
    /** Names the table, drawn above it when visible. Usually the chart's label. */
    caption: string;
    /** One row per point: its name and its formatted values. */
    rows: [name: string, ...values: string[]][];
    /** The header over the names. */
    nameHeader: string;
    /** One header per value column. Columns after the first read quieter. */
    valueHeader: string | string[];
    /** Which value columns hold words, counted from 0. They line up with the names, and the first number stays the strong one. */
    textColumns?: number[];
    /** Drawn in the chart's box. Otherwise only screen readers reach it. */
    visible?: boolean;
    /** The id of a description, such as the chart's summary. */
    describedBy?: string;
    /** Makes each name a button that calls this with its row. Hidden, they are no tab stops: the chart itself has the keys. */
    onSelectRow?: (row: number) => void;
} & Omit<ComponentProps<"div">, "children">;

/** A chart's data as a real table, hidden or drawn in place of the plot. */
export default function ChartTable({ caption, rows, nameHeader, valueHeader, textColumns, visible = false, describedBy, onSelectRow, className, ref, ...rest }: ChartTableProps) {
    const id = useId();
    const box = useRef<HTMLDivElement>(null);
    const setBox = useMemo(() => mergeRef(box, ref), [ref]);
    const [scrolls, setScrolls] = useState(false);

    useLayoutEffect(() => {
        const el = box.current;
        if (!visible || !el) return setScrolls(false);
        const sync = () => setScrolls(el.scrollHeight - el.clientHeight > 1 || el.scrollWidth - el.clientWidth > 1);
        sync();
        const observer = new (ownerWindow(el).ResizeObserver)(sync);
        observer.observe(el);
        if (el.firstElementChild) observer.observe(el.firstElementChild);
        return () => observer.disconnect();
    }, [visible, rows.length]);

    const column = (i: number) => (textColumns?.includes(i) ? "beyChartTable__text" : "beyChartTable__value");

    return (
        <div
            ref={setBox}
            className={cx("beyChartTable", visible ? "beyChartTable--shown scroll-contain" : "sr-only", className)}
            role={visible ? "region" : undefined}
            aria-labelledby={visible ? id : undefined}
            // Only a box that scrolls is a tab stop, so keyboard users can scroll it too.
            tabIndex={scrolls ? 0 : undefined}
            {...rest}
        >
            <table className="beyChartTable__table" aria-describedby={describedBy}>
                <caption id={id} className="beyChartTable__caption">{caption}</caption>
                <thead>
                    <tr>
                        <th scope="col">{nameHeader}</th>
                        {[valueHeader].flat().map((header, i) => (
                            <th key={i} scope="col" className={column(i)}>{header}</th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    {rows.map(([name, ...values], i) => (
                        <tr key={i}>
                            <th scope="row">
                                {onSelectRow
                                    ? <button type="button" className="beyChartTable__select" tabIndex={visible ? undefined : -1} onClick={() => onSelectRow(i)}>{name}</button>
                                    : name}
                            </th>
                            {values.map((value, j) => <td key={j} className={column(j)}>{value}</td>)}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}
