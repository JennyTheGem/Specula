"use client";

import { Fragment, useCallback, type CSSProperties, type ReactNode, type RefObject } from "react";

import { cx } from "../utils";
import type { ListRows } from "./listRows";
import "./groupedRows.css";

export type GroupedRowsProps = {
    /** The rows and their groups, from `listRows`. */
    list: ListRows;
    /** Prefix for the headings' ids. */
    idBase: string;
    /** Virtual: the mounted rows. Left out, every row is drawn in flow. */
    shown?: number[];
    /** Virtual: where a row sits. */
    place: (row: number) => CSSProperties | undefined;
    /** The mounted rows by key, which a virtual list measures. */
    els: RefObject<Map<string, HTMLElement>>;
    /** Draws an option. A virtual one gets its place, and the id of its group's name to add to its description. */
    option: (index: number, place?: CSSProperties, groupId?: string) => ReactNode;
};

function PlacedHeading({ rowKey, text, apart, style, els }: { rowKey: string; text: string; apart: boolean; style?: CSSProperties; els: GroupedRowsProps["els"] }) {
    const ref = useCallback((el: HTMLDivElement | null) => {
        if (!el) return;
        els.current.set(rowKey, el);
        return () => {
            if (els.current.get(rowKey) === el) els.current.delete(rowKey);
        };
    }, [els, rowKey]);
    // Read through each option's description instead.
    return <div ref={ref} aria-hidden="true" data-placed="" className={headingClass(apart)} style={style}>{text}</div>;
}

const headingClass = (apart: boolean) => cx("beyListGroup__heading", apart && "beyListGroup__heading--apart");

/** The options of a listbox under their group headings. Without groups, just the options. */
export default function GroupedRows({ list, idBase, shown, place, els, option }: GroupedRowsProps) {
    const headingId = (run: number) => `${idBase}g${run}`;
    if (!shown) {
        return list.runs.map((run, r) => {
            const body = Array.from({ length: run.end - run.start }, (_, i) => option(run.start + i));
            if (!run.group) return <Fragment key={run.key}>{body}</Fragment>;
            return (
                <div key={run.key} role="group" aria-labelledby={headingId(r)} className="beyListGroup">
                    <div id={headingId(r)} className={headingClass(r > 0)}>{run.group}</div>
                    {body}
                </div>
            );
        });
    }
    // Placed rows cannot sit in a group element, so each option is described by its group's name.
    const named = [...new Set(shown.map((r) => list.rows[r].run))].filter((r) => list.runs[r].group);
    return (
        <>
            {shown.map((r) => {
                const row = list.rows[r];
                if (row.heading) return <PlacedHeading key={row.key} rowKey={row.key} text={row.heading} apart={row.run > 0} style={place(r)} els={els} />;
                return option(row.option, place(r), list.runs[row.run].group ? headingId(row.run) : undefined);
            })}
            {named.length > 0 && (
                <div key={"\u0000names"} hidden>
                    {named.map((r) => <span key={list.runs[r].key} id={headingId(r)}>{list.runs[r].group}</span>)}
                </div>
            )}
        </>
    );
}
