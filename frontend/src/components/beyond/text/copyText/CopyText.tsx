"use client";

import { useEffect, useRef, useId, type ComponentProps, type MouseEvent, type ReactNode, type Ref } from "react";

import { AlertGlyph, CheckGlyph, CopyGlyph } from "../../icon/statusGlyphs";
import type { Status } from "../../state/status";
import { useClipboard } from "../../state/useClipboard";
import { cx, isDev, useMergedRef } from "../../utils";
import "./copyText.css";

export type CopyTextProps = {
    /** What lands on the clipboard. A function is read at click time. Shown as the text when there are no children. */
    value: string | (() => string);
    /** What is shown in place of the value, like a masked key. */
    children?: ReactNode;
    /** The monospace face, for IDs, codes and commands. false keeps the sentence's own font. */
    mono?: boolean;
    /** The accessible name, when the shown text is not worth hearing (masked dots). */
    label?: string;
    /** Read after the name as its description. */
    copyLabel?: string;
    /** Announced when the copy lands. Set to "" to stay silent. */
    successLabel?: string;
    /** Announced when the copy fails, such as on a page without clipboard access. */
    errorLabel?: string;
    /** Externally driven status. A click drives this on its own. */
    status?: Status;
    /** Runs first, and preventDefault() skips the copy. */
    onClick?: (event: MouseEvent<HTMLButtonElement>) => void;
    /** The text landed on the clipboard. */
    onCopy?: (text: string) => void;
    /** The copy failed, with the reason. */
    onError?: (error: unknown) => void;
    ref?: Ref<HTMLButtonElement>;
} & Omit<ComponentProps<"button">, "value" | "children" | "onClick" | "onCopy" | "onError" | "ref">;

export default function CopyText({
    value,
    children,
    mono = true,
    label,
    copyLabel = "Copy",
    successLabel = "Copied",
    errorLabel = "Could not copy, check clipboard access and try again",
    status: statusProp,
    onClick,
    onCopy,
    onError,
    disabled,
    className,
    type = "button",
    ref,
    ...rest
}: CopyTextProps) {
    const root = useRef<HTMLButtonElement>(null);
    const setRoot = useMergedRef(root, ref);
    const { status, copy } = useClipboard({ successLabel, errorLabel, status: statusProp, onCopy, onError, near: root });
    const busy = status === "loading";
    const hintId = useId();

    // A function value with no children shows only the glyph.
    const named = children != null || typeof value === "string" || label !== undefined || rest["aria-label"] !== undefined || rest["aria-labelledby"] !== undefined;
    useEffect(() => {
        if (isDev && !named) console.warn("[CopyText] has no visible text and no `label`, so it is announced as an unnamed button.");
    }, [named]);

    const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
        if (busy) return;
        onClick?.(event);
        if (!event.defaultPrevented) void copy(value);
    };

    const glyph =
        status === "loading" ? <span className="beySpinner" />
        : status === "success" ? <CheckGlyph />
        : status === "error" ? <AlertGlyph />
        : <CopyGlyph />;

    return (
        <button
            {...rest}
            ref={setRoot}
            type={type}
            disabled={disabled}
            className={cx("beyCopyText", mono && "beyCopyText--mono", disabled && "deactive", className)}
            onClick={handleClick}
            aria-label={label ?? rest["aria-label"]}
            aria-describedby={cx(hintId, rest["aria-describedby"])}
            aria-busy={busy || undefined}
            data-bey-status={status !== "idle" ? status : undefined}
        >
            <span className="beyCopyText__value">{children ?? (typeof value === "string" ? value : null)}</span>
            {/* Keyed, so each glyph mounts and fades in over the last in the same cell. */}
            <span className="beyCopyText__glyph" aria-hidden="true">
                <span key={status} className="beyCopyText__mark">{glyph}</span>
            </span>
            <span id={hintId} hidden>{copyLabel}</span>
        </button>
    );
}
