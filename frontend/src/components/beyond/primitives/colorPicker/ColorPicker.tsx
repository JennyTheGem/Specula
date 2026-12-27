"use client";

import {
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
    type ComponentProps,
    type CSSProperties,
    type KeyboardEvent,
    type PointerEvent,
    type Ref,
} from "react";

import { FOLLOW_RESPONSE } from "../../animate/springs";
import { useGlideTo } from "../../animate/useGlideTo";
import { EyedropperGlyph } from "../../icon/statusGlyphs";
import { useEyeDropper } from "../../media/useEyeDropper";
import Button from "../button/Button";
import ButtonGroup from "../button/ButtonGroup";
import { FieldContext, useFieldControl } from "../field/fieldContext";
import { clamp01, hexToHsva, hsvaToHex, hsvToHex, parseHex, type Hsva } from "./color";
import { useHydrated } from "../../state/useHydrated";
import { useDisabled, useStopWhenOff } from "../../state/disabled";
import { cx, composing } from "../../utils";
import "./colorPicker.css";

export type ColorPickerProps = {
    /** Controlled. #rrggbb, or #rrggbbaa while opacity is below 100%. */
    value: string;
    /** Fires live while dragging. */
    onValueChange: (hex: string) => void;
    /** At most one onValueChange per this many ms, for a costly handler such as recolouring a page. The thumbs stay live and the
     *  last value always lands before onValueCommit. */
    throttle?: number;
    /** Fires once a drag ends, a key is released, or a hex or sampled colour lands. Save here. */
    onValueCommit?: (hex: string) => void;
    /** Shows the opacity track and allows 8 digit hex. Off, the value stays opaque. */
    alpha?: boolean;
    /** Seconds a thumb takes to glide to a tap, a key or a value the app sets, from where it is drawn. A drag is 1:1, and the value itself changes at once. 0 for none. */
    response?: number;
    /** Preset colours, like saved or brand colours, as a row of swatches. Each is named by its label, or its hex without one.
     *  Picking one applies and commits it. */
    swatches?: (string | ColorSwatch)[];
    /** Names the swatch row. */
    swatchesLabel?: string;
    /** Greyed and out of the tab order. */
    disabled?: boolean;
    /** Marks the value as failing validation. A Field's error sets it too. */
    invalid?: boolean;
    /** Focusable and announced, but the value cannot be changed. */
    readOnly?: boolean;
    /** Names the picker when it is not inside a Field. */
    label?: string;
    /** Names the hue control. */
    hueLabel?: string;
    /** Names the color area. */
    areaLabel?: string;
    /** Names the opacity control. */
    alphaLabel?: string;
    /** Names the hex field. */
    hexLabel?: string;
    /** Names the eyedropper button. */
    eyedropperLabel?: string;
    /** true while the eyedropper samples the screen, then false. A panel holding the picker can step aside, so it does not cover what is sampled. */
    onPickingChange?: (picking: boolean) => void;
    /** Screen reader text for each axis. */
    formatHue?: (degrees: number) => string;
    /** Formats the screen reader text for the color area's saturation and brightness. */
    formatArea?: (saturation: number, brightness: number) => string;
    /** Formats the screen reader text for the opacity axis. */
    formatAlpha?: (percent: number) => string;
    className?: string;
    ref?: Ref<HTMLDivElement>;
    // `id` goes to the hex field, so a <label htmlFor> focuses it.
} & Omit<ComponentProps<"div">, "children" | "ref" | "role" | "onChange" | "defaultValue">;

export type ColorSwatch = { value: string; label?: string };

type Axis = "hue" | "area" | "alpha";
type Grab = { axis: Axis; x: number; y: number; deg: number };

// The places of placesOf each axis moves.
const SLOTS: Record<Axis, number[]> = { hue: [0], area: [1, 2], alpha: [3] };

const SPECTRUM = `conic-gradient(${[0, 60, 120, 180, 240, 300, 360].map((h) => `hsl(${h} 100% 50%)`).join(", ")})`;

const round2 = (n: number) => Math.round(n * 100) / 100;
// Clockwise from the top, in degrees, around the middle of `rect`.
const angleAt = (rect: DOMRect, x: number, y: number) =>
    ((Math.atan2(x - (rect.left + rect.width / 2), rect.top + rect.height / 2 - y) * 180) / Math.PI + 360) % 360;
const pct = (n: number) => Math.round(n * 100);
// Where the thumbs sit: the hue in degrees, then across and down the square and along the opacity track, in percent.
const placesOf = ({ h, s, v, a }: Hsva) => [h, s * 100, (1 - v) * 100, a * 100];

// A drag or key press: where it started and where it is now. Kept out of render
// state, since a release can arrive before the last move has rendered.
function gestureTracker() {
    let from: string | null = null;
    let last = "";
    return {
        begin(hex: string) {
            if (from === null) from = last = hex;
        },
        move(hex: string) {
            if (from !== null) last = hex;
        },
        /** The value to commit, or null when nothing changed. */
        end(): string | null {
            const changed = from !== null && last !== from;
            from = null;
            return changed ? last : null;
        },
    };
}

// Hue ring around a saturation and brightness square, an opacity track, a hex
// field and a screen eyedropper. Controlled, emitting hex live.
export default function ColorPicker({
    value,
    onValueChange,
    onValueCommit,
    throttle = 0,
    response = FOLLOW_RESPONSE,
    alpha = true,
    swatches,
    swatchesLabel = "Swatches",
    disabled: disabledProp = false,
    invalid: invalidProp = false,
    readOnly = false,
    label = "Color",
    hueLabel = "Hue",
    areaLabel = "Saturation and brightness",
    alphaLabel = "Opacity",
    hexLabel = "Hex",
    eyedropperLabel = "Pick a color from the screen",
    onPickingChange,
    formatHue = (d) => `${d} degrees`,
    formatArea = (s, v) => `Saturation ${s}%, brightness ${v}%`,
    formatAlpha = (p) => `${p}%`,
    className,
    style,
    ref,
    ...rest
}: ColorPickerProps) {
    const disabled = useDisabled(disabledProp);
    const { id, ...own } = rest;
    const field = useFieldControl({ id, invalid: invalidProp, "aria-describedby": rest["aria-describedby"] });
    const blocked = disabled || readOnly;
    const eyedropper = useEyeDropper();
    const early = !useHydrated();

    // The axis held, and where on its thumb it was taken, so a press on the thumb never jumps it.
    const [drag, setDrag] = useState<Grab | null>(null);

    // HSV is the working state, not re-derived from the hex each render: a hex
    // roundtrip loses hue at zero saturation and saturation at black, which would
    // snap the thumbs while dragging through white or black. Only a value we did
    // not emit ourselves re-seeds it.
    const seed = (hex: string) => {
        const c = hexToHsva(hex);
        return alpha ? c : { ...c, a: 1 };
    };
    // Compared in the form we emit, so "#FFFFFFFF" and "#ffffff" are one value.
    const incoming = hsvaToHex(seed(value), alpha);
    const [hsva, setHsva] = useState<Hsva>(() => seed(value));
    const [lastEmitted, setLastEmitted] = useState(incoming);
    if (incoming !== lastEmitted) {
        setLastEmitted(incoming);
        // Black has no hue or saturation and grey no hue, so those thumbs stay where they are.
        const next = seed(value);
        setHsva(next.v === 0 ? { ...next, h: hsva.h, s: hsva.s } : next.s === 0 ? { ...next, h: hsva.h } : next);
    }

    const hueThumb = useRef<HTMLDivElement>(null);
    const areaThumb = useRef<HTMLDivElement>(null);
    const alphaThumb = useRef<HTMLDivElement>(null);
    const [hueAt, xAt, yAt, alphaAt] = placesOf(hsva);
    // Four springs, so each axis moves on its own. The colours show the value at once.
    const glide = useGlideTo([hueAt, xAt, yAt, alphaAt], {
        near: hueThumb,
        response,
        angle: 0,
        draw: ([h, x, y, a]) => {
            hueThumb.current?.style.setProperty("--bey-cp-angle", `${h}deg`);
            areaThumb.current?.style.setProperty("--bey-cp-x", `${x}%`);
            areaThumb.current?.style.setProperty("--bey-cp-y", `${y}%`);
            alphaThumb.current?.style.setProperty("--bey-cp-x", `${a}%`);
        },
    });

    const hex = hsvaToHex(hsva, alpha);
    const opaque = hsvToHex(hsva);

    // lastEmitted moves only on a real emission, so a parent still behind a
    // throttled value never re-seeds the thumbs.
    const onChange = useRef(onValueChange);
    useLayoutEffect(() => {
        onChange.current = onValueChange;
    });
    const emitter = useRef<{ timer?: ReturnType<typeof setTimeout>; pending: string | null }>({ pending: null });
    const flush = () => {
        const em = emitter.current;
        clearTimeout(em.timer);
        em.timer = undefined;
        const out = em.pending;
        if (out === null) return;
        em.pending = null;
        setLastEmitted(out);
        onChange.current(out);
    };
    // Emits at once, then the newest value at most once per window.
    const change = (out: string) => {
        const em = emitter.current;
        em.pending = out;
        if (throttle && em.timer !== undefined) return;
        flush();
        if (!throttle) return;
        em.timer = setTimeout(function tick() {
            em.timer = undefined;
            if (em.pending === null) return;
            flush();
            em.timer = setTimeout(tick, throttle);
        }, throttle);
    };
    useEffect(() => {
        const em = emitter.current;
        return () => {
            clearTimeout(em.timer);
            em.timer = undefined;
        };
    }, []);

    const [gesture] = useState(gestureTracker);
    const begin = () => gesture.begin(hex);
    const end = () => {
        flush();
        const out = gesture.end();
        if (out !== null) onValueCommit?.(out);
    };

    const update = (next: Hsva, dragged = false) => {
        if (blocked) return hex;
        if (dragged) glide.follow(placesOf(next));
        else glide.letGo();
        const out = hsvaToHex(next, alpha);
        setHsva(next);
        if (out !== hex) change(out);
        gesture.move(out);
        return out;
    };

    // One change that is already final: a typed hex or a sampled colour.
    const updateAndCommit = (next: Hsva) => {
        const out = update(next);
        flush();
        if (out !== hex) onValueCommit?.(out);
    };

    // Each axis handles pointers on its own box, which is also what it measures.
    const fromPointer = (axis: Axis, e: PointerEvent<HTMLDivElement>, { x, y, deg }: Grab): Hsva => {
        const rect = e.currentTarget.getBoundingClientRect();
        if (!rect.width) return hsva;
        if (axis === "hue") return { ...hsva, h: (angleAt(rect, e.clientX, e.clientY) - deg + 360) % 360 };
        if (axis === "area") {
            return {
                ...hsva,
                s: clamp01((e.clientX - x - rect.left) / rect.width),
                v: 1 - clamp01((e.clientY - y - rect.top) / rect.height),
            };
        }
        return { ...hsva, a: clamp01((e.clientX - x - rect.left) / rect.width) };
    };

    const endDrag = () => {
        end();
        glide.letGo();
        setDrag(null);
    };
    useStopWhenOff(blocked, () => drag && endDrag());

    // The middle of a thumb at rest, on the line its drawn middle moves on.
    const centerOf = (axis: Axis, rect: DOMRect, drawn: { x: number; y: number }) => {
        if (axis === "hue") {
            const midX = rect.left + rect.width / 2, midY = rect.top + rect.height / 2;
            const reach = Math.hypot(drawn.x - midX, drawn.y - midY), rad = (hueAt * Math.PI) / 180;
            return { x: midX + reach * Math.sin(rad), y: midY - reach * Math.cos(rad) };
        }
        return axis === "area" ? { x: rect.left + (xAt / 100) * rect.width, y: rect.top + (yAt / 100) * rect.height } : { x: rect.left + (alphaAt / 100) * rect.width, y: drawn.y };
    };

    const pointer = (axis: Axis) => ({
        onPointerDown: (e: PointerEvent<HTMLDivElement>) => {
            if (blocked || e.button !== 0) return;
            e.preventDefault();
            e.currentTarget.setPointerCapture?.(e.pointerId);
            const thumb = e.currentTarget.querySelector<HTMLElement>("[role=slider]");
            thumb?.focus({ preventScroll: true });
            // A press on the thumb, or a touch on its 44px target, keeps its offset from the centre.
            // Where the thumb will be counts before where it is on its way, so a second press on one spot changes nothing.
            let grab: Grab = { axis, x: 0, y: 0, deg: 0 };
            const t = thumb?.getBoundingClientRect();
            if (t?.width) {
                const rect = e.currentTarget.getBoundingClientRect();
                const drawn = { x: t.left + t.width / 2, y: t.top + t.height / 2 };
                const centers = [centerOf(axis, rect, drawn), drawn];
                const i = centers.findIndex((c) => Math.hypot(e.clientX - c.x, e.clientY - c.y) <= (e.pointerType === "mouse" ? t.width / 2 + 4 : 22));
                if (i >= 0) {
                    const { x, y } = centers[i];
                    const deg = axis === "hue" ? ((angleAt(rect, e.clientX, e.clientY) - angleAt(rect, x, y) + 540) % 360) - 180 : 0;
                    grab = { axis, x: e.clientX - x, y: e.clientY - y, deg };
                    if (i === 1) SLOTS[axis].forEach(glide.grip);
                }
            }
            setDrag(grab);
            begin();
            update(fromPointer(axis, e, grab));
        },
        onPointerMove: (e: PointerEvent<HTMLDivElement>) => {
            if (drag?.axis !== axis) return;
            // Reopens a gesture a blur closed mid drag.
            begin();
            update(fromPointer(axis, e, drag), true);
        },
        onPointerUp: endDrag,
        onPointerCancel: endDrag,
        onLostPointerCapture: endDrag,
    });

    // Arrow steps are fine, Shift and PageUp/PageDown are coarse.
    const keys = (axis: Axis) => (e: KeyboardEvent<HTMLDivElement>) => {
        const fine = e.shiftKey ? 10 : 1;
        const { h, s, v, a } = hsva;
        let next: Hsva | null = null;
        if (axis === "hue") {
            const step = { ArrowRight: fine, ArrowUp: fine, ArrowLeft: -fine, ArrowDown: -fine, PageUp: 15, PageDown: -15 }[e.key];
            if (step !== undefined) next = { ...hsva, h: (Math.round(h) + step + 360) % 360 };
            else if (e.key === "Home") next = { ...hsva, h: 0 };
            else if (e.key === "End") next = { ...hsva, h: 359 };
        } else {
            const d = fine / 100;
            const cur = axis === "area" ? s : a;
            const set = (n: number) => ({ ...hsva, [axis === "area" ? "s" : "a"]: clamp01(round2(n)) });
            if (axis === "area" && (e.key === "ArrowUp" || e.key === "ArrowDown" || e.key === "PageUp" || e.key === "PageDown")) {
                const dv = { ArrowUp: d, ArrowDown: -d, PageUp: 0.1, PageDown: -0.1 }[e.key];
                next = { ...hsva, v: clamp01(round2(v + dv)) };
            } else if (e.key === "ArrowRight" || e.key === "ArrowUp") next = set(cur + d);
            else if (e.key === "ArrowLeft" || e.key === "ArrowDown") next = set(cur - d);
            else if (e.key === "PageUp") next = set(cur + 0.1);
            else if (e.key === "PageDown") next = set(cur - 0.1);
            else if (e.key === "Home") next = set(0);
            else if (e.key === "End") next = set(1);
        }
        if (!next) return;
        e.preventDefault();
        begin();
        update(next);
    };

    const applyHex = (text: string) => {
        const c = parseHex(text);
        if (!c || (!alpha && c.a < 1)) return;
        updateAndCommit(c);
    };

    const pickFromScreen = async () => {
        if (eyedropper.picking || blocked) return;
        onPickingChange?.(true);
        const c = parseHex((await eyedropper.pick()) ?? "");
        // The value may have moved while it sampled: apply through the newest render.
        const now = live.current;
        now.onPickingChange?.(false);
        if (c) now.updateAndCommit({ ...c, a: now.a });
    };
    const live = useRef({ updateAndCommit, a: hsva.a, onPickingChange });
    useLayoutEffect(() => {
        live.current = { updateAndCommit, a: hsva.a, onPickingChange };
    });

    // Each preset in the form we emit, so it matches the value however it was written.
    const presets = (swatches ?? []).map((s) => {
        const p = typeof s === "string" ? { value: s } : s;
        return { ...p, hex: hsvaToHex(seed(p.value), alpha) };
    });
    const picked = presets.findIndex((p) => p.hex === hex);

    const labelledBy = own["aria-labelledby"] ?? field.labelId;
    const slider = (axis: Axis) => ({
        role: "slider",
        tabIndex: disabled ? -1 : 0,
        "aria-disabled": disabled || undefined,
        "aria-readonly": readOnly || undefined,
        onKeyDown: keys(axis),
        onKeyUp: end,
        // A key up after Tab lands elsewhere.
        onBlur: end,
        "data-grabbed": drag?.axis === axis || undefined,
    });

    return (
        <div
            {...own}
            ref={ref}
            role="group"
            aria-label={labelledBy ? undefined : (own["aria-label"] ?? label)}
            aria-labelledby={labelledBy}
            aria-describedby={field.describedBy}
            aria-disabled={disabled || undefined}
            data-invalid={field.invalid || undefined}
            className={cx("beyColorPicker", blocked && "beyColorPicker--locked", disabled && "deactive", className)}
            style={{
                ...style,
                "--bey-cp-spectrum": SPECTRUM,
                "--bey-cp-hue": `hsl(${Math.round(hsva.h)} 100% 50%)`,
                "--bey-cp-opaque": opaque,
                "--bey-cp-fill": hex,
            } as CSSProperties}
        >
            <div className="beyColorPicker__wheel">
                <div className="beyColorPicker__ringHit" {...pointer("hue")}>
                    <div className="beyColorPicker__ring" aria-hidden="true" />
                    <div
                        {...slider("hue")}
                        ref={hueThumb}
                        className="beyColorPicker__thumb beyColorPicker__hueThumb"
                        aria-label={hueLabel}
                        aria-valuemin={0}
                        aria-valuemax={359}
                        aria-valuenow={Math.round(hsva.h) % 360}
                        aria-valuetext={formatHue(Math.round(hsva.h) % 360)}
                        style={{ "--bey-cp-angle": `${hueAt}deg` } as CSSProperties}
                    />
                </div>
                <div className="beyColorPicker__area" {...pointer("area")}>
                    <div
                        {...slider("area")}
                        ref={areaThumb}
                        className="beyColorPicker__thumb beyColorPicker__areaThumb"
                        aria-label={areaLabel}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={pct(hsva.s)}
                        aria-valuetext={formatArea(pct(hsva.s), pct(hsva.v))}
                        style={{ "--bey-cp-x": `${xAt}%`, "--bey-cp-y": `${yAt}%` } as CSSProperties}
                    />
                </div>
            </div>
            {alpha && (
                <div className="beyColorPicker__alpha" {...pointer("alpha")}>
                    <div
                        {...slider("alpha")}
                        ref={alphaThumb}
                        className="beyColorPicker__thumb beyColorPicker__alphaThumb"
                        aria-label={alphaLabel}
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={pct(hsva.a)}
                        aria-valuetext={formatAlpha(pct(hsva.a))}
                        style={{ "--bey-cp-x": `${alphaAt}%` } as CSSProperties}
                    />
                </div>
            )}
            {presets.length > 0 && (
                // Its own group, so the Field's id stays on the hex field.
                <FieldContext.Provider value={null}>
                    <ButtonGroup /* own look: round colour swatches */
                        type="switcher"
                        label={swatchesLabel}
                        value={picked < 0 ? "" : String(picked)}
                        onValueChange={(i) => updateAndCommit(seed(presets[Number(i)].hex))}
                        aria-readonly={readOnly || undefined}
                        indicator="none"
                        tone="ghost"
                        shape="circle"
                        size="sm"
                        className="beyColorPicker__swatches"
                        disabled={disabled}
                    >
                        {presets.map((p, i) => (
                            <Button
                                key={i}
                                value={String(i)}
                                label={p.label ?? p.value}
                                icon={<span className="beyColorPicker__preset" style={{ "--bey-cp-preset": p.hex } as CSSProperties} />}
                            />
                        ))}
                    </ButtonGroup>
                </FieldContext.Provider>
            )}
            <div className="beyColorPicker__footer">
                <span className="beyColorPicker__swatch" aria-hidden="true" />
                <HexField
                    id={field.id}
                    value={hex}
                    label={hexLabel}
                    alpha={alpha}
                    disabled={disabled}
                    readOnly={readOnly}
                    invalid={field.invalid}
                    describedBy={field.describedBy}
                    onCommit={applyHex}
                />
                {(eyedropper.supported || early) && (
                    <Button
                        className="beyColorPicker__dropper"
                        data-early={early || undefined}
                        tone="ghost"
                        shape="square"
                        size="sm"
                        label={eyedropperLabel}
                        title={eyedropperLabel}
                        disabled={blocked}
                        icon={<EyedropperGlyph />}
                        onClick={() => { void pickFromScreen(); }}
                    />
                )}
            </div>
        </div>
    );
}

// Applies as soon as the text is a full hex, so a pasted colour lands at once.
// Blur snaps a half typed draft back to the real value.
function HexField({
    id,
    value,
    label,
    alpha,
    disabled,
    readOnly,
    invalid,
    describedBy,
    onCommit,
}: {
    id?: string;
    value: string;
    label: string;
    alpha: boolean;
    disabled: boolean;
    readOnly: boolean;
    invalid: boolean;
    describedBy?: string;
    onCommit: (hex: string) => void;
}) {
    const [draft, setDraft] = useState<string | null>(null);
    return (
        <input
            id={id}
            className="beyColorPicker__hex"
            value={draft ?? value}
            aria-label={label}
            aria-invalid={invalid || undefined}
            aria-describedby={describedBy}
            disabled={disabled}
            readOnly={readOnly}
            maxLength={alpha ? 9 : 7}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="off"
            onChange={(e) => {
                setDraft(e.target.value);
                onCommit(e.target.value);
            }}
            onBlur={() => setDraft(null)}
            onKeyDown={(e) => {
                if (e.key !== "Enter" || composing(e)) return;
                onCommit(e.currentTarget.value);
                setDraft(null);
            }}
        />
    );
}
