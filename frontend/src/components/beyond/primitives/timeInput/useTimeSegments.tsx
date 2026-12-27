"use client";

import { useRef, useState, type ChangeEvent, type KeyboardEvent } from "react";

import { useLocale } from "../../settings/locale";
import { composing, cx } from "../../utils";
import { fromValue, pad, rangeOf, segmentsOf, stepPart, toValue, typeDigit, type Parts, type Segment, type Shape } from "./segments";
import "./timeInput.css";

export type TimeSegmentsOptions = {
    /** The time as "HH:MM" or "HH:MM:SS" in 24 hours, or "". */
    value: string;
    /** Sent a full time, or "" once a segment is cleared. */
    onCommit: (value: string) => unknown;
    /** Seconds per arrow step. Under 60 adds a seconds segment. */
    step?: number;
    hourCycle?: 12 | 24;
    locale?: Intl.LocalesArgument;
    /** Goes on the first segment, for a label to point at. */
    id?: string;
    /** Names the segments as a group of their own. */
    label?: string;
    invalid: boolean;
    required: boolean;
    describedBy?: string;
    disabled: boolean;
    readOnly: boolean;
    /** Takes no input, without disabling. */
    locked: boolean;
    /** A save is running, so a value the app has not taken yet stays typed. */
    pending: boolean;
    segmentLabels?: Partial<Record<Segment, string>>;
    amLabel: string;
    pmLabel: string;
    emptyLabel: string;
    /** Focus moves past the first or last segment. An arrow key gives the direction on screen, anything else the reading order. */
    onEdge?: (by: -1 | 1, arrow: boolean) => void;
};

const LABELS: Record<Segment, string> = { hour: "Hours", minute: "Minutes", second: "Seconds", period: "AM/PM" };
// Keys that end a segment, as a user types a whole time.
const SEPARATORS = new Set([":", ".", ",", " "]);

const cycles = new Map<string, 12 | 24>();
const cycleOf = (locale: Intl.LocalesArgument) => {
    const key = String(locale);
    let cycle = cycles.get(key);
    if (!cycle) cycles.set(key, (cycle = ["h11", "h12"].includes(new Intl.DateTimeFormat(locale, { hour: "numeric" }).resolvedOptions().hourCycle ?? "") ? 12 : 24));
    return cycle;
};

const inputsOf = (from: Element) => [...(from.closest(".beyTimeInput__segments") ?? from).querySelectorAll("input")];

/**
 * Hour, minute, optional second and AM/PM spin buttons: digits fill a segment, the arrow keys
 * step it. `render` draws them, also twice over one value, `pick` sends a time chosen elsewhere,
 * `reset` drops what is half typed and `focusEmpty` puts focus where typing goes on.
 */
export function useTimeSegments({
    value,
    onCommit,
    step,
    hourCycle,
    locale: localeProp,
    id,
    label,
    invalid,
    required,
    describedBy,
    disabled,
    readOnly,
    locked,
    pending,
    segmentLabels,
    amLabel,
    pmLabel,
    emptyLabel,
    onEdge,
}: TimeSegmentsOptions) {
    const locale = useLocale(localeProp);
    const shape: Shape = { twelve: (hourCycle ?? cycleOf(locale)) === 12, seconds: step !== undefined && step < 60 };
    const order = segmentsOf(shape);
    const names = { ...LABELS, ...segmentLabels };
    const minuteBy = step && step >= 60 ? Math.round(step / 60) : 1;
    const secondBy = step && step < 60 ? Math.max(1, Math.round(step)) : 1;

    const [parts, setParts] = useState(() => fromValue(value, shape));
    // The segment being typed into and its digits so far, committed once it is full or left.
    const [edit, setEditState] = useState<{ seg: Segment; buffer: string } | null>(null);
    // Read by blur, which fires mid keystroke when a full segment moves focus on.
    const editing = useRef(edit);
    const setEdit = (next: typeof edit) => {
        editing.current = next;
        setEditState(next);
    };
    // A value from outside, not one these segments just sent, replaces what is typed.
    const [sent, setSent] = useState<string | null>(null);
    const [seen, setSeen] = useState(`${value}|${shape.twelve}|${shape.seconds}`);
    const key = `${value}|${shape.twelve}|${shape.seconds}`;
    if (key !== seen) {
        setSeen(key);
        setSent(null);
        if (value !== sent) setParts(fromValue(value, shape));
    } else if (sent !== null && value !== sent && !pending) {
        // The app kept its own value, so the segments show it again. While it saves, it may still take it.
        setSent(null);
        setParts(fromValue(value, shape));
    }

    const send = (next: string) => {
        if (next === value) return;
        setSent(next);
        onCommit(next);
    };

    const commit = (next: Parts) => {
        setParts(next);
        send(toValue(next, shape));
    };

    const focusAt = (from: Element, seg: Segment, by: -1 | 1) => {
        const target = inputsOf(from)[order.indexOf(seg) + by];
        if (target) target.focus();
        else onEdge?.(by, false);
    };

    const flushed = (seg: Segment): Parts => {
        const e = editing.current;
        if (e?.seg !== seg) return parts;
        const n = Number(e.buffer);
        return { ...parts, [seg]: n >= rangeOf(seg, shape.twelve)[0] ? n : null };
    };

    const type = (from: Element, seg: Segment, digit: string) => {
        const r = typeDigit(edit?.seg === seg ? edit.buffer : "", digit, rangeOf(seg, shape.twelve));
        if (!r.done) return setEdit({ seg, buffer: r.buffer });
        setEdit(null);
        commit({ ...parts, [seg]: r.value });
        focusAt(from, seg, 1);
    };

    const erase = (from: Element, seg: Segment) => {
        const typed = edit?.seg === seg ? edit.buffer : "";
        if (typed.length > 1) return setEdit({ seg, buffer: typed.slice(0, -1) });
        setEdit(null);
        if (typed || parts[seg] !== null) return commit({ ...parts, [seg]: null });
        focusAt(from, seg, -1);
    };

    const stepSegment = (seg: Segment, key: string) => {
        const base = flushed(seg);
        setEdit(null);
        if (seg === "period") {
            const period = key === "Home" ? "am" : key === "End" ? "pm" : base.period === "am" ? "pm" : "am";
            return commit({ ...base, period });
        }
        const range = rangeOf(seg, shape.twelve);
        const by = seg === "minute" ? minuteBy : seg === "second" ? secondBy : 1;
        const page = seg === "hour" ? 3 : Math.ceil(10 / by) * by;
        const v = base[seg];
        const next =
            key === "Home" ? range[0]
            : key === "End" ? stepPart(null, -1, by, range)
            : stepPart(v, key === "ArrowUp" || key === "PageUp" ? 1 : -1, key.startsWith("Page") ? page : by, range);
        commit({ ...base, [seg]: next });
    };

    const onKey = (seg: Segment) => (e: KeyboardEvent<HTMLInputElement>) => {
        if (e.altKey || e.ctrlKey || e.metaKey || composing(e)) return;
        const k = e.key;
        const from = e.currentTarget;
        if (k === "ArrowLeft" || k === "ArrowRight") {
            e.preventDefault();
            // As they stand on screen: right to left, AM and PM are left of the digits.
            const rtl = getComputedStyle(from.closest(".beyInput") ?? from).direction === "rtl";
            const seen = rtl && shape.twelve ? (["period", ...order.slice(0, -1)] as Segment[]) : order;
            const by = k === "ArrowRight" ? 1 : -1;
            const next = seen[seen.indexOf(seg) + by];
            if (next) inputsOf(from)[order.indexOf(next)]?.focus();
            else onEdge?.(by, true);
        } else if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End"].includes(k)) {
            e.preventDefault();
            if (!locked) stepSegment(seg, k);
        } else if (k === "Backspace" || k === "Delete") {
            e.preventDefault();
            if (!locked) erase(from, seg);
        } else if (seg === "period" && /^[ap]$/i.test(k)) {
            e.preventDefault();
            if (locked) return;
            commit({ ...parts, period: k.toLowerCase() === "a" ? "am" : "pm" });
            focusAt(from, seg, 1);
        } else if (/^\d$/.test(k) && seg !== "period") {
            e.preventDefault();
            if (!locked) type(from, seg, k);
        } else if (SEPARATORS.has(k)) {
            e.preventDefault();
            focusAt(from, seg, 1);
        } else if (k === "Enter") {
            // Commits a half typed segment before the form's implicit submit reads the value.
            onBlur(seg)();
        } else if (k.length === 1) e.preventDefault();
    };

    // A phone keyboard sends no key, only the changed text.
    const onChange = (seg: Segment, before: string) => (e: ChangeEvent<HTMLInputElement>) => {
        if (locked) return;
        const from = e.currentTarget;
        if (seg === "period") {
            const letter = e.target.value.replace(before, "").slice(-1).toLowerCase();
            if (letter === "a" || letter === "p") commit({ ...parts, period: letter === "a" ? "am" : "pm" });
            else if (!e.target.value) erase(from, seg);
            return;
        }
        const digits = e.target.value.replace(/\D/g, "");
        if (digits.length < before.length) return erase(from, seg);
        let i = 0;
        while (i < before.length && digits[i] === before[i]) i++;
        if (digits[i]) type(from, seg, digits[i]);
    };

    const onBlur = (seg: Segment) => () => {
        if (editing.current?.seg !== seg) return;
        const next = flushed(seg);
        setEdit(null);
        commit(next);
    };

    const shown = (seg: Segment) => {
        if (edit?.seg === seg) return edit.buffer;
        if (seg === "period") return parts.period === "am" ? amLabel : parts.period === "pm" ? pmLabel : "";
        const v = parts[seg];
        return v === null ? "" : pad(v);
    };

    const valueText = (seg: Segment) => {
        if (seg === "period") return parts.period ? (parts.period === "am" ? amLabel : pmLabel) : emptyLabel;
        const v = parts[seg];
        return v === null ? emptyLabel : String(v);
    };

    const part = (seg: Segment, i: number, firstId?: string) => {
        const [lo, hi] = rangeOf(seg, shape.twelve);
        const v = seg === "period" ? (parts.period ? Number(parts.period === "pm") : null) : parts[seg];
        const text = shown(seg);
        return (
            <span key={seg} className="beyTimeInput__part">
                {i > 0 && <span className="beyTimeInput__separator" aria-hidden="true">{seg === "period" ? " " : ":"}</span>}
                <input
                    id={i === 0 ? firstId : undefined}
                    role="spinbutton"
                    type="text"
                    inputMode={seg === "period" ? "text" : "numeric"}
                    autoComplete="off"
                    spellCheck={false}
                    aria-label={names[seg]}
                    aria-valuemin={lo}
                    aria-valuemax={hi}
                    aria-valuenow={v ?? undefined}
                    aria-valuetext={valueText(seg)}
                    aria-invalid={invalid || undefined}
                    aria-required={required || undefined}
                    aria-readonly={readOnly || undefined}
                    aria-describedby={describedBy}
                    placeholder="--"
                    value={text}
                    disabled={disabled}
                    readOnly={readOnly}
                    className={cx("beyTimeInput__segment", seg === "period" && "beyTimeInput__segment--period")}
                    onKeyDown={onKey(seg)}
                    onChange={onChange(seg, text)}
                    onBlur={onBlur(seg)}
                />
            </span>
        );
    };

    const focusEmpty = (from: Element | null | undefined) => {
        if (!from) return;
        const at = Math.max(0, order.findIndex((seg) => parts[seg] === null));
        inputsOf(from.querySelector(".beyTimeInput__segments") ?? from)[at]?.focus();
    };

    /** The segments. A second copy of the same value takes `firstId` null, so no id repeats. */
    const render = (firstId: string | null | undefined = id) => (
        <span
            role={label ? "group" : undefined}
            aria-label={label}
            className="beyTimeInput__segments"
            // Pointer only on purpose: a press between segments lands in the first empty one. Tab reaches each segment itself.
            onMouseDown={(e) => {
                if (disabled || (e.target as Element).closest("input")) return;
                e.preventDefault();
                focusEmpty(e.currentTarget);
            }}
        >
            <span className="beyTimeInput__time">{order.filter((seg) => seg !== "period").map((seg, i) => part(seg, i, firstId ?? undefined))}</span>
            {shape.twelve && part("period", order.length - 1, firstId ?? undefined)}
        </span>
    );

    const pick = (time: string) => {
        setEdit(null);
        setParts(fromValue(time, shape));
        send(time);
    };

    /** Drops what is half typed, and shows `next` when given. */
    const reset = (next?: string) => {
        setEdit(null);
        if (next !== undefined) setParts(fromValue(next, shape));
    };

    return { render, shape, parts, pick, reset, focusEmpty };
}
