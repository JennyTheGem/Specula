import type { ComponentProps, ReactNode } from "react";

import { renderIcon } from "../../icon/renderIcon";
import { cx } from "../../utils";
import "./badge.css";

export type BadgeProps = {
    /** Tints the badge. The text carries the meaning, the tone only backs it up. */
    tone?: "neutral" | "accent" | "success" | "warning" | "danger";
    /** "soft" is a light tint (accent is always filled), "solid" a full fill, "outline" only the edge. */
    variant?: "soft" | "solid" | "outline";
    /** sm fits inside a table row or next to a heading. */
    size?: "sm" | "md";
    /** An iconify: name or any node, before the text. Decorative. */
    icon?: ReactNode;
    /** A status dot before the text. `"pulse"` makes it breathe, like a live marker. */
    dot?: boolean | "pulse";
    /** A number in place of the children. 0 hides the whole badge. */
    count?: number;
    /** Larger counts show as "99+". Screen readers still hear the real number. */
    max?: number;
    /** Keeps the badge at a count of 0. */
    showZero?: boolean;
    /** What a screen reader hears for the count, such as "3 unread messages". Default: the number. */
    countLabel?: (count: number) => string;
} & ComponentProps<"span">;

/** A small status or count label. Static text, not a control. */
export default function Badge({ tone = "neutral", variant = "soft", size = "md", icon, dot, count, max = 99, showZero = false, countLabel = String, className, children, ...rest }: BadgeProps) {
    const counts = count !== undefined;
    if (counts && !(count > 0 || (showZero && count === 0))) return null;
    const shown = counts && (count > max ? `${max}+` : String(count));
    const heard = counts && countLabel(count);
    return (
        <span
            className={cx("beyBadge", "ui-text", `beyBadge--${tone}`, variant !== "soft" && `beyBadge--${variant}`, size === "sm" && "beyBadge--sm", counts && "beyBadge--count", className)}
            {...rest}
        >
            {dot && <span className={cx("beyBadge__dot", dot === "pulse" && "beyBadge__dot--pulse")} aria-hidden="true" />}
            {icon != null && <span className="beyBadge__icon" aria-hidden="true">{renderIcon(icon)}</span>}
            {!counts ? children : heard === shown ? shown : (
                <>
                    <span aria-hidden="true">{shown}</span>
                    <span className="sr-only">{heard}</span>
                </>
            )}
        </span>
    );
}
