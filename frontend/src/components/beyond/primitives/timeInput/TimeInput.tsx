"use client";

import { useEffect, useRef, useState, type ComponentProps, type CSSProperties, type Ref } from "react";

import { announce } from "../../state/announce";
import { useDisabled, useStopWhenOff } from "../../state/disabled";
import type { Status } from "../../state/status";
import { AlertGlyph, CheckGlyph, ClockGlyph } from "../../icon/statusGlyphs";
import { FieldContext, useFieldControl } from "../field/fieldContext";
import Listbox from "../listbox/Listbox";
import Popover from "../popover/Popover";
import { cx, firstInvalid, useFormReset, isDev } from "../../utils";
import { outsideRange, slotsOf, timeLabel, type Segment } from "./segments";
import { useTimeList } from "./useTimeList";
import { useTimeSegments } from "./useTimeSegments";
import "../input/input.css";
import "./timeInput.css";

export type TimeInputProps = {
    /** The time as "HH:MM" in 24 hours, or "HH:MM:SS" with a step under 60. "" for none. */
    value?: string;
    /** The starting time as "HH:MM" in 24 hours, or "HH:MM:SS" with a step under 60. */
    defaultValue?: string;
    /** Called with a full time, or "" once a segment is cleared. */
    onValueChange?: (value: string) => void;
    /** Earliest and latest time, as "HH:MM". A min after max is a range across midnight. Outside them the field is invalid and will not submit. */
    min?: string;
    /** The latest time. A min after max spans midnight. Outside the range the field is invalid. */
    max?: string;
    /** Seconds per arrow step: 900 steps the minutes by 15. Under 60 adds a seconds segment stepped by it. */
    step?: number;
    /** 12 shows an AM/PM segment. Defaults to the locale's own habit. The value is 24 hours either way. */
    hourCycle?: 12 | 24;
    /** The clock button and its list of times. */
    picker?: boolean;
    /** Minutes between the times in the list. Only times inside min and max are listed. */
    pickerInterval?: number;
    /** Submits the value with a form. */
    name?: string;
    /** Greyed, out of the tab order, not submitted. */
    disabled?: boolean;
    /** Focusable and announced, but nothing can be typed or picked. */
    readOnly?: boolean;
    /** Blocks form submit until the time is complete. A required Field sets it for you. */
    required?: boolean;
    /** Marks the value as failing validation. Inside a Field, its `error` does this. */
    invalid?: boolean;
    /** Names the field when no Field does. */
    label?: string;
    /** Externally driven. Loading blocks typing and picking but keeps focus. */
    status?: Status;
    /** Each segment's name. */
    segmentLabels?: Partial<Record<Segment, string>>;
    /** The morning period as shown and read. */
    amLabel?: string;
    /** The afternoon period as shown and read. */
    pmLabel?: string;
    /** Read for an empty segment. */
    emptyLabel?: string;
    /** Names the clock button and the list it opens. */
    pickerLabel?: string;
    /** Announced when a required time blocks submit. */
    missingLabel?: string;
    /** Announced when a time outside min and max blocks submit. */
    outsideLabel?: string;
    id?: string;
    "aria-describedby"?: string;
    className?: string;
    style?: CSSProperties;
    ref?: Ref<HTMLSpanElement>;
} & Omit<ComponentProps<"span">, "children" | "ref" | "role" | "onChange" | "defaultValue">;

/**
 * A time typed as hour, minute, optional second and AM/PM segments, or picked from a
 * list. Each segment is a spin button: digits fill it, the arrow keys step it.
 */
export default function TimeInput({
    value: valueProp,
    defaultValue = "",
    onValueChange,
    min,
    max,
    step,
    hourCycle,
    picker = true,
    pickerInterval = 30,
    name,
    disabled: disabledProp = false,
    readOnly = false,
    required: requiredProp,
    invalid: invalidProp,
    label,
    status = "idle",
    segmentLabels,
    amLabel = "AM",
    pmLabel = "PM",
    emptyLabel = "Empty",
    pickerLabel = "Choose time",
    missingLabel = "Enter a time",
    outsideLabel = "This time is out of range",
    id,
    "aria-describedby": describedByProp,
    className,
    style,
    ref,
    ...rest
}: TimeInputProps) {
    const disabled = useDisabled(disabledProp);
    const controlled = valueProp !== undefined;
    const [own, setOwn] = useState(defaultValue);
    const value = controlled ? valueProp : own;
    const outside = outsideRange(value, min, max);
    const [missing, setMissing] = useState(false);
    const field = useFieldControl({ id, invalid: invalidProp || outside || missing, required: requiredProp, "aria-describedby": describedByProp });
    const busy = status === "loading";
    const locked = disabled || readOnly || busy;

    const [open, setOpen] = useState(false);
    useStopWhenOff(disabled || readOnly, () => setOpen(false));
    const native = useRef<HTMLInputElement>(null);

    const named = Boolean(label || field.labelId || rest["aria-label"] || rest["aria-labelledby"]);
    useEffect(() => {
        if (isDev && !named) console.warn("[TimeInput] has no Field or `label`, so its segments are announced without the field's name.");
    }, [named]);

    // Blocks submit while incomplete and required, or outside min and max.
    useEffect(() => {
        native.current?.setCustomValidity(outside ? outsideLabel : "");
    });

    const segments = useTimeSegments({
        value,
        onCommit: (next) => {
            setMissing(false);
            if (!controlled) setOwn(next);
            onValueChange?.(next);
        },
        step,
        hourCycle,
        id: field.id,
        invalid: field.invalid,
        required: field.required,
        describedBy: field.describedBy,
        disabled,
        readOnly,
        locked,
        pending: busy,
        segmentLabels,
        amLabel,
        pmLabel,
        emptyLabel,
    });
    const { shape } = segments;

    // form.reset() fires no input event, so an uncontrolled field resets itself.
    const initial = useRef(defaultValue);
    useFormReset(native, () => {
        setMissing(false);
        segments.reset(controlled ? undefined : initial.current);
        if (!controlled) setOwn(initial.current);
    });

    const slots = picker ? slotsOf(pickerInterval, shape, min, max) : [];
    const { ref: listRef, focus: slotFocus, reset: placeAgain } = useTimeList(slots, value);
    const pick = (time: string) => {
        placeAgain();
        setOpen(false);
        segments.pick(time);
    };

    const statusMark =
        busy ? <span className="beySpinner" />
        : status === "success" ? <CheckGlyph />
        : status === "error" ? <AlertGlyph />
        : null;

    return (
        <span
            aria-labelledby={field.labelId}
            aria-label={field.labelId ? undefined : label}
            {...rest}
            ref={ref}
            role="group"
            aria-describedby={field.describedBy}
            aria-busy={busy || undefined}
            className={cx(
                "beyInput",
                "beyTimeInput",
                field.invalid && "beyInput--invalid",
                readOnly && "beyInput--readonly",
                disabled && "deactive",
                className,
            )}
            style={style}
            data-bey-status={status !== "idle" ? status : undefined}
        >
            {segments.render()}
            {picker ? (
                <Popover open={open} onOpenChange={(next) => { placeAgain(); setOpen(next); }} side="bottom" align="end">
                    <Popover.Trigger
                        tone="ghost"
                        size="sm"
                        className="beyTimeInput__open"
                        icon={<ClockGlyph />}
                        label={pickerLabel}
                        status={status}
                        disabled={disabled || readOnly}
                    />
                    <Popover.Content label={pickerLabel} initialFocus={slotFocus} className="beyTimeInput__panel">
                        {/* The list is not the Field's control. */}
                        <FieldContext.Provider value={null}>
                            <Listbox
                                ref={listRef}
                                className="beyTimeInput__slots"
                                label={pickerLabel}
                                options={slots.map((t) => ({ value: t, label: timeLabel(t, shape, amLabel, pmLabel) }))}
                                value={slots.includes(value) ? [value] : []}
                                onValueChange={([time]) => { if (time) pick(time); }}
                                readOnly={locked}
                            />
                        </FieldContext.Provider>
                    </Popover.Content>
                </Popover>
            ) : (
                statusMark && <span className="beyInput__status" aria-hidden="true">{statusMark}</span>
            )}
            {(name || field.required) && (
                <input
                    ref={native}
                    // Submits and validates with the form. The segments are the control, onInvalid hands them the error.
                    hidden
                    name={name}
                    value={value}
                    onChange={() => {}}
                    required={field.required}
                    disabled={disabled}
                    onInvalid={(event) => {
                        event.preventDefault();
                        if (!outside) setMissing(true);
                        if (!firstInvalid(event.currentTarget)) return;
                        segments.focusEmpty(event.currentTarget.parentElement);
                        announce(outside ? outsideLabel : missingLabel, "assertive", event.currentTarget);
                    }}
                />
            )}
        </span>
    );
}
