import type { ComponentProps, CSSProperties } from "react";

import { cx } from "../../utils";
import "../../state/status.css";
import "./spinner.css";

export type SpinnerVariant = "spin" | "snap" | "swing" | "surge" | "pulse";

export type SpinnerProps = {
    /** 16, 20 or 32 pixels. */
    size?: "sm" | "md" | "lg";
    /** How it moves. Reduced motion turns every variant into a slow spin, and pulse into a fade. */
    variant?: SpinnerVariant;
    /** Read by screen readers when it appears. An empty string makes it decorative. */
    label?: string;
    /** Milliseconds before it fades in, so a quick load never flashes it. 0 shows it at once. */
    delay?: number;
} & ComponentProps<"span">;

/** The loading ring on its own. Takes the text colour, so set `color` to tint it. */
export default function Spinner({ size = "md", variant = "spin", label = "Loading", delay = 300, className, style, ...rest }: SpinnerProps) {
    return (
        <span
            role={label ? "status" : undefined}
            aria-hidden={label ? undefined : true}
            className={cx("beySpinnerBox", `beySpinnerBox--${size}`, `beySpinnerBox--${variant}`, className)}
            style={{ "--bey-spinner-delay": `${delay}ms`, ...style } as CSSProperties}
            {...rest}
        >
            <span className="beySpinner" aria-hidden="true" />
            {label && <span className="sr-only">{label}</span>}
        </span>
    );
}
