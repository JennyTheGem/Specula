import { cloneElement, useId, type ComponentProps, type ReactElement } from "react";

import Badge, { type BadgeProps } from "./Badge";
import { cx } from "../../utils";

export type BadgeAnchorProps = {
    /** The control or avatar the badge sits on. It has to pass `aria-describedby` on to its element. */
    children: ReactElement;
    /** Drawn on the corner. 0 hides it. */
    count?: number;
    /** A plain dot on the corner. With a `count` the dot shows in its place, and screen readers still hear the number. */
    dot?: boolean | "pulse";
    /** What describes the child for a count. */
    countLabel?: (count: number) => string;
    /** What describes the child for a dot without a count. */
    dotLabel?: string;
    /** The child's outline, so the badge sits on its edge. */
    shape?: "circle" | "square";
    /** Start and end follow the reading direction. */
    corner?: "top-end" | "top-start" | "bottom-end" | "bottom-start";
} & Pick<BadgeProps, "tone" | "variant" | "size" | "max" | "showZero"> &
    Omit<ComponentProps<"span">, "children">;

/** Pins a count or a dot to the corner of a button or an avatar. The child keeps its size and its clicks, and is described by the count. */
export default function BadgeAnchor({
    children,
    count,
    dot = false,
    countLabel = (n) => `${n} new`,
    dotLabel = "New",
    shape = "square",
    corner = "top-end",
    tone = "accent",
    variant,
    size = "sm",
    max,
    showZero = false,
    className,
    ...rest
}: BadgeAnchorProps) {
    const id = useId();
    const shown = count === undefined ? Boolean(dot) : count > 0 || (showZero && count === 0);
    const child = children as ReactElement<{ "aria-describedby"?: string }>;
    return (
        <span className={cx("beyBadgeAnchor", className)} data-shape={shape} data-corner={corner} {...rest}>
            {shown ? cloneElement(child, { "aria-describedby": cx(child.props["aria-describedby"], id) }) : child}
            {shown && (
                <>
                    <span className="beyBadgeAnchor__spot" aria-hidden="true">
                        {dot
                            ? <Badge tone={tone} dot={dot} className="beyBadge--bare" />
                            : <Badge tone={tone} variant={variant} size={size} count={count} max={max} showZero={showZero} />}
                    </span>
                    {/* Read only as the child's description, never on its own. */}
                    <span id={id} hidden>{count === undefined ? dotLabel : countLabel(count)}</span>
                </>
            )}
        </span>
    );
}
