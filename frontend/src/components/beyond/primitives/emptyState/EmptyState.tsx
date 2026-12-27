import type { ComponentProps, ReactNode, Ref } from "react";

import { renderIcon } from "../../icon/renderIcon";
import { cx } from "../../utils";
import "./emptyState.css";

export type EmptyStateProps = {
    /** The one line that says what is missing. */
    title?: ReactNode;
    /** The title's element. A heading where it names the page or section, such as a 404. */
    titleAs?: "p" | "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
    /** A second line: why it is empty, or how to fill it. */
    description?: ReactNode;
    /** A tile above the title. An icon name resolved through the registry, or any node. null for none. */
    icon?: ReactNode;
    /** Buttons that fill the void, such as "New note". Leave out where the user cannot. */
    action?: ReactNode;
    className?: string;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "title" | "ref">;

// Rendered once a load succeeded and returned nothing, so an empty list never
// reads as still loading.
export default function EmptyState({ title = "Nothing here yet", titleAs: Title = "p", description, icon, action, className, children, ref, ...rest }: EmptyStateProps) {
    return (
        <div {...rest} ref={ref} className={cx("beyEmpty", "ui-text", className)}>
            {icon !== undefined && icon !== null && <span className="beyEmpty__icon" aria-hidden="true">{renderIcon(icon)}</span>}
            <div className="beyEmpty__text">
                <Title className="beyEmpty__title">{title}</Title>
                {description && <p className="beyEmpty__description">{description}</p>}
            </div>
            {children}
            {action && <div className="beyEmpty__actions">{action}</div>}
        </div>
    );
}
