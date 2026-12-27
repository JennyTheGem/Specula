"use client";

import { useEffect, useRef, useId, useState, type ComponentProps, type ReactNode, type Ref } from "react";

import { AlertGlyph } from "../../icon/statusGlyphs";
import { useStatus, type Status } from "../../state/status";
import { useFieldControl } from "../field/fieldContext";
import { cx, isDev, useMergedRef } from "../../utils";
import "./radioGroup.css";

export type RadioOption = {
    value: string;
    /** Visible text, also the option's accessible name. */
    label: ReactNode;
    /** Secondary text under the label, read as the option's description. */
    hint?: ReactNode;
    disabled?: boolean;
};

export type RadioGroupProps = {
    /** Controlled. The dot never moves before the change lands. Leave empty for none. */
    value?: string;
    /** { value, label, hint?, disabled? }. The hint is read as the option's description. */
    options: RadioOption[];
    /** Returning a promise shows loading on the chosen option until it settles. */
    onValueChange: (value: string) => void | Promise<unknown>;
    /** Submits the value with a form. Generated when left out, which arrow keys need. */
    name?: string;
    /** Names the group when no Field does. */
    label?: string;
    /** Stacked or in a wrapping row. Arrow keys work either way. */
    orientation?: "vertical" | "horizontal";
    /** Every option greyed and out of the tab order. An option can also disable itself. */
    disabled?: boolean;
    /** Marks the value as failing validation. Inside a Field, its `error` does this. */
    invalid?: boolean;
    /** Focusable and announced, but the value cannot be changed. */
    readOnly?: boolean;
    /** Blocks form submit until an option is picked. A required Field sets it. */
    required?: boolean;
    /** Externally driven status. An async onValueChange drives this on its own. */
    status?: Status;
    /** Announced when an async change settles. Set to "" to stay silent. */
    successLabel?: string;
    /** Announced when it fails. */
    errorLabel?: string;
    className?: string;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "children" | "onChange" | "role" | "ref" | "defaultValue">;

// Native radios, so a form submits the value, `required` blocks submit, and the
// browser runs the arrow keys and the single tab stop. Controlled like Checkbox:
// the dot never moves before onValueChange settles.
export default function RadioGroup({
    value,
    options,
    onValueChange,
    name: nameProp,
    label,
    orientation = "vertical",
    disabled = false,
    invalid: invalidProp,
    readOnly = false,
    required: requiredProp,
    status: statusProp,
    successLabel = "Updated",
    errorLabel = "Could not update, try again",
    className,
    ref,
    id,
    "aria-describedby": describedByProp,
    ...rest
}: RadioGroupProps) {
    const auto = useId();
    const name = nameProp ?? `${auto}radio`;
    const field = useFieldControl({ id, invalid: invalidProp, required: requiredProp, "aria-describedby": describedByProp });
    const root = useRef<HTMLDivElement>(null);
    const setRoot = useMergedRef(root, ref);
    const { status, observe } = useStatus(statusProp, { success: successLabel, error: errorLabel }, root);
    const busy = status === "loading";
    const blocked = disabled || readOnly || busy;
    // The option a pending change is for. An external status lands on the picked one.
    const [target, setTarget] = useState<string | null>(null);
    if (status === "idle" && target !== null) setTarget(null);
    const marked = status === "idle" ? null : (target ?? value);

    const named = field.labelId !== undefined || label !== undefined || rest["aria-label"] !== undefined || rest["aria-labelledby"] !== undefined;
    useEffect(() => {
        if (isDev && !named) console.warn("[RadioGroup] has no label and no Field, so it is announced as an unnamed group.");
    }, [named]);

    const choose = (next: string) => {
        if (blocked || next === value) return;
        setTarget(observe(onValueChange(next)) ? next : null);
    };

    return (
        <div
            aria-label={field.labelId ? undefined : label}
            aria-labelledby={field.labelId}
            {...rest}
            ref={setRoot}
            id={field.id}
            role="radiogroup"
            aria-describedby={field.describedBy}
            aria-invalid={field.invalid || undefined}
            aria-required={field.required || undefined}
            aria-readonly={readOnly || undefined}
            aria-busy={busy || undefined}
            className={cx(
                "beyRadioGroup",
                `beyRadioGroup--${orientation}`,
                busy && "beyRadioGroup--busy",
                disabled && "deactive",
                className,
            )}
        >
            {options.map((option, i) => {
                const textId = `${auto}text${i}`;
                const hintId = option.hint ? `${auto}hint${i}` : undefined;
                const mark = marked === option.value ? status : undefined;
                return (
                    <label key={option.value} className={cx("beyRadio", option.disabled && !disabled && "deactive")}>
                        <span className="beyRadio__control" data-bey-status={mark}>
                            <input
                                type="radio"
                                className="beyRadio__input"
                                name={name}
                                value={option.value}
                                checked={option.value === value}
                                disabled={disabled || option.disabled}
                                required={field.required}
                                // The hint sits inside the label for the click, so name the radio by its text alone.
                                aria-labelledby={textId}
                                aria-describedby={hintId}
                                // Read only and loading keep focus and arrow keys, but the
                                // browser's own check is undone so nothing moves.
                                onClick={(event) => blocked && event.preventDefault()}
                                onChange={() => choose(option.value)}
                            />
                            <span className="beyRadio__dot" aria-hidden="true" />
                            {mark === "loading" ? <span className="beySpinner" aria-hidden="true" />
                                : mark === "error" ? <AlertGlyph />
                                : null}
                        </span>
                        <span className="beyRadio__text">
                            <span id={textId}>{option.label}</span>
                            {option.hint && <span id={hintId} className="beyRadio__hint">{option.hint}</span>}
                        </span>
                    </label>
                );
            })}
        </div>
    );
}
