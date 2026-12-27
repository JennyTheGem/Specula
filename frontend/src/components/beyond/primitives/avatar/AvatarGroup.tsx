"use client";

import { Children, isValidElement, useMemo, type ComponentProps, type ReactNode } from "react";

import Popover from "../popover/Popover";
import { cx } from "../../utils";
import { AvatarGroupContext, type AvatarShape, type AvatarSize } from "./groupContext";
import "./avatar.css";

export type AvatarGroupProps = {
    /** How many avatars to draw. The rest become one "+N" button that lists them. */
    max?: number;
    /** The size handed to every avatar that does not set its own. */
    size?: AvatarSize;
    /** The shape handed to every avatar that does not set its own. */
    shape?: AvatarShape;
    /** Names the stack as a group, such as "Reviewers". */
    label?: string;
    /** The accessible name of the "+N". */
    overflowLabel?: (count: number) => string;
    /** Names the list the "+N" opens. */
    listLabel?: string;
} & ComponentProps<"div">;

const moreLabel = (count: number) => `${count} more`;

type PersonProps = { name?: string; alt?: string; decorative?: boolean };

// A hidden avatar with its name beside it. A named avatar already speaks the name, so the text is drawn only.
function Person({ avatar }: { avatar: ReactNode }) {
    const props: PersonProps = isValidElement(avatar) ? (avatar.props as PersonProps) : {};
    const name = props.alt || props.name?.trim();
    const spoken = !props.decorative && props.alt !== "";
    return (
        <li className="beyAvatarGroup__person">
            {avatar}
            {name && <span className="beyAvatarGroup__name" aria-hidden={spoken || undefined}>{name}</span>}
        </li>
    );
}

/** Avatars overlapped in a row, each ringed in the page colour. A "+N" opens a list of the rest. */
export default function AvatarGroup({
    max,
    size = "md",
    shape = "circle",
    label,
    overflowLabel = moreLabel,
    listLabel = "More people",
    className,
    children,
    ...rest
}: AvatarGroupProps) {
    const context = useMemo(() => ({ size, shape }), [size, shape]);
    const listContext = useMemo(() => ({ size: "sm" as const, shape }), [shape]);
    const items = Children.toArray(children);
    if (!items.length) return null;

    const shown = max !== undefined && items.length > max ? items.slice(0, Math.max(0, max)) : items;
    const hidden = items.slice(shown.length);

    return (
        <AvatarGroupContext.Provider value={context}>
            <div role={label ? "group" : undefined} aria-label={label} className={cx("beyAvatarGroup", className)} {...rest}>
                {shown}
                {hidden.length > 0 && (
                    <Popover side="bottom" align="start">
                        <Popover.Trigger asChild>
                            <button
                                type="button"
                                aria-label={overflowLabel(hidden.length)}
                                className={cx("beyAvatar", "beyAvatar--overflow", `beyAvatar--${size}`, shape === "rounded" && "beyAvatar--rounded")}
                            >
                                <span className="beyAvatar__face">
                                    <span className="beyAvatar__initials">+{hidden.length}</span>
                                </span>
                            </button>
                        </Popover.Trigger>
                        <Popover.Content label={listLabel} className="beyAvatarGroup__more">
                            <AvatarGroupContext.Provider value={listContext}>
                                <ul className="beyAvatarGroup__list">
                                    {hidden.map((avatar, i) => (
                                        <Person key={isValidElement(avatar) && avatar.key !== null ? avatar.key : i} avatar={avatar} />
                                    ))}
                                </ul>
                            </AvatarGroupContext.Provider>
                        </Popover.Content>
                    </Popover>
                )}
            </div>
        </AvatarGroupContext.Provider>
    );
}
