"use client";

import { useEffect, useId, useRef, type ComponentProps, type CSSProperties, type ReactNode, type Ref } from "react";

import { useOnScreen } from "../../animate/loopGate";
import { AnimatePresence, motion } from "../../animate/motion";
import { useSprings } from "../../animate/springs";
import { useSprung } from "../../animate/useSprung";
import { useMergedRef } from "../../hooks";
import { useNumberText } from "../../settings/locale";
import type { Status } from "../../state/status";
import "../../state/status.css";
import { cx, isDev } from "../../utils";
import { TONE_GLYPH, useOutcome } from "../../state/useOutcome";
import "./progressBar.css";

export type ProgressPart = {
    value: number;
    label: ReactNode;
    /** Any CSS colour. Defaults to the chart colours in order. */
    color?: string;
    /** Diagonal stripes, for a part that is set aside, such as dropped work. */
    hatch?: boolean;
    /** Listed in the legend but not drawn in the bar. */
    legendOnly?: boolean;
};

export type ProgressBarProps = {
    /** Done so far, from 0 to max. Leave out for indeterminate work. Screen readers get this one: with parts pass the done count, or it is the sum of all of them. */
    value?: number;
    /** The value that means done. For parts that are counts, pass their total. */
    max?: number;
    /** Visible text over the bar, also its accessible name. Without it, pass aria-label. */
    label?: ReactNode;
    /** Shows the percentage, or valueText. */
    showValue?: boolean;
    /** Where the value sits: in the label row, or after the bar on its line. */
    valuePosition?: "top" | "end";
    /** Read instead of the percentage, such as "3 of 12 files". */
    valueText?: string;
    /** The bar's thickness. */
    size?: "sm" | "md" | "lg";
    /** Fill colour. Every tone but accent also puts its glyph on the end of the fill. */
    tone?: "accent" | "success" | "warning" | "danger";
    /** false leaves out the tone's glyph, where a parent draws its own. An outcome always shows one. */
    mark?: boolean;
    /** useStatus' status: success fills the bar and checks it, error crosses it where it stopped, then the value returns after the shared dwell. */
    status?: Status;
    /** Read and announced when it turns into success. "" stays silent, where the app says it itself. */
    successLabel?: string;
    /** Read and announced when it turns into error. "" stays silent. */
    errorLabel?: string;
    /** Milliseconds an outcome shows before the value returns. Defaults to the shared dwell; Infinity holds it while status stays set. */
    dwell?: number;
    /** A lighter fill ahead of the value, such as loaded but not yet played. */
    buffer?: number;
    /** Splits the bar into this many equal steps. */
    segments?: number;
    /** Stacked fills: { value, label, color?, hatch?, legendOnly? }. Percentages fit the default max, for counts pass the total as max: what goes past it is cut off. Without value, the bar reads their sum. */
    parts?: ProgressPart[];
    /** Lists the parts under the bar with their values. */
    legend?: boolean;
    className?: string;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "role" | "ref" | "children">;

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const partColor = (part: ProgressPart, i: number) => part.color ?? `var(--color-chart-${(i % 6) + 1})`;

const sum = (list: number[]) => list.reduce((total, n) => total + n, 0);
// A part with no room left is taken out, or its gap would still show.
const roomFor = (n: number) => (n > 1e-6 ? "" : "none");

/** The buffer and the fill, for one stretch of the bar holding fractions f and b of it. */
function Fills({ f, b }: { f: number; b?: number }) {
    return (
        <>
            {b !== undefined && <div className="beyProgress__buffer" style={{ "--bey-progress": b } as CSSProperties} />}
            <div className="beyProgress__fill" style={{ "--bey-progress": f } as CSSProperties} />
        </>
    );
}

export default function ProgressBar({
    value,
    max = 100,
    label,
    showValue = false,
    valuePosition = "top",
    valueText,
    size = "md",
    tone = "accent",
    mark = true,
    status,
    successLabel = "Done",
    errorLabel = "Failed",
    dwell,
    buffer,
    segments,
    parts,
    legend = true,
    className,
    ref,
    "aria-label": ariaLabel,
    "aria-labelledby": labelledBy,
    "aria-describedby": describedBy,
    ...rest
}: ProgressBarProps) {
    const number = useNumberText();
    const labelId = useId();
    const springs = useSprings();
    const legendId = useId();
    const drawn = parts?.flatMap((part, i) => (!part.legendOnly && part.value > 0 ? [{ part, i }] : [])) ?? [];
    const total = sum(drawn.map((d) => d.part.value));
    const current = value ?? (parts ? total : undefined);
    const determinate = current !== undefined && Number.isFinite(current);
    const scale = max || 1;
    const fraction = determinate ? clamp01(current / scale) : 0;
    const bufferFraction = determinate && buffer !== undefined && Number.isFinite(buffer) ? clamp01(buffer / scale) : undefined;
    const rootRef = useRef<HTMLDivElement>(null);
    const outcome = useOutcome(status, successLabel, errorLabel, dwell, rootRef);
    const shade = outcome === "success" ? "success" : outcome === "error" ? "danger" : tone;
    const glyph = shade !== "accent" && (outcome || mark) ? shade : undefined;
    const Glyph = glyph && TONE_GLYPH[glyph];
    // Success fills the bar even when the last value never reached max, and an unknown length has no place it stopped at. Parts keep their sizes.
    const reach = (outcome === "success" && !parts) || (outcome && !determinate) ? 1 : fraction;
    const text = valueText ?? (determinate ? `${Math.round(reach * 100)}%` : undefined);
    const steps = determinate && !parts && segments !== undefined && segments > 1 ? Math.floor(segments) : 0;
    const showLegend = legend && !!parts?.length;

    const named = label !== undefined || ariaLabel !== undefined || labelledBy !== undefined;
    useEffect(() => {
        if (isDev && !named) console.warn("[ProgressBar] has no label, so it is announced as an unnamed progress bar.");
    }, [named]);

    // The slack is for rounding, as in 0.1 + 0.2.
    const over = total > max * (1 + 1e-6);
    useEffect(() => {
        if (isDev && over) console.warn("[ProgressBar] parts add up to more than max, so the last ones are cut off. For counts, pass max={total}.");
    }, [over]);

    // Hidden: the bar already reads it as its value.
    const valueNode = showValue && text ? <span className="beyProgress__value" aria-hidden="true">{text}</span> : null;
    const atEnd = valuePosition === "end";

    // Each drawn part's share of the bar, cut off where the bar is full.
    const shares = drawn.map(({ part }) => clamp01(part.value / scale));
    for (let i = 0, room = 1; i < shares.length; room -= shares[i], i++) shares[i] = Math.min(shares[i], room);

    const stretch = (n: number, i: number) => (steps ? clamp01(n * steps - i) : n);
    // The glyph rides the end of the fill, or of the bar while the length is unknown.
    const headAt = (f: number, grow: number[]) => (parts ? Math.min(1, sum(grow)) : determinate || outcome ? f : 1);

    // Written to the elements by springs; aria keeps the real value.
    const barRef = useRef<HTMLDivElement>(null);
    const setRoot = useMergedRef(rootRef, ref);
    const on = useOnScreen(rootRef);
    const each = (part: string, paint: (style: CSSStyleDeclaration, i: number) => void) =>
        barRef.current?.querySelectorAll<HTMLElement>(`.beyProgress__${part}`).forEach((el, i) => paint(el.style, i));
    const fill = (part: string, n: number) => each(part, (style, i) => style.setProperty("--bey-progress", String(stretch(n, i))));
    // Only the glyph on show: one on its way out stays where it was.
    const moveHead = (n: number) => glyph && each(`mark.beyProgress--${glyph}`, (style) => style.setProperty("--bey-progress-head", String(n)));
    const giveRoom = (style: CSSStyleDeclaration, n: number) => {
        style.flexGrow = String(n);
        style.display = roomFor(n);
    };
    useSprung([reach], springs.chart, on, ([f]) => {
        fill("fill", f);
        if (!parts) moveHead(headAt(f, []));
    });
    useSprung(bufferFraction === undefined ? [] : [bufferFraction], springs.chart, on, ([b]) => fill("buffer", b));
    useSprung(
        shares,
        springs.chart,
        on,
        (grow) => {
            each("part", (style, i) => giveRoom(style, grow[i]));
            each("rest", (style) => giveRoom(style, 1 - sum(grow)));
            if (parts) moveHead(headAt(0, grow));
        },
        drawn.map((d) => d.i),
    );

    const bar = (
        <div
            role="progressbar"
            aria-label={ariaLabel}
            aria-labelledby={labelledBy ?? (label !== undefined ? labelId : undefined)}
            aria-describedby={cx(describedBy, showLegend && legendId) || undefined}
            aria-valuemin={determinate ? 0 : undefined}
            aria-valuemax={determinate ? max : undefined}
            aria-valuenow={determinate ? Math.min(max, Math.max(0, current)) : undefined}
            aria-valuetext={(outcome === "success" ? successLabel : outcome === "error" ? errorLabel : "") || (determinate ? valueText : undefined)}
            className={cx("beyProgress__track", (parts || steps > 0) && "beyProgress__track--split")}
        >
            {parts ? (
                <>
                    {drawn.map(({ part, i }, n) => (
                        <div
                            key={i}
                            className={cx("beyProgress__part", part.hatch && "beyProgress__part--hatch")}
                            style={{ "--bey-part": partColor(part, i), flexGrow: shares[n], display: roomFor(shares[n]) } as CSSProperties}
                        />
                    ))}
                    <div className="beyProgress__rest" style={{ flexGrow: 1 - sum(shares), display: roomFor(1 - sum(shares)) }} />
                </>
            ) : steps > 0 ? (
                Array.from({ length: steps }, (_, i) => (
                    <div key={i} className="beyProgress__segment">
                        <Fills f={stretch(reach, i)} b={bufferFraction === undefined ? undefined : stretch(bufferFraction, i)} />
                    </div>
                ))
            ) : (
                <Fills f={reach} b={bufferFraction} />
            )}
        </div>
    );
    const track = (
        <div ref={barRef} className="beyProgress__bar">
            {bar}
            <AnimatePresence initial={false}>
                {Glyph && (
                    <motion.span
                        key={glyph}
                        className={cx("beyProgress__mark", `beyProgress--${glyph}`)}
                        style={{ "--bey-progress-head": headAt(reach, shares) } as CSSProperties}
                        initial={{ opacity: 0, scale: 0.6 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.6 }}
                        transition={springs.popover}
                        aria-hidden="true"
                    >
                        <Glyph />
                    </motion.span>
                )}
            </AnimatePresence>
        </div>
    );

    return (
        <div
            {...rest}
            ref={setRoot}
            className={cx("beyProgress", `beyProgress--${size}`, `beyProgress--${shade}`, !determinate && !outcome && "beyProgress--indeterminate", className)}
            data-bey-status={outcome}
        >
            {(label !== undefined || (!atEnd && valueNode)) && (
                <div className="beyProgress__head">
                    {label !== undefined && <span id={labelId} className="beyProgress__label">{label}</span>}
                    {!atEnd && valueNode}
                </div>
            )}
            {atEnd && valueNode ? (
                <div className="beyProgress__row">
                    {track}
                    {valueNode}
                </div>
            ) : (
                track
            )}
            {showLegend && (
                <ul id={legendId} className="beyProgress__legend">
                    {parts!.map((part, i) => (
                        <li key={i} className="beyProgress__legendItem">
                            <span
                                className={cx("beyProgress__swatch", part.hatch && "beyProgress__part--hatch")}
                                style={{ "--bey-part": partColor(part, i) } as CSSProperties}
                                aria-hidden="true"
                            />
                            <strong className="beyProgress__legendValue">{number(part.value)}</strong>{" "}
                            <span className="beyProgress__legendLabel">{part.label}</span>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}
