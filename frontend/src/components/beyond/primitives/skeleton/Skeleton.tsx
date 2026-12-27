import type { ComponentProps } from "react";

import { cx } from "../../utils";
import "./skeleton.css";

export type SkeletonProps = {
    /** block fills its width at 4rem tall, text is one line of the surrounding type, circle is a 2.5rem avatar. */
    shape?: "block" | "text" | "circle";
    /** With shape text, a paragraph of this many lines, as tall as real text of that many lines in its place. The last one stops
     *  at 60%, set by --bey-skeleton-last-line. */
    lines?: number;
} & ComponentProps<"span">;

/** A loading placeholder. Hidden from screen readers: mark the region it fills `aria-busy`. */
export default function Skeleton({ shape = "block", lines = 1, className, ...rest }: SkeletonProps) {
    // Infinity or NaN would build no array or a huge one.
    const count = Number.isFinite(lines) ? Math.floor(lines) : 1;
    if (shape === "text" && count > 1) {
        return (
            <span aria-hidden="true" className={cx("beySkeletonLines", className)} {...rest}>
                {Array.from({ length: count }, (_, i) => <span key={i} className="beySkeleton beySkeleton--text" />)}
            </span>
        );
    }
    return <span aria-hidden="true" className={cx("beySkeleton", `beySkeleton--${shape}`, className)} {...rest} />;
}
