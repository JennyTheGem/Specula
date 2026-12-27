"use client";

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type PointerEvent } from "react";

import { activeElement } from "../../dom";
import { MinusGlyph, PlusGlyph } from "../../icon/statusGlyphs";
import { announce } from "../../state/announce";
import Button from "../button/Button";
import Input, { type InputProps } from "../input/Input";
import { numberFormat, parseNumber } from "../input/numbers";
import { useDisabled } from "../../state/disabled";
import { cx, composing, useMergedRef, useFormReset } from "../../utils";
import "./numberInput.css";

// The fastest accelerated repeat, as a multiple of the starting rate.
const HOLD_RAMP = 6;

const decimalsOf = (n: number) => (Number.isFinite(n) ? (String(n).split(".")[1] ?? "").length : 0);
const keepFocus = (event: MouseEvent) => event.preventDefault();

export type NumberInputProps = Omit<InputProps, "type" | "end" | "value" | "defaultValue" | "onChange" | "min" | "max" | "step"> & {
    /** Controlled value. null is an empty field. */
    value?: number | null;
    /** Starting value when uncontrolled. form.reset() goes back to it. */
    defaultValue?: number | null;
    /** Called on every step and when typed text is committed (blur or Enter), only when the value changes. */
    onValueChange?: (value: number | null) => void;
    /** The lowest value. Typed values are clamped to it, and the button turns off at it. */
    min?: number;
    /** The highest value. Typed values are clamped to it, and the button turns off at it. */
    max?: number;
    /** Arrow keys and buttons move by this. Typed values round to it, counted from min. */
    step?: number;
    /** The PageUp / PageDown jump. Ten steps by default. */
    pageStep?: number;
    /** The shown text, also read as aria-valuetext. Without it the value shows with the step's decimals. */
    format?: (value: number) => string;
    /** Reads typed text. The default takes the first number, so "12 px" edits in place. NaN puts the value back. */
    parse?: (text: string) => number;
    /** Shows the value with the locale's digit groups and decimal mark, read as aria-valuetext, and reads typed text the same way.
     *  Left out, the value is plain: 1234.5. */
    locale?: string;
    /** Names the button that lowers the value. */
    decrementLabel?: string;
    /** Names the button that raises the value. */
    incrementLabel?: string;
    /** A held button steps at once, waits this many ms, then repeats. */
    holdDelay?: number;
    /** Ms between repeats while held. */
    holdEvery?: number;
    /** The longer it is held, the faster it repeats, up to 6 times. Off by default. */
    holdAccelerate?: boolean;
    /** Typed text is clamped to min and max on commit. Off, it commits as typed (still on the step grid), for an app that saves it and shows what its server clamped. Steps from a value past a bound only go back into range. */
    clampOnCommit?: boolean;
};

export default function NumberInput({
    value: valueProp,
    defaultValue = null,
    onValueChange,
    min = -Infinity,
    max = Infinity,
    step = 1,
    pageStep,
    format,
    // eslint-disable-next-line no-restricted-syntax -- without its own locale the value stays plain, 1234.5, on every machine
    locale,
    parse = (text) => parseNumber(text, locale),
    decrementLabel = "Decrease",
    incrementLabel = "Increase",
    holdDelay = 400,
    holdEvery = 60,
    holdAccelerate = false,
    clampOnCommit = true,
    name,
    form,
    disabled: disabledProp = false,
    readOnly = false,
    inputMode,
    className,
    ref,
    onKeyDown,
    onBlur,
    ...rest
}: NumberInputProps) {
    const disabled = useDisabled(disabledProp);
    const own = useRef<HTMLInputElement>(null);
    const setOwn = useMergedRef(own, ref);
    const controlled = valueProp !== undefined;
    const [stored, setStored] = useState(defaultValue);
    const value = controlled ? valueProp : stored;
    // Typed text not yet committed. null while the field shows the value.
    const [draft, setDraft] = useState<string | null>(null);
    const blocked = disabled || readOnly;

    const decimals = Math.max(decimalsOf(step), decimalsOf(min), decimalsOf(max));
    const origin = Number.isFinite(min) ? min : 0;
    // Onto the step grid from min, then into range, so both ends stay reachable.
    const snap = (n: number, clamp = true) => {
        const on = Math.round((n - origin) / step) * step + origin;
        return Number((clamp ? Math.min(max, Math.max(min, on)) : on).toFixed(decimals));
    };
    const show = (n: number) => {
        if (format) return format(n);
        const digits = Math.max(decimals, decimalsOf(n));
        return numberFormat(locale ?? "en", { useGrouping: locale !== undefined, minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
    };
    const page = pageStep ?? step * 10;
    const atMin = value !== null && value <= min;
    const atMax = value !== null && value >= max;

    // The value as of the last change, so uncontrolled steps between renders add up.
    const latest = useRef(value);
    useLayoutEffect(() => {
        latest.current = value;
    });

    const set = (next: number | null) => {
        setDraft(null);
        if (next === latest.current) return false;
        // Controlled, the parent may refuse it: the next render brings the truth.
        if (!controlled) {
            latest.current = next;
            setStored(next);
        }
        onValueChange?.(next);
        return true;
    };

    // The typed text when it reads as a number, else the value.
    const base = () => {
        if (draft === null) return latest.current;
        if (draft.trim() === "") return null;
        const n = parse(draft);
        return Number.isNaN(n) ? latest.current : n;
    };

    const commit = () => {
        if (draft === null) return;
        const n = base();
        set(n === null ? null : snap(n, clampOnCommit));
    };

    // From empty, the first step lands on 0, or the nearest end. Blocked ends a hold
    // even when the now disabled button never gets its pointerup.
    const stepBy = (delta: number) => {
        if (blocked) return false;
        const from = base();
        if (from === null) return set(snap(0));
        const next = snap(from + delta);
        // A value past a bound only steps back toward the range.
        return (next - from) * delta < 0 ? false : set(next);
    };

    const say = () => {
        const n = latest.current;
        // A focused spinbutton reads its own value.
        if (n !== null && activeElement(own.current) !== own.current) announce(show(n), "polite", own.current);
    };

    const KEYS: Record<string, number> = { ArrowUp: step, ArrowDown: -step, PageUp: page, PageDown: -page };
    const handleKey = (event: KeyboardEvent<HTMLInputElement>) => {
        onKeyDown?.(event);
        if (event.defaultPrevented || composing(event) || blocked || event.altKey || event.ctrlKey || event.metaKey) return;
        const delta = KEYS[event.key];
        const end = event.key === "Home" ? min : event.key === "End" ? max : Number.NaN;
        if (delta !== undefined) stepBy(delta);
        else if (Number.isFinite(end)) set(end);
        else {
            // Before the form's implicit submit reads the value.
            if (event.key === "Enter") commit();
            return;
        }
        event.preventDefault();
    };

    // Press and hold. The timer reads the newest stepBy, never the one from the press.
    const stepRef = useRef(stepBy);
    useLayoutEffect(() => {
        stepRef.current = stepBy;
    });
    const timer = useRef<number | undefined>(undefined);
    const holding = useRef(false);
    useEffect(() => () => window.clearTimeout(timer.current), []);

    const release = () => {
        if (!holding.current) return;
        holding.current = false;
        window.clearTimeout(timer.current);
        say();
    };

    const press = (delta: number) => (event: PointerEvent<HTMLElement>) => {
        if (event.button !== 0) return;
        // Focus and the caret stay where they were.
        event.preventDefault();
        if (blocked || (delta < 0 ? atMin : atMax)) return;
        holding.current = true;
        stepBy(delta);
        const again = (wait: number, n: number) => {
            const next = holdAccelerate ? holdEvery / Math.min(HOLD_RAMP, 1 + n / 5) : holdEvery;
            timer.current = window.setTimeout(() => (stepRef.current(delta) ? again(next, n + 1) : release()), wait);
        };
        again(holdDelay, 0);
    };

    // A pointer already stepped on press, so only a keyboard or screen reader click (detail 0) steps here.
    const click = (delta: number) => (event: MouseEvent<HTMLElement>) => {
        if (event.detail === 0 && !blocked && stepBy(delta)) say();
    };

    // form.reset() fires no input event, so the field resets itself.
    useFormReset(own, () => {
        setDraft(null);
        if (controlled) return;
        setStored(defaultValue);
        latest.current = defaultValue;
    });

    const stepButton = (delta: number) => (
        <Button
            className="beyNumber__step"
            tone="ghost"
            size="sm"
            shape="square"
            label={delta < 0 ? decrementLabel : incrementLabel}
            icon={delta < 0 ? <MinusGlyph /> : <PlusGlyph />}
            tooltip={false}
            // The arrow keys already step from the field, so the buttons are no extra Tab stops.
            tabIndex={-1}
            disabled={blocked || (delta < 0 ? atMin : atMax)}
            // At a bound it stays focusable, so a screen reader user pressing it is not dropped.
            focusableWhenDisabled={!disabled}
            onPointerDown={press(delta)}
            onPointerUp={release}
            onPointerLeave={release}
            onPointerCancel={release}
            onMouseDown={keepFocus}
            onContextMenu={keepFocus}
            onClick={click(delta)}
        />
    );

    return (
        <>
            <Input
                {...rest}
                ref={setOwn}
                className={cx("beyNumber", className)}
                role="spinbutton"
                aria-valuenow={value ?? undefined}
                aria-valuemin={Number.isFinite(min) ? min : undefined}
                aria-valuemax={Number.isFinite(max) ? max : undefined}
                aria-valuetext={(format || locale) && value !== null ? show(value) : undefined}
                inputMode={inputMode ?? (min < 0 ? "text" : decimals > 0 ? "decimal" : "numeric")}
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                disabled={disabled}
                readOnly={readOnly}
                // Unnamed, so it never submits, but validates and resets with the form.
                form={form}
                value={draft ?? (value === null ? "" : show(value))}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={handleKey}
                onBlur={(event) => {
                    commit();
                    onBlur?.(event);
                }}
                end={
                    <span className="beyNumber__steps">
                        {stepButton(-step)}
                        {stepButton(step)}
                    </span>
                }
            />
            {name !== undefined && <input type="hidden" name={name} form={form} value={value ?? ""} disabled={disabled} />}
        </>
    );
}
