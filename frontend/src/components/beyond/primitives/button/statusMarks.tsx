"use client";

import { useState, type ReactNode } from "react";

import { AlertGlyph, CheckGlyph } from "../../icon/statusGlyphs";
import type { Status } from "../../state/status";
import { cx } from "../../utils";

export type StatusGlyphs = Partial<Record<Status, ReactNode>>;

const GLYPHS: StatusGlyphs = { loading: <span className="beySpinner" />, success: <CheckGlyph />, error: <AlertGlyph /> };

/**
 * The glyph of a status, to stack in one grid cell. Each one stays mounted once shown (`.beyMark` in button.css),
 * so it leaves the way it came and turns round from where it is. Null until there is one.
 */
export function useStatusMarks(status: Status, className: string, glyphs = GLYPHS) {
    const [seen, setSeen] = useState<Status[]>(() => (glyphs[status] ? [status] : []));
    if (glyphs[status] && !seen.includes(status)) setSeen([...seen, status]);
    if (!seen.length) return null;
    return seen.map((s) => (
        <span key={s} className={cx("beyMark", className)} data-hidden={s !== status || undefined} aria-hidden="true">{glyphs[s]}</span>
    ));
}
