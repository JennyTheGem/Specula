"use client";

import { useEffect, useRef, useState, type ComponentProps, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode, type Ref } from "react";

import { renderIcon } from "../../icon/renderIcon";
import { useDisabled, useStopWhenOff } from "../../state/disabled";
import { useStatus, type Status } from "../../state/status";
import { FOLLOW_RESPONSE } from "../../animate/springs";
import { useGlideTo } from "../../animate/useGlideTo";
import { useFieldControl } from "../field/fieldContext";
import { cx, composing, isDev } from "../../utils";
import { defaultParse, defers, GRAB, labelRoom, lightTicks, sliderScale, statusMark, Ticks, toTicks, touchIntent, type SliderMark, type SliderOrientation, type SliderVariant, type TrackPoint } from "./sliderParts";
import { pastEnd, useStretch } from "./useStretch";
import "./slider.css";

export type { SliderMark, SliderOrientation, SliderVariant };

export type SliderProps = {
    /** Controlled. A reset or another control moves the thumb there too, even mid drag. */
    value: number;
    /** Called on every step the value moves, only when it actually changes. */
    onValueChange: (value: number) => void;
    /** Called once a drag ends or a key is released. Returning a promise shows loading, then success or error. */
    onValueCommit?: (value: number) => void | Promise<unknown>;
    /** Lowest value. */
    min?: number;
    /** Highest value. Always reachable, even when the step does not divide the range. */
    max?: number;
    /** Snap interval. Its decimals set how the value is shown. */
    step?: number;
    /** The PageUp / PageDown jump. Defaults to about a tenth of the range. */
    pageStep?: number;
    /** Text for the shown value and for screen readers ("40%", "12:30"). */
    format?: (value: number) => string;
    /** Set to false to hide the value next to the track. */
    showValue?: boolean;
    /** The shown value becomes a button: press it to type a value. Enter or leaving the field sets it, Escape cancels. */
    editable?: boolean;
    /** Reads typed text as a value, for a format that is not the plain number. Defaults to the first number in it. */
    parse?: (text: string) => number;
    /** Names the typed field and the button that opens it. */
    editLabel?: string;
    /** minimal: a thin track, the thumb shows on hover and focus. classic: the thumb always shows. bar: a tall pill, the fill is the value. inset: one quiet pill holding the label, the track and the value, with a bright slim thumb. timeline: a media scrubber, one line that thickens under the pointer and an upright oval thumb that shows on hover, focus and drag. */
    variant?: SliderVariant;
    /** Paints the whole track as a gradient through these CSS colours, first at min, last at max, and draws the thumb as a ring that shows the colour under it. For colour, temperature or tint. variant and tone are ignored. */
    gradient?: string[];
    /** A second, quieter fill from min to this value, behind the fill: how much of a video has loaded, or a download's progress
     *  under a playhead. Clamped to the scale. Every look but inset and gradient draws it. */
    buffered?: number;
    /** accent paints the fill, thumb and reached ticks in the accent colour. */
    tone?: "neutral" | "accent";
    /** Ticks along the track: true for one per step, or the values to mark, each with an optional label. */
    marks?: boolean | SliderMark[];
    /** below hangs the ticks under the track, track draws them as short lines on it and hides the ones the value has passed.
     *  Labels go underneath either way. */
    markPlacement?: "below" | "track";
    /** An icon name or any node, decorative. Before the track, or inside the bar. */
    icon?: ReactNode;
    /** How far, in px, the track gives when dragged past either end. The value stays at the end, and the value and icon beside it
     *  move along. 0 for none. */
    stretch?: number;
    /** How much the track swings past rest as it springs back from a stretch, at the speed it was let go: 0 none, toward 1 more. */
    stretchBounce?: number;
    /** Seconds the thumb takes to glide to a tap, a key or a value the app sets, from where it is drawn. A drag is 1:1, and the value itself changes at once. 0 for none, such as for a value that runs on its own. */
    response?: number;
    /** vertical stands the track up: the icon above, the value below, ticks to the right. It is 160px tall; set a height to change
     *  it. Inset is horizontal only. */
    orientation?: SliderOrientation;
    /** Greyed and out of the tab order. */
    disabled?: boolean;
    /** Marks the value as failing validation. A Field with an error sets it. */
    invalid?: boolean;
    /** Focusable and announced, but the value cannot be changed. */
    readOnly?: boolean;
    /** Names the slider when it is not inside a Field. */
    label?: string;
    /** Externally driven status. An async onValueCommit drives this on its own. */
    status?: Status;
    /** Announced when an async commit settles. Set to "" to stay silent. */
    successLabel?: string;
    /** Announced when it fails. */
    errorLabel?: string;
    className?: string;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "children" | "ref" | "role" | "onChange" | "defaultValue">;

// Controlled: renders from `value`, so a reset or another control moving the same
// setting moves the thumb too, even mid drag. Only what is drawn glides there, see useGlideTo.
export default function Slider({
    value,
    onValueChange,
    onValueCommit,
    min = 0,
    max = 100,
    step = 1,
    pageStep,
    format,
    showValue = true,
    editable = false,
    parse = defaultParse,
    editLabel = "Type a value",
    variant = "minimal",
    gradient,
    buffered,
    tone = "neutral",
    marks,
    markPlacement = "below",
    icon,
    stretch = 12,
    stretchBounce = 0.6,
    response = FOLLOW_RESPONSE,
    orientation = "horizontal",
    disabled: disabledProp = false,
    invalid: invalidProp = false,
    readOnly = false,
    label,
    status: statusProp,
    successLabel = "Updated",
    errorLabel = "Could not update, try again",
    className,
    style,
    onKeyDown,
    onKeyUp,
    ref,
    ...rest
}: SliderProps) {
    const disabled = useDisabled(disabledProp);
    const field = useFieldControl({ id: rest.id, invalid: invalidProp, "aria-describedby": rest["aria-describedby"] });
    const trackRef = useRef<HTMLDivElement>(null);
    const { status, observe } = useStatus(statusProp, { success: successLabel, error: errorLabel }, trackRef);
    const busy = status === "loading";
    const blocked = disabled || readOnly || busy;
    const [dragging, setDragging] = useState(false);
    // The value a gesture started from, null between gestures, and the last value sent.
    const start = useRef<number | null>(null);
    const last = useRef(value);
    // Where on the thumb it was grabbed, so a press on it never jumps it.
    const grab = useRef(0);
    // A pointer is down on the track, and where a touch went down until it is a drag, a scroll or a tap.
    // Refs, so an event right after a press never reads stale state; dragging only paints.
    const pressed = useRef(false);
    const touchDown = useRef<TrackPoint | null>(null);

    const { decimals, snap, show, at, keyDelta, widest } = sliderScale({ min, max, step, pageStep, format });
    const current = snap(value);
    const text = show(current);
    const percent = at(current);
    // Marks all out of range leave none, and keep no room below.
    const ticks = marks ? toTicks(marks, min, max, step, decimals) : [];
    const ticked = ticks.length > 0;
    const labelled = ticks.some((t) => t.label);
    const colors = gradient?.length ? gradient : null;
    const look = colors ? "gradient" : variant;
    const bar = look === "bar";
    const inset = look === "inset";
    const vertical = orientation === "vertical" && !inset;
    // No shown value, nothing to edit.
    const edit = editable && showValue;
    // The end colours sit under the thumb's centre at min and max, the caps past them stay solid.
    const paint = colors && `linear-gradient(${vertical ? "to top" : "to right"}, ${colors.map((c, i) => `${c}${i === 0 ? " var(--bey-slider-cap)" : i === colors.length - 1 ? " calc(100% - var(--bey-slider-cap))" : ""}`).join(", ")})`;
    const glyph = icon === undefined ? null : renderIcon(icon);

    const labelledBy = rest["aria-labelledby"] ?? field.labelId;
    const named = labelledBy !== undefined || label !== undefined || rest["aria-label"] !== undefined;
    useEffect(() => {
        if (isDev && !named) console.warn("[Slider] has no `label` and no Field around it, so it is announced as an unnamed slider.");
    }, [named]);
    useEffect(() => {
        if (isDev && inset && orientation === "vertical") console.warn("[Slider] inset is horizontal only, so orientation=\"vertical\" is ignored.");
    }, [inset, orientation]);

    const { pointOf, press, pullTo, letGo } = useStretch({ track: trackRef, stretch, bounce: stretchBounce, vertical, inset, edit });

    const glide = useGlideTo([percent], {
        near: trackRef,
        response,
        draw: ([place]) => {
            const el = trackRef.current;
            if (!el) return;
            el.style.setProperty("--bey-slider-at", `${place}%`);
            lightTicks(el, ticks, at, 0, place);
        },
    });

    // Past an end the value stays put and the track gives.
    const pull = (point: TrackPoint, t: number) => pullTo(pastEnd(point.pos - grab.current, point.length), point.length, t);

    // Moves inside one step change nothing, so they send nothing.
    const change = (next: number, drag = false) => {
        if (next === last.current) return;
        last.current = next;
        if (drag) glide.follow([at(next)]);
        else glide.letGo();
        onValueChange(next);
    };

    const commit = () => {
        const from = start.current;
        start.current = null;
        if (from !== null && last.current !== from) observe(onValueCommit?.(last.current));
    };

    const handleKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
        onKeyDown?.(e);
        if (!(e.key in keyDelta) || e.defaultPrevented) return;
        e.preventDefault();
        if (blocked) return;
        last.current = current;
        start.current ??= current;
        change(snap(current + keyDelta[e.key]));
    };

    // A key released mid drag leaves the commit to the drag's end.
    const handleKeyUp = (e: KeyboardEvent<HTMLDivElement>) => {
        onKeyUp?.(e);
        if (e.key in keyDelta && !pressed.current) commit();
    };

    const valueAt = (pos: number, length: number) =>
        length ? snap(min + Math.max(0, Math.min(1, (pos - grab.current) / length)) * (max - min)) : current;

    // A press on the thumb keeps where it was grabbed, a press on the bare track jumps.
    // Where the thumb will be counts before where it is on its way, so a second tap on one spot changes nothing.
    const grabAt = (pos: number, length: number, radius: number) => {
        const offset = (place: number) => pos - (place / 100) * length;
        const place = [percent, glide.places()[0]].find((p) => Math.abs(offset(p)) <= radius);
        if (place !== undefined && place !== percent) glide.grip(0);
        grab.current = place === undefined ? 0 : offset(place);
    };

    // Pointer capture keeps the drag on the track and drops it if the element unmounts.
    // A touch moves nothing until it is a drag or a tap, so a scroll that starts on the track changes nothing.
    const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
        if (blocked || e.button !== 0) return;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        const point = pointOf(e);
        press();
        last.current = current;
        start.current = current;
        pressed.current = true;
        if (defers(e)) {
            touchDown.current = point;
            return;
        }
        setDragging(true);
        grabAt(point.pos, point.length, e.pointerType === "mouse" ? GRAB.mouse : GRAB.touch);
        change(valueAt(point.pos, point.length));
        pull(point, e.timeStamp);
    };

    const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
        if (!pressed.current) return;
        const point = pointOf(e);
        const down = touchDown.current;
        if (down) {
            const intent = touchIntent(down, point);
            if (!intent) return;
            // The browser's scroll: neither a drag nor a tap.
            if (intent === "scroll") return endDrag();
            touchDown.current = null;
            grabAt(down.pos, point.length, GRAB.touch);
            setDragging(true);
        }
        change(valueAt(point.pos, point.length), !down);
        pull(point, e.timeStamp);
    };

    const endDrag = (e?: { timeStamp: number }) => {
        if (!pressed.current) return;
        pressed.current = false;
        touchDown.current = null;
        setDragging(false);
        glide.letGo();
        letGo(e?.timeStamp);
        commit();
    };
    useStopWhenOff(disabled || readOnly, () => endDrag());

    // A touch that never became a drag or a scroll was a tap: it lands where it went down.
    const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
        const down = touchDown.current;
        if (down) {
            const { length } = pointOf(e);
            grabAt(down.pos, length, GRAB.touch);
            change(valueAt(down.pos, length));
        }
        endDrag(e);
    };

    // A typed value lands like a key press: one change, then one commit.
    const setTyped = (n: number) => {
        if (blocked || !Number.isFinite(n)) return;
        const next = snap(n);
        if (next === current) return;
        last.current = next;
        onValueChange(next);
        observe(onValueCommit?.(next));
    };

    const mark = statusMark(status);
    // The slot is kept whenever a value or a status can show, so the box never changes size.
    // An editable value lies over it, so the track keeps the same length either way.
    const slot = showValue || onValueCommit !== undefined || statusProp !== undefined;
    const room = vertical && labelled ? { "--bey-slider-room": labelRoom(ticks) } : undefined;

    // The bar draws its icon twice, the fill's copy clipped with it, so it reads on both.
    const barIcon = glyph && bar ? <span className="beySlider__barIcon" aria-hidden="true">{glyph}</span> : null;

    const slider = (
        <div
            aria-label={labelledBy ? undefined : label}
            {...rest}
            style={{ ...(edit ? undefined : style), ...room, ...(paint ? { "--bey-slider-gradient": paint } : undefined) } as CSSProperties}
            ref={ref}
            id={field.id}
            role="slider"
            tabIndex={disabled ? undefined : 0}
            aria-labelledby={labelledBy}
            aria-describedby={field.describedBy}
            aria-valuemin={min}
            aria-valuemax={max}
            aria-valuenow={current}
            aria-valuetext={format ? text : undefined}
            aria-orientation={vertical ? "vertical" : undefined}
            aria-disabled={disabled || undefined}
            aria-invalid={field.invalid || undefined}
            aria-readonly={readOnly || undefined}
            aria-busy={busy || undefined}
            data-bey-status={status !== "idle" ? status : undefined}
            className={cx(
                "beySlider",
                `beySlider--${look}`,
                tone === "accent" && !colors && "beySlider--accent",
                ticked && "beySlider--ticks",
                labelled && "beySlider--labels",
                ticked && markPlacement === "track" && "beySlider--onTrack",
                vertical && "beySlider--vertical",
                readOnly && "beySlider--readonly",
                field.invalid && "beySlider--invalid",
                dragging && "beySlider--dragging",
                busy && "beySlider--busy",
                disabled && "deactive",
                !edit && className,
            )}
            onKeyDown={handleKeyDown}
            onKeyUp={handleKeyUp}
        >
            {glyph && !bar && <span className="beySlider__icon" aria-hidden="true">{glyph}</span>}
            {/* Shown inside the pill; the name itself comes from label or the Field. */}
            {inset && label && <span className="beySlider__insetLabel" aria-hidden="true">{label}</span>}
            {/* Pointer only: the keys are handled by the slider around it. */}
            <div
                ref={trackRef}
                role="presentation"
                className="beySlider__track"
                style={{ "--bey-slider-at": `${percent}%` } as CSSProperties}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={endDrag}
                onLostPointerCapture={endDrag}
            >
                {/* What the track draws, stretched past an end without moving the box the pointer is measured on. */}
                <span className="beySlider__band">
                    <span className="beySlider__rail">{barIcon}</span>
                    {buffered !== undefined && (
                        <span className="beySlider__rail beySlider__buffer" style={{ "--bey-slider-buffer": `${!Number.isNaN(buffered) ? at(Math.min(max, Math.max(min, buffered))) : 0}%` } as CSSProperties} />
                    )}
                    {ticked && <Ticks ticks={ticks} min={min} max={max} at={at} on={(v) => v <= current} />}
                    {inset ? (
                        <span className="beySlider__pill">
                            <span className="beySlider__fill" />
                            <span className="beySlider__thumb" />
                        </span>
                    ) : (
                        <span className="beySlider__fill">{barIcon}</span>
                    )}
                    {!bar && !inset && <span className="beySlider__thumb" />}
                </span>
            </div>
            {/* The slider announces its value itself, so the shown copy is hidden. */}
            {slot && (
                <span className="beySlider__value" aria-hidden="true">
                    {showValue && <span className="beySlider__widest">{widest}</span>}
                    {showValue && !edit && <span className="beySlider__text">{text}</span>}
                    {mark && <span className="beySlider__mark">{mark}</span>}
                </span>
            )}
        </div>
    );

    if (!edit) return slider;
    // Beside the slider, not in it: a slider's children are not reachable controls. It lies over the slider's value slot.
    // Each dims itself when disabled: a dimmed wrapper would dim the slider twice.
    return (
        <div className={cx("beySliderEdit", className)} style={{ ...room, ...style } as CSSProperties}>
            {slider}
            <ValueField text={text} widest={widest} raw={String(current)} label={editLabel} disabled={disabled} blocked={blocked} parse={parse} onSet={setTyped} />
        </div>
    );
}

type ValueFieldProps = {
    text: string;
    widest: string;
    raw: string;
    label: string;
    disabled: boolean;
    blocked: boolean;
    parse: (text: string) => number;
    onSet: (value: number) => void;
};

/** The shown value as a button that turns into a text field in place. */
function ValueField({ text, widest, raw, label, disabled, blocked, parse, onSet }: ValueFieldProps) {
    const [editing, setEditing] = useState(false);
    const input = useRef<HTMLInputElement>(null);
    const button = useRef<HTMLButtonElement>(null);
    // Set once a close is under way, so the blur that follows does not apply it again.
    const closing = useRef(false);
    const refocus = useRef(false);
    // The text it opened with: left as is, it sets nothing, so a press on the track that blurs it is not undone.
    const opened = useRef("");

    useEffect(() => {
        if (editing) {
            input.current?.focus();
            input.current?.select();
        } else if (refocus.current) {
            refocus.current = false;
            button.current?.focus();
        }
    }, [editing]);

    const close = (apply: boolean, back: boolean) => {
        if (closing.current) return;
        closing.current = true;
        if (apply && input.current && input.current.value !== opened.current) onSet(parse(input.current.value));
        refocus.current = back;
        setEditing(false);
    };

    // Both sit on a hidden copy of the widest text, so neither a new value nor opening the field resizes anything.
    const field = editing ? (
            <input
                ref={input}
                className="beySlider__input"
                // One character wide on its own, so the hidden text sizes the box, not the field.
                size={1}
                inputMode="decimal"
                defaultValue={raw}
                aria-label={label}
                onBlur={() => close(true, false)}
                onKeyDown={(e) => {
                    if (composing(e)) return;
                    if (e.key === "Enter") {
                        // Or the same press activates the button focus returns to, reopening it.
                        e.preventDefault();
                        close(true, true);
                    }
                    else if (e.key === "Escape") {
                        // Escape belongs to the field here, not to a dialog around it.
                        e.preventDefault();
                        e.stopPropagation();
                        close(false, true);
                    }
                }}
            />
    ) : (
        <button
            ref={button}
            type="button"
            className={cx("beySlider__edit", disabled && "deactive")}
            disabled={disabled}
            aria-disabled={blocked && !disabled ? true : undefined}
            aria-label={`${label}, ${text}`}
            onClick={() => {
                if (blocked) return;
                closing.current = false;
                opened.current = raw;
                setEditing(true);
            }}
        >
            <span className="beySlider__editText">{text}</span>
        </button>
    );

    return (
        <span className="beySlider__valueBox">
            <span className="beySlider__sizer" aria-hidden="true">{widest}</span>
            {field}
        </span>
    );
}
