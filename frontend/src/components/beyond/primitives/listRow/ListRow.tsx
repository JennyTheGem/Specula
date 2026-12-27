"use client";

import { useRef, type ComponentProps, type MouseEvent, type ReactNode, type Ref } from "react";

import { AlertGlyph, CheckGlyph } from "../../icon/statusGlyphs";
import { useStatus, type Status } from "../../state/status";
import { cx, useMergedRef } from "../../utils";
import "./listRow.css";

export type ListRowProps = {
    /** The row's name. A string also names its actions group. */
    title: ReactNode;
    /** A quieter second line under the title. Clips to one line. */
    description?: ReactNode;
    /** Before the text: an icon, avatar or thumbnail. */
    leading?: ReactNode;
    /** After the text, such as a size or a date, in even figures. */
    meta?: ReactNode;
    /** Buttons for this row, each with its own name. Shown while the row is hovered or holds focus, always on touch. */
    actions?: ReactNode;
    /** When the actions show: on hover and focus, or always. Hidden actions stay in the tab order. */
    showActions?: "hover" | "always";
    /** Names the actions group. Defaults to the title when it is a string. */
    actionsLabel?: string;
    /** Makes the row a link to this address. */
    href?: string;
    /** Makes the row a button. On a link row, preventDefault() keeps the browser from following the href, for a router. Returning a promise shows loading on the row until it settles. */
    onSelect?: (event: MouseEvent<HTMLElement>) => void | Promise<unknown>;
    /** Externally driven status. An async onSelect drives this on its own. */
    status?: Status;
    /** Announced when an async onSelect settles. Set to "" to stay silent. */
    successLabel?: string;
    /** Announced when an async onSelect fails. An empty string stays silent. */
    errorLabel?: string;
    /** The row takes no press and its actions are out of reach. */
    disabled?: boolean;
    /** The row's link or button, to focus it. `ref` is the li. A row that opens nothing gives its plain box, which needs a mainTabIndex to take focus. */
    mainRef?: Ref<HTMLElement>;
    /** Tab order of the link or button: -1 for every row but the current one in a list with arrow keys. */
    mainTabIndex?: number;
    ref?: Ref<HTMLLIElement>;
    // The rest reaches the <li>.
} & Omit<ComponentProps<"li">, "title" | "onSelect" | "ref">;

// false, null and "" are empty, so {cond && <X />} draws no slot.
const filled = (node: ReactNode) => node != null && typeof node !== "boolean" && node !== "";

/** A list item with a title, optional lines around it, and actions that show on hover and focus. */
// fieldset: a row opens something, it holds no value
export default function ListRow({ title, description, leading, meta, actions, showActions = "hover", actionsLabel, href, onSelect, status: statusProp, successLabel = "Opened", errorLabel = "Could not open, try again", disabled = false, mainRef, mainTabIndex, className, ref, ...rest }: ListRowProps) {
    const root = useRef<HTMLLIElement>(null);
    const setRoot = useMergedRef(root, ref);
    const { status, observe } = useStatus(statusProp, { success: successLabel, error: errorLabel }, root);
    const busy = status === "loading";
    const press = (event: MouseEvent<HTMLElement>) => {
        // Also keeps the browser from following a busy link again.
        if (busy) event.preventDefault();
        else observe(onSelect?.(event));
    };
    const mark = status !== "idle" && (
        <span className="beyListRow__mark" aria-hidden="true">
            {busy ? <span className="beySpinner" /> : status === "success" ? <CheckGlyph /> : <AlertGlyph />}
        </span>
    );
    const hasLeading = filled(leading);
    const hasMeta = filled(meta);
    // The mark covers the leading picture, else the meta, else the end of the text, so nothing moves.
    const body = (
        <>
            {hasLeading && (
                <span className="beyListRow__slot">
                    <span className="beyListRow__leading">{leading}</span>
                    {mark}
                </span>
            )}
            <span className="beyListRow__text">
                <span className="beyListRow__title">{title}</span>
                {filled(description) && <span className="beyListRow__description">{description}</span>}
            </span>
            {hasMeta && (
                <span className="beyListRow__slot">
                    <span className="beyListRow__meta">{meta}</span>
                    {!hasLeading && mark}
                </span>
            )}
            {!hasLeading && !hasMeta && mark}
        </>
    );
    // A disabled row takes no focus, link or button.
    const shared = { className: "beyListRow__main", tabIndex: disabled ? undefined : mainTabIndex, "aria-busy": busy || undefined };
    const main = href !== undefined ? (
        <a {...shared} ref={mainRef as Ref<HTMLAnchorElement>} href={disabled ? undefined : href} aria-disabled={disabled || undefined} onClick={disabled ? undefined : press}>{body}</a>
    ) : onSelect ? (
        <button {...shared} ref={mainRef as Ref<HTMLButtonElement>} type="button" disabled={disabled} onClick={press}>{body}</button>
    ) : (
        <div {...shared} ref={mainRef as Ref<HTMLDivElement>}>{body}</div>
    );
    const label = actionsLabel ?? (typeof title === "string" ? title : undefined);
    return (
        <li ref={setRoot} className={cx("beyListRow", disabled && "deactive", className)} data-show-actions={showActions} data-bey-status={status !== "idle" ? status : undefined} {...rest}>
            {main}
            {filled(actions) && (
                <div className="beyListRow__actions" role={label ? "group" : undefined} aria-label={label} inert={disabled || undefined}>
                    {actions}
                </div>
            )}
        </li>
    );
}

export type ListRowGroupProps = ComponentProps<"ul">;

/** The list ListRows sit in. Name it with aria-label when the page has more than one. */
export function ListRowGroup({ className, ...rest }: ListRowGroupProps) {
    return <ul role="list" className={cx("beyListRowGroup", className)} {...rest} />;
}
