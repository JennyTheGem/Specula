"use client";

import { useEffect, useId, useRef, type ComponentProps, type CSSProperties, type ReactNode, type Ref } from "react";

import { useOnScreen } from "../../animate/loopGate";
import { AnimatePresence, motion } from "../../animate/motion";
import { useSprings } from "../../animate/springs";
import { useSprung } from "../../animate/useSprung";
import { useMergedRef } from "../../hooks";
import { AlertGlyph, CheckGlyph, WarningGlyph } from "../../icon/statusGlyphs";
import { cx, isDev } from "../../utils";
import { ZONE_TONE, bounds, clamp, finite, meterZone, type MeterTone } from "./zones";
import "./meter.css";

export type MeterProps = {
    /** The measure, clamped to min and max. */
    value: number;
    /** The low end of the range. */
    min?: number;
    /** The high end of the range. */
    max?: number;
    /** Below this the value is low. With high and optimum, it sets the zones. */
    low?: number;
    /** Above this the value is high. */
    high?: number;
    /** The best value. Below low means lower is better, above high means higher is better. */
    optimum?: number;
    /** Visible text, also the accessible name. Without it, pass aria-label. */
    label?: ReactNode;
    /** Shows the percentage, or valueText. */
    showValue?: boolean;
    /** Read and shown instead of the percentage, such as "402 of 512 GB". */
    valueText?: string;
    /** A bar across the row, or a dial with the value in it. */
    variant?: "bar" | "arc";
    /** Bar thickness, or dial width. */
    size?: "sm" | "md" | "lg";
    /** Overrides the colour and glyph the zone picks. */
    tone?: MeterTone;
    /** Ticks at low and high, so the zone shows without colour. */
    marks?: boolean;
    /** Read after the value while it is under its best range. "" leaves it out. */
    lowLabel?: string;
    /** Read after the value while it is over its best range. */
    highLabel?: string;
    /** Read after the value in the worst zone. */
    criticalLabel?: string;
    className?: string;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "role" | "ref" | "children">;

// The glyph each tone is marked with, so a zone never rests on its colour.
const TONE_SIGN = { success: CheckGlyph, warning: WarningGlyph, danger: AlertGlyph } as const;

// The arc: 240 degrees round a centre at (50, 50), open at the bottom.
const R = 40;
const SWEEP = (240 / 360) * Math.PI * 2;
const at = (f: number, r: number) => {
    const a = -SWEEP / 2 + f * SWEEP;
    return [50 + r * Math.sin(a), 50 - r * Math.cos(a)].map((n) => +n.toFixed(2));
};
const [sx, sy] = at(0, R);
const [ex, ey] = at(1, R);
const ARC = `M${sx},${sy} A${R},${R} 0 1 1 ${ex},${ey}`;

/** A measure within a known range, such as storage used, a quota or a score. Static, unlike a progress bar. */
export default function Meter({
    value,
    min = 0,
    max = 100,
    low,
    high,
    optimum,
    label,
    showValue = true,
    valueText,
    variant = "bar",
    size = "md",
    tone,
    marks = true,
    lowLabel = "low",
    highLabel = "high",
    criticalLabel = "critical",
    className,
    style,
    ref,
    "aria-label": ariaLabel,
    "aria-labelledby": labelledBy,
    "aria-describedby": describedBy,
    ...rest
}: MeterProps) {
    const labelId = useId();
    const { hi, lo, top, best } = bounds({ min, max, low, high, optimum });
    const span = hi - min || 1;
    const now = Number.isFinite(value) ? clamp(value, min, hi) : min;
    const fraction = (now - min) / span;
    const zone = meterZone(now, { min, max, low, high, optimum });
    const shade = tone ?? (zone ? ZONE_TONE[zone] : "accent");
    const text = valueText ?? `${Math.round(fraction * 100)}%`;
    const zoneText = zone === "worst" ? criticalLabel : zone === "suboptimal" ? (now < best ? lowLabel : highLabel) : "";
    const Sign = shade === "accent" ? undefined : TONE_SIGN[shade];
    const cuts = [finite(low) === undefined ? NaN : lo, finite(high) === undefined ? NaN : top].filter((t) => t > min && t < hi);
    const ticks = marks ? [...new Set(cuts)].map((t) => (t - min) / span) : [];
    const arc = variant === "arc";
    const springs = useSprings();
    // The fill follows a spring, written to the elements; aria and the zone keep the real value.
    const rootRef = useRef<HTMLDivElement>(null);
    const setRoot = useMergedRef(rootRef, ref);
    useSprung([fraction], springs.chart, useOnScreen(rootRef), ([shown]) => {
        const root = rootRef.current;
        root?.style.setProperty("--bey-meter", String(shown));
        root?.querySelector(".beyMeter__arc")?.toggleAttribute("data-empty", fraction <= 0 && shown <= 0);
    });

    const named = label !== undefined || ariaLabel !== undefined || labelledBy !== undefined;
    useEffect(() => {
        if (isDev && !named) console.warn("[Meter] has no label, so it is announced as an unnamed meter.");
    }, [named]);

    const labelNode = label !== undefined && <span id={labelId} className="beyMeter__label">{label}</span>;
    // Hidden: the meter already reads it as its value.
    const valueNode = showValue && <span className="beyMeter__value" aria-hidden="true">{text}</span>;
    // Its place is kept in every zone, so nothing moves when the zone changes.
    const signNode = (zone !== undefined || Sign !== undefined) && (
        <span className="beyMeter__sign" aria-hidden="true">
            <AnimatePresence initial={false}>
                {Sign && (
                    <motion.span
                        key={shade}
                        className={`beyMeter__glyph beyMeter--${shade}`}
                        initial={{ opacity: 0, scale: 0.6 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.6 }}
                        transition={springs.popover}
                    >
                        <Sign />
                    </motion.span>
                )}
            </AnimatePresence>
        </span>
    );
    // No text over the bar: the sign sits beside it.
    const bare = !arc && !labelNode && !valueNode && Boolean(signNode);

    const meter = (
        <div
            role="meter"
            aria-label={ariaLabel}
            aria-labelledby={labelledBy ?? (label !== undefined ? labelId : undefined)}
            aria-describedby={describedBy}
            aria-valuemin={min}
            aria-valuemax={hi}
            aria-valuenow={now}
            aria-valuetext={zoneText ? `${text}, ${zoneText}` : text}
            className={arc ? "beyMeter__dial" : "beyMeter__track"}
        >
            {arc ? (
                <>
                    <svg className="beyMeter__plot" viewBox="0 0 100 76" aria-hidden="true" focusable="false">
                        <path className="beyMeter__rail" d={ARC} />
                        <path className="beyMeter__arc" d={ARC} pathLength={100} strokeDasharray="100 200" data-empty={fraction <= 0 ? "" : undefined} />
                        {ticks.map((t) => {
                            const [x1, y1] = at(t, R + 6);
                            const [x2, y2] = at(t, R + 10);
                            return <line key={t} className="beyMeter__tick" x1={x1} y1={y1} x2={x2} y2={y2} />;
                        })}
                    </svg>
                    {valueNode}
                    {signNode}
                </>
            ) : (
                <>
                    <div className="beyMeter__fill" />
                    {ticks.map((t) => <span key={t} className="beyMeter__tick" style={{ "--bey-meter-at": t } as CSSProperties} />)}
                </>
            )}
        </div>
    );

    return (
        <div
            {...rest}
            ref={setRoot}
            style={{ ...style, "--bey-meter": fraction } as CSSProperties}
            className={cx("beyMeter", `beyMeter--${variant}`, `beyMeter--${size}`, `beyMeter--${shade}`, ticks.length > 0 && "beyMeter--marked", bare && "beyMeter--bare", className)}
            data-zone={zone}
        >
            {arc ? (
                <>
                    {meter}
                    {labelNode}
                </>
            ) : (
                <>
                    {(labelNode || valueNode) && (
                        <div className="beyMeter__head">
                            {labelNode}
                            {(valueNode || signNode) && (
                                <span className="beyMeter__end">
                                    {signNode}
                                    {valueNode}
                                </span>
                            )}
                        </div>
                    )}
                    {meter}
                    {bare && signNode}
                </>
            )}
        </div>
    );
}
