"use client";

import { useEffect, useRef, useState, type ClipboardEvent, type ComponentProps, type CSSProperties, type KeyboardEvent, type MouseEvent, type Ref } from "react";

import { animate, ended, motion, motionValue } from "../../animate/motion";
import { useSprings, withBounce } from "../../animate/springs";
import { activeElement, ownerRoot } from "../../dom";
import { AlertGlyph, CheckGlyph } from "../../icon/statusGlyphs";
import { isPromise, useStatus, type Status } from "../../state/status";
import { useFieldControl } from "../field/fieldContext";
import { cx, useMergedRef, useFormReset, useStableHandler, isDev } from "../../utils";
import "./otpInput.css";

export type OtpInputProps = {
    /** How many cells. Also the input's maxLength and the length its pattern asks for. */
    length?: number;
    /** Digits only, or letters and digits. Sets the phone keyboard, the pattern and what typing and paste keep. */
    mode?: "numeric" | "alphanumeric";
    /** Cells per group, with a short mark between groups. 3 draws a six digit code as 3 and 3. */
    group?: number;
    /** Dots in the cells instead of the characters, for a PIN. The input becomes a password field, so a screen reader does not
     *  read the code aloud. */
    mask?: boolean;
    /** The code, controlled. Anything outside the mode or past the length is dropped. */
    value?: string;
    /** The code it starts with. Anything outside the mode or past the length is dropped. */
    defaultValue?: string;
    /** Every change, already cleaned to the allowed characters. */
    onValueChange?: (value: string) => void;
    /** Called when the last cell fills. A returned promise shows loading, then success, or error with a shake. */
    onComplete?: (value: string) => void | Promise<unknown>;
    /** Empties the cells after a failed onComplete, once the shake ends, so the next try starts at the first cell. False keeps the
     *  code to correct. */
    clearOnError?: boolean;
    /** Names the input when no Field or <label> does. */
    label?: string;
    /** Marks the code as failing validation. Inside a Field, its `error` does this. */
    invalid?: boolean;
    /** Externally driven status. Overrides the one onComplete drives. */
    status?: Status;
    /** Announced when onComplete resolves. Set to "" to stay silent. */
    successLabel?: string;
    /** Announced when onComplete rejects. Set to "" to stay silent. */
    errorLabel?: string;
    /** Goes on the box around the cells. */
    className?: string;
    style?: CSSProperties;
    ref?: Ref<HTMLInputElement>;
    // The rest reaches the <input>: name, form, required, autoFocus, handlers.
} & Omit<ComponentProps<"input">, "ref" | "className" | "style" | "value" | "defaultValue" | "onChange" | "type" | "maxLength" | "minLength" | "pattern" | "inputMode" | "size">;

// A wrong code shakes its head: how far in px, the seconds one swing takes, and how long it goes on (toward 1: longer).
const SHAKE = { size: 6, response: 0.18, bounce: 0.85 };
// A kick of 1 on that spring peaks at 0.8 of it.
const SHAKE_KICK = 1.25;
// Px from rest where a shake counts as over.
const STILL = 0.5;

const ALLOWED = { numeric: /[^0-9]/g, alphanumeric: /[^A-Za-z0-9]/g };

export default function OtpInput({
    length = 6,
    mode = "numeric",
    group,
    mask = false,
    value: valueProp,
    defaultValue = "",
    onValueChange,
    onComplete,
    clearOnError = true,
    label,
    invalid: invalidProp,
    status: statusProp,
    successLabel = "Code accepted",
    errorLabel = "Code not accepted",
    className,
    style,
    id: idProp,
    required: requiredProp,
    "aria-describedby": describedByProp,
    disabled = false,
    readOnly = false,
    autoComplete = "one-time-code",
    ref,
    onFocus,
    onBlur,
    onKeyDown,
    onPaste,
    onClick,
    onSelect,
    onCompositionStart,
    onCompositionEnd,
    ...rest
}: OtpInputProps) {
    const field = useFieldControl({ id: idProp, invalid: invalidProp, required: requiredProp, "aria-describedby": describedByProp });
    const clean = (text: string) => text.replace(ALLOWED[mode], "").slice(0, length);
    const [own, setOwn] = useState(() => clean(defaultValue));
    const value = valueProp !== undefined ? clean(valueProp) : own;
    const input = useRef<HTMLInputElement>(null);
    const setInput = useMergedRef(input, ref);
    const { status, observe, setStatus } = useStatus(statusProp, { success: successLabel, error: errorLabel }, input);
    const busy = status === "loading";
    const locked = readOnly || busy;
    const springs = useSprings();
    const [x] = useState(() => motionValue(0));

    const cells = useRef<(HTMLSpanElement | null)[]>([]);
    const composing = useRef(false);
    // After a delete the caret stays collapsed, so the next key goes in where the
    // character was instead of replacing the one that moved up.
    const inserting = useRef(false);
    const pendingClear = useRef(false);
    const live = useRef(true);
    // The selection as [start, end], null while unfocused.
    const [sel, setSel] = useState<[number, number] | null>(null);

    useEffect(() => {
        live.current = true;
        return () => {
            live.current = false;
        };
    }, []);

    const named = field.labelId !== undefined || field.id !== undefined || label !== undefined || rest["aria-label"] !== undefined || rest["aria-labelledby"] !== undefined;
    useEffect(() => {
        if (isDev && !named) console.warn("[OtpInput] has no label, so it is announced as an unnamed text field.");
    }, [named]);

    // A full code has no room to insert, so it always selects.
    const insertsAt = (v: string) => inserting.current && v.length < length;

    // A caret inside the code selects the character after it, so typing replaces
    // it. A caret is only left collapsed at the first empty cell, or after a delete.
    const sync = () => {
        const el = input.current;
        if (!el || activeElement(el) !== el) return setSel(null);
        const v = el.value;
        let start = el.selectionStart ?? v.length;
        let end = el.selectionEnd ?? start;
        if (start === end && !composing.current && !insertsAt(v)) {
            const at = start < v.length ? start : v.length >= length ? length - 1 : -1;
            if (at >= 0) {
                el.setSelectionRange(at, at + 1);
                [start, end] = [at, at + 1];
            }
        }
        setSel((prev) => (prev && prev[0] === start && prev[1] === end ? prev : [start, end]));
    };

    const place = (cell: number) => {
        const el = input.current;
        if (!el || activeElement(el) !== el) return;
        const v = el.value;
        const at = Math.max(0, Math.min(cell, v.length, length - 1));
        el.setSelectionRange(at, at < v.length && !insertsAt(v) ? at + 1 : at);
        sync();
    };

    const apply = (next: string, cursor: number) => {
        if (valueProp === undefined) setOwn(next);
        onValueChange?.(next);
        // After React writes the value back, which moves the caret to the end.
        queueMicrotask(() => place(cursor));
    };

    const clear = useStableHandler(() => {
        pendingClear.current = false;
        apply("", 0);
    });

    const edit = (next: string, cursor: number) => {
        pendingClear.current = false;
        inserting.current = next.length < value.length;
        if (status === "error" && statusProp === undefined) setStatus("idle");
        apply(next, cursor);
        if (next.length !== length || next === value || !onComplete) return;
        let result: unknown;
        try {
            result = onComplete(next);
        } catch (err) {
            result = Promise.reject(err);
        }
        if (!observe(result) || !clearOnError || !isPromise(result)) return;
        result.then(undefined, () => {
            if (!live.current) return;
            // The shake plays on the code, then it empties.
            if (springs.reduceMotion) clear();
            else pendingClear.current = true;
        });
    };

    // An impulse, so a second wrong code adds to a shake still running and typing lets it settle.
    const shake = useStableHandler(() => {
        if (springs.reduceMotion) return;
        const spring = withBounce(springs.followAt(SHAKE.response), SHAKE.bounce);
        const pace = Math.sqrt((spring as { stiffness?: number }).stiffness ?? 0);
        const speed = x.getVelocity();
        const push = SHAKE.size * SHAKE_KICK * pace * (speed > 0 ? 1 : -1);
        const run = animate(x, 0, { ...spring, velocity: speed + push, restDelta: STILL, restSpeed: STILL * pace });
        void ended(run, x).then((over) => {
            if (over && live.current && pendingClear.current) clear();
        });
    });
    // Drawn wrong from the start it stands still: only a code that turns wrong shakes.
    const was = useRef(status);
    useEffect(() => {
        if (status === "error" && was.current !== "error") shake();
        was.current = status;
    }, [status, shake]);
    useEffect(() => () => x.stop(), [x]);

    // form.reset() fires no input event, and React keeps the value attribute on the
    // current code, so an uncontrolled field resets itself.
    useFormReset(input, () => {
        if (valueProp !== undefined) return;
        pendingClear.current = false;
        setOwn(clean(defaultValue));
    });

    // A key that can never be kept is stopped before it replaces a selected character.
    useEffect(() => {
        const el = input.current;
        if (!el) return;
        const guard = (event: InputEvent) => {
            if (event.inputType === "insertText" && event.data && !event.data.replace(ALLOWED[mode], "")) event.preventDefault();
        };
        el.addEventListener("beforeinput", guard);
        return () => el.removeEventListener("beforeinput", guard);
    }, [mode]);

    // Native caret moves (mouse drag, Up and Down) reach React's onSelect late or not at all.
    useEffect(() => {
        if (!sel) return;
        const onChange = () => sync();
        // A field's own selectionchange does not leave a shadow root.
        const root = ownerRoot(input.current);
        root.addEventListener("selectionchange", onChange);
        return () => root.removeEventListener("selectionchange", onChange);
    });

    const keyDown = (event: KeyboardEvent<HTMLInputElement>) => {
        onKeyDown?.(event);
        if (event.key !== "Backspace" && event.key !== "Delete") inserting.current = false;
        if (event.defaultPrevented || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
        const at = sel ? sel[0] : value.length;
        const to = { ArrowLeft: at - 1, ArrowRight: at + 1, Home: 0, End: value.length }[event.key];
        if (to === undefined) return;
        event.preventDefault();
        place(to);
    };

    const paste = (event: ClipboardEvent<HTMLInputElement>) => {
        onPaste?.(event);
        if (event.defaultPrevented) return;
        event.preventDefault();
        if (locked || disabled) return;
        const text = event.clipboardData.getData("text").replace(ALLOWED[mode], "");
        if (!text) return;
        // A whole code replaces what is there; a part goes in at the caret.
        const [start, end] = sel ?? [value.length, value.length];
        const next = text.length >= length ? text.slice(0, length) : (value.slice(0, start) + text + value.slice(end)).slice(0, length);
        edit(next, text.length >= length ? length : start + text.length);
    };

    // The input lies over the cells, so a press picks the cell nearest the pointer.
    const click = (event: MouseEvent<HTMLInputElement>) => {
        onClick?.(event);
        if (event.defaultPrevented) return;
        inserting.current = false;
        const boxes = cells.current.flatMap((cell) => (cell ? [cell.getBoundingClientRect()] : []));
        const [first, last] = [boxes[0], boxes[boxes.length - 1]];
        const { clientX: x, clientY: y } = event;
        // A click a <label> forwards lands outside the cells, so the focus placement stands.
        if (!first || y < first.top || y > first.bottom || x < first.left || x > last.right) return;
        let best = 0;
        let distance = Infinity;
        boxes.forEach((box, i) => {
            const d = Math.abs(x - (box.left + box.right) / 2);
            if (d < distance) [best, distance] = [i, d];
        });
        place(best);
    };

    const [start, end] = sel ?? [-1, -1];
    const statusMark =
        busy ? <span className="beySpinner" />
        : status === "success" ? <CheckGlyph />
        : status === "error" ? <AlertGlyph />
        : null;

    const items = Array.from({ length }, (_, i) => i).flatMap((i) => {
        const char = value[i];
        const active = start === end ? i === start : i >= start && i < end;
        return [
            group && i > 0 && i % group === 0 ? <span key={`s${i}`} className="beyOtp__sep" /> : null,
            <span
                key={i}
                ref={(node) => {
                    cells.current[i] = node;
                }}
                className="beyOtp__cell"
                data-filled={char !== undefined || undefined}
                data-active={active || undefined}
            >
                {char !== undefined ? (mask ? "\u25CF" : char) : (active && !locked ? <span className="beyOtp__caret" /> : null)}
            </span>,
        ];
    });

    return (
        <div
            className={cx("beyOtp", field.invalid && "beyOtp--invalid", readOnly && "beyOtp--readonly", disabled && "deactive", className)}
            style={style}
            data-bey-status={status !== "idle" ? status : undefined}
        >
            <div className="beyOtp__field">
                <motion.div className="beyOtp__cells" aria-hidden="true" style={{ x }}>
                    {items}
                </motion.div>
                <input
                    aria-label={field.labelId ? undefined : label}
                    {...rest}
                    ref={setInput}
                    type={mask ? "password" : "text"}
                    id={field.id}
                    value={value}
                    onChange={(event) => {
                        const raw = event.target.value;
                        const next = clean(raw);
                        const caret = (event.target.selectionStart ?? next.length) - (raw.length - next.length);
                        edit(next, Math.max(0, caret));
                    }}
                    inputMode={mode === "numeric" ? "numeric" : "text"}
                    pattern={mode === "numeric" ? `[0-9]{${length}}` : `[A-Za-z0-9]{${length}}`}
                    maxLength={length}
                    autoComplete={autoComplete}
                    autoCapitalize={mode === "numeric" ? "off" : "characters"}
                    autoCorrect="off"
                    spellCheck={false}
                    required={field.required}
                    aria-describedby={field.describedBy}
                    aria-invalid={field.invalid || undefined}
                    aria-busy={busy || undefined}
                    disabled={disabled}
                    readOnly={locked}
                    className="beyOtp__control"
                    onFocus={(event) => {
                        onFocus?.(event);
                        inserting.current = false;
                        // After the browser's own select-all on a Tab in.
                        queueMicrotask(() => place(value.length));
                    }}
                    onBlur={(event) => {
                        onBlur?.(event);
                        setSel(null);
                    }}
                    onSelect={(event) => {
                        onSelect?.(event);
                        sync();
                    }}
                    onKeyDown={keyDown}
                    onPaste={paste}
                    onClick={click}
                    onCompositionStart={(event) => {
                        onCompositionStart?.(event);
                        composing.current = true;
                    }}
                    onCompositionEnd={(event) => {
                        onCompositionEnd?.(event);
                        composing.current = false;
                        sync();
                    }}
                />
            </div>
            <span className="beyOtp__status" aria-hidden="true">{statusMark}</span>
        </div>
    );
}
