"use client";

import { useEffect, useId, useRef, useState, type ComponentProps, type ReactNode, type Ref } from "react";

import { AlertGlyph, CheckGlyph } from "../../icon/statusGlyphs";
import { announce } from "../../state/announce";
import { useStatus, type Status } from "../../state/status";
import { useFieldControl } from "../field/fieldContext";
import { cx, firstInvalid, useMergedRef, useFormReset, isDev } from "../../utils";
import { useOptimisticValue } from "../../state/optimistic";
import "./checkbox.css";

export type CheckedState = boolean | "indeterminate";

export type CheckboxProps = {
    /** "indeterminate" shows a bar and is announced as mixed. */
    checked: CheckedState;
    /** Indeterminate moves to true. Returning a promise puts the box in its loading state until it settles. */
    onCheckedChange: (checked: boolean) => void | Promise<unknown>;
    /** The mark moves on the press, with no spinner, while the promise runs. If it rejects, the box goes back to the `checked` value, shows
     *  the error and announces errorLabel. The newest press wins. Leave it off for settings. */
    optimistic?: boolean;
    /** Visible label. Clicking it toggles the box, and it becomes the accessible name. */
    children?: ReactNode;
    /** The box is 18 or 24px. The text keeps its size. */
    size?: "md" | "lg";
    /** Stretches to the width of its container, and the whole row toggles. Needs visible text. */
    fullWidth?: boolean;
    /** Greyed and out of the tab order. */
    disabled?: boolean;
    /** Marks the value as failing validation. A Field with an error sets it. */
    invalid?: boolean;
    /** Focusable and announced, but the value cannot be changed. */
    readOnly?: boolean;
    /** Blocks form submit until checked, then focuses the box, marks it invalid and announces why. A required Field sets it. */
    required?: boolean;
    /** Announced when a required box blocks submit. */
    missingLabel?: string;
    /** Submits value with a form while checked, as a native checkbox does, also one it sits outside of through form. */
    name?: string;
    /** Names the box when there is no visible label. */
    label?: string;
    /** Externally driven status. An async onCheckedChange drives this on its own. */
    status?: Status;
    /** Announced when an async change settles. Set to "" to stay silent. */
    successLabel?: string;
    /** Announced when it fails. */
    errorLabel?: string;
    className?: string;
    ref?: Ref<HTMLButtonElement>;
} & Omit<ComponentProps<"button">, "children" | "onClick" | "type" | "role" | "ref">;

// Controlled, like Switch: the mark never moves before onCheckedChange settles,
// so a value that failed to save never looks saved. `optimistic` opts out.
export default function Checkbox({
    checked: checkedProp,
    onCheckedChange,
    optimistic = false,
    children,
    size = "md",
    fullWidth = false,
    disabled = false,
    invalid: invalidProp,
    readOnly = false,
    required: requiredProp,
    missingLabel = "Check this box first",
    name,
    value,
    form,
    label,
    status: statusProp,
    successLabel = "Updated",
    errorLabel = "Could not update, try again",
    className,
    ref,
    ...rest
}: CheckboxProps) {
    const own = useRef<HTMLButtonElement>(null);
    const setOwn = useMergedRef(own, ref);
    const { status: observed, observe } = useStatus(statusProp, { success: successLabel, error: errorLabel }, own);
    const opt = useOptimisticValue(checkedProp, errorLabel, own);
    const checked = opt.shown;
    const status = statusProp ?? (opt.failed ? "error" : observed);
    const field = useFieldControl({ id: rest.id, invalid: invalidProp, required: requiredProp, "aria-describedby": rest["aria-describedby"] });
    const textId = `${useId()}text`;
    const busy = status === "loading";
    const mixed = checked === "indeterminate";
    const hasText = children !== undefined && children !== null && children !== false;
    const native = useRef<HTMLInputElement>(null);
    const [missing, setMissing] = useState(false);
    const invalid = field.invalid || (missing && checked !== true);
    useFormReset(native, () => setMissing(false));
    // The default follows too, so a form.reset() keeps what the box shows.
    useEffect(() => {
        if (native.current) native.current.defaultChecked = checked === true;
    });

    const named = hasText || field.labelId !== undefined || label !== undefined || rest["aria-label"] !== undefined || rest["aria-labelledby"] !== undefined;
    useEffect(() => {
        if (isDev && !named) console.warn("[Checkbox] has no visible label, no `label` and no Field, so it is announced as an unnamed checkbox.");
    }, [named]);

    // A Field's label reads first, then the visible text. `label` only applies when neither exists.
    const labelledBy = hasText
        ? cx(field.labelId, textId)
        : label === undefined ? field.labelId : undefined;

    const box = (
        <button
            aria-label={label}
            aria-labelledby={labelledBy}
            {...rest}
            ref={setOwn}
            id={field.id}
            type="button"
            role="checkbox"
            aria-checked={mixed ? "mixed" : checked}
            aria-busy={busy || undefined}
            aria-invalid={invalid || undefined}
            aria-required={field.required || undefined}
            aria-readonly={readOnly || undefined}
            aria-describedby={field.describedBy}
            disabled={disabled}
            data-bey-status={status !== "idle" ? status : undefined}
            className={cx(
                "beyCheckbox",
                size === "lg" && "beyCheckbox--lg",
                checked === true && "beyCheckbox--checked",
                mixed && "beyCheckbox--mixed",
                busy && "beyCheckbox--busy",
                disabled && !hasText && "deactive",
                className,
            )}
            onClick={() => {
                if (disabled || readOnly || (busy && !optimistic)) return;
                const next = !checked || mixed;
                if (optimistic) opt.run(next, () => onCheckedChange(next));
                else observe(onCheckedChange(next));
            }}
        >
            {/* Success needs no glyph: the mark itself is the outcome. */}
            {/* Both marks stay mounted so the CSS can fade them out as well as in. */}
            <span className="beyCheckbox__mark"><CheckGlyph /></span>
            <span className="beyCheckbox__bar" />
            {busy ? <span className="beySpinner" /> : status === "error" ? <AlertGlyph /> : null}
        </button>
    );

    // Submits and validates with the form. The box is the control, onInvalid hands it the error.
    const input = (name !== undefined || field.required) && (
        <input
            ref={native}
            type="checkbox"
            hidden
            name={name}
            value={value}
            form={form}
            checked={checked === true}
            onChange={() => {}}
            required={field.required}
            disabled={disabled}
            onInvalid={(event) => {
                event.preventDefault();
                setMissing(true);
                announce(missingLabel, "assertive", event.currentTarget);
                if (firstInvalid(event.currentTarget)) own.current?.focus();
            }}
        />
    );

    // A wrapping label forwards a click on the text to the box.
    return (
        <>
            {hasText ? (
                <label className={cx("beyCheckboxLabel", size === "lg" && "beyCheckboxLabel--lg", fullWidth && "beyCheckboxLabel--full", disabled && "deactive")}>
                    {box}
                    <span id={textId} className="beyCheckboxLabel__text">{children}</span>
                </label>
            ) : box}
            {input}
        </>
    );
}
