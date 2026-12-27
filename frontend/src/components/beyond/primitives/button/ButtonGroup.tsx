"use client";

import { useEffect, useId, useLayoutEffect, useMemo, useReducer, useRef, useState, type ComponentProps, type KeyboardEvent, type ReactNode, type Ref } from "react";

import { LayoutGroup, MotionConfig, motion } from "../../animate/motion";
import { useSprings } from "../../animate/springs";
import { useSwing } from "../../animate/useSwing";
import { usePointsFrom } from "../../animate/usePointsFrom";
import { activeElement } from "../../dom";
import { rovingIndex } from "../../keys/listKeys";
import { announce } from "../../state/announce";
import { DisabledContext, useDisabled } from "../../state/disabled";
import { isPromise, useStatus } from "../../state/status";
import { useFieldControl } from "../field/fieldContext";
import type { ButtonShape, ButtonSize, ButtonTone } from "./Button";
import { GroupContext, type GroupIndicator, type GroupSemantics } from "./groupContext";
import { cx, firstInvalid, useMergedRef, useFormReset, useStableHandler } from "../../utils";
import "./buttonGroup.css";

type BaseProps = {
    /** `radio` for a plain switcher, `tab` when the options control panels. */
    semantics?: GroupSemantics;
    /** How selection is drawn. pill slides from option to option, fill and none paint the picked option itself. */
    indicator?: GroupIndicator;
    /** Joined segments rather than separate buttons. */
    attached?: boolean;
    /** The layout axis. In tabs it also decides which arrow keys move the selection; a radio switcher takes all four. */
    orientation?: "horizontal" | "vertical";
    /** The group's accessible name. */
    label?: string;
    /** Defaults every child falls back to, so options do not repeat themselves. */
    tone?: ButtonTone;
    /** The shape every button in the group falls back to. A child can still set its own. */
    shape?: ButtonShape;
    /** The size every button in the group falls back to. A child can still set its own. */
    size?: ButtonSize;
    /** Drops every child's border colour. */
    borderless?: boolean;
    /** Turns every option off, as a disabled Fieldset around the group does. */
    disabled?: boolean;
    /** Fills the container. The options of a horizontal group share its width. */
    fullWidth?: boolean;
    /** A horizontal group with too little room goes on in a second row instead of running out of its box. */
    wrap?: boolean;
    className?: string;
    children?: ReactNode;
    ref?: Ref<HTMLDivElement>;
    // The rest reaches the <div>; role and orientation stay derived.
} & Omit<ComponentProps<"div">, "onChange" | "role" | "ref" | "defaultValue">;

// A discriminated union so `value` and `onValueChange` are typed by what the group is:
// one string for a switcher, an array for a multi-toggle.
export type ButtonGroupProps =
    | ({ type?: "actions"; value?: never; onValueChange?: never; defaultValue?: never } & Never<FormProps & AsyncProps & SwitcherOnly> & BaseProps)
    | ({
          /** What the group is. It decides the roles, the keyboard model and the value type. */
          type: "switcher";
          /** The selected value, controlled: a string for a switcher, an array for a multi. */
          value?: string;
          /** Called with the new selection, typed like `value`. A returned promise shows loading on the pressed option:
           *  nothing moves before it resolves, and other picks are ignored until then. */
          onValueChange?: (value: string) => void | Promise<unknown>;
          /** Uncontrolled: what is selected at first, and again after form.reset() when the group has a name or a switcher is required. */
          defaultValue?: string;
      } & SwitcherOnly & FormProps & AsyncProps & BaseProps)
    | ({
          type: "multi";
          value?: string[];
          onValueChange?: (value: string[]) => void | Promise<unknown>;
          defaultValue?: string[];
      } & Never<SwitcherOnly> & FormProps & AsyncProps & BaseProps);

type FormProps = {
    /** Submits with a form under this name: a switcher its value, empty while nothing is selected, a multi one entry per picked value. */
    name?: string;
    /** The id of the form it submits with, when it sits outside it. */
    form?: string;
};
type AsyncProps = {
    /** Announced when an async change settles. Set to "" to stay silent. */
    successLabel?: string;
    /** Announced when it fails. */
    errorLabel?: string;
};
// A switcher validates like a radio group.
type SwitcherOnly = {
    /** Switcher: blocks submit until an option is picked, then marks the group invalid and focuses it. A required Field sets it for you. */
    required?: boolean;
    /** Switcher: the danger outline without a Field error. */
    invalid?: boolean;
    /** Switcher: announced when a required group blocks submit. */
    missingLabel?: string;
};
type Never<T> = { [K in keyof T]?: never };

// An option out of use, natively or by aria.
const OFF = ':disabled, [aria-disabled="true"]';
// Not `button[...]`: an option can render as an anchor via href or asChild.
const USABLE = '[data-bey-value]:not(:disabled):not([aria-disabled="true"])';

export default function ButtonGroup(props: ButtonGroupProps) {
    const {
        semantics = "radio",
        indicator = "pill",
        attached = false,
        orientation = "horizontal",
        label,
        className,
        children,
        ref,
        tone,
        shape,
        size,
        borderless,
        disabled: disabledProp,
        fullWidth = false,
        wrap = false,
        successLabel = "Updated",
        errorLabel = "Could not update, try again",
        onKeyDown,
        type: _type,
        value: _value,
        onValueChange: _onValueChange,
        defaultValue,
        name,
        required: requiredProp,
        form,
        invalid: invalidProp,
        missingLabel = "Choose an option",
        "aria-describedby": describedByProp,
        "aria-disabled": ariaDisabled,
        "aria-busy": ariaBusy,
        id: idProp,
        ...rest
    } = props;

    const type = props.type ?? "actions";
    const switcher = type === "switcher";
    const multi = type === "multi";
    const controlled = props.value !== undefined;
    const [own, setOwn] = useState<string | string[] | undefined>(defaultValue);
    // The union already tied `value` to `onValueChange` at the call site, which is
    // where it matters. Widening both here, once, keeps the code below reading
    // plain values instead of `props`.
    const selected = (controlled ? props.value : own) as string | string[] | undefined;
    const onValueChange = props.onValueChange as ((value: string | string[] | undefined) => void | Promise<unknown>) | undefined;
    const picked = useMemo(() => (Array.isArray(selected) ? selected : []), [selected]);
    const disabled = useDisabled(disabledProp);

    const field = useFieldControl({ id: idProp, invalid: invalidProp, required: requiredProp, "aria-describedby": describedByProp });
    const [missing, setMissing] = useState(false);
    const native = useRef<HTMLInputElement>(null);
    const radio = switcher && semantics === "radio";
    // A value to pick, so a Field names it and describes it.
    const holds = switcher || multi;

    const springs = useSprings();
    const pillId = useId();
    const pill = useRef<HTMLSpanElement>(null);
    const swing = useSwing(springs.slide, pill, ".beyBtnGroup");
    const listRef = useRef<HTMLDivElement | null>(null);
    const setList = useMergedRef(listRef, ref);
    const fromGroup = usePointsFrom(listRef);
    const options = (selector: string) => [...(listRef.current?.querySelectorAll<HTMLElement>(selector) ?? [])];

    const { status, observe, setStatus } = useStatus(undefined, { success: successLabel, error: errorLabel }, listRef);
    const busy = status === "loading";
    // The option the running or settled change is for.
    const [target, setTarget] = useState<string | null>(null);
    // Refs, so a second press in the same batch sees the first one.
    const latest = useRef(selected);
    const waiting = useRef<Promise<unknown> | null>(null);
    useLayoutEffect(() => {
        latest.current = selected;
    });
    // A controlled parent may refuse a change: a render puts `latest` back.
    const [, resync] = useReducer((n: number) => n + 1, 0);

    const select = useStableHandler((value: string) => {
        if (type === "actions" || disabled || waiting.current) return;
        const before = latest.current;
        const on = !(Array.isArray(before) && before.includes(value));
        const apply = (current: string | string[] | undefined) => {
            if (!multi) return value;
            const others = (Array.isArray(current) ? current : []).filter((v) => v !== value);
            return on ? [...others, value] : others;
        };
        const next = apply(before);
        const commit = () => {
            if (!controlled) setOwn(apply);
            setMissing(false);
        };
        let waits = false;
        // finally: a handler that throws still moves the selection.
        try {
            const result = onValueChange?.(next);
            waits = observe(result);
            setTarget(waits ? value : null);
            if (!isPromise(result)) return;
            waiting.current = result;
            // Not after a form reset, which let go of it.
            const land = (saved: boolean) => {
                if (waiting.current !== result) return;
                waiting.current = null;
                if (saved) commit();
            };
            result.then(() => land(true), () => land(false));
        } finally {
            if (!waits) {
                latest.current = next;
                commit();
                if (multi && controlled) resync();
            }
        }
    });

    // The group is one tab stop on its selected option. If that option is
    // disabled or missing, every option stays tabbable so the group is still
    // reachable. Read from the DOM, since only the options know they are disabled.
    const [selectedUsable, setSelectedUsable] = useState(true);
    // A disabled option submits nothing, as a native checkbox.
    const [unsent, setUnsent] = useState<string[]>([]);
    const reads = switcher || (multi && Boolean(name));
    const readOptions = useStableHandler(() => {
        if (!reads) return;
        const all = options("[data-bey-value]");
        if (switcher) {
            if (selected) setSelectedUsable(all.some((el) => el.dataset.beyValue === selected && !el.matches(OFF)));
            return;
        }
        const off = all.filter((el) => el.matches(OFF)).map((el) => el.dataset.beyValue ?? "");
        setUnsent((was) => (was.length === off.length && was.every((v, i) => v === off[i]) ? was : off));
    });
    useLayoutEffect(() => readOptions(), [readOptions, reads, selected, children, disabled]);
    // An option can turn off or mount without the group rendering.
    useEffect(() => {
        const list = listRef.current;
        if (!list || !reads) return;
        const observer = new MutationObserver(() => readOptions());
        observer.observe(list, { subtree: true, childList: true, attributeFilter: ["disabled", "aria-disabled"] });
        return () => observer.disconnect();
    }, [readOptions, reads]);

    const context = useMemo(() => {
        const isActive = (value: string) =>
            type === "multi" ? picked.includes(value) : type === "switcher" && selected === value;

        const usesPill = indicator === "pill" && !springs.reduceMotion;

        return {
            type,
            semantics,
            indicator,
            usesPill,
            defaults: { tone, shape, size, borderless },
            hasSelection: type === "switcher" ? selected != null && selected !== "" && selectedUsable : true,
            isActive,
            select,
            statusOf: (value: string) => (status !== "idle" && value === target ? status : undefined),
            renderPill: (active: boolean) =>
                active && usesPill ? (
                    // Scoped by useId, so two switchers on one page never
                    // fight over a single pill.
                    <MotionConfig transformPagePoint={fromGroup}>
                        <motion.span
                            ref={pill}
                            layoutId={`${pillId}-pill`}
                            className="beyBtnGroup__pill"
                            {...swing}
                            aria-hidden="true"
                        />
                    </MotionConfig>
                ) : null,
        };
    }, [type, semantics, indicator, selected, picked, selectedUsable, select, status, target, springs, swing, pillId, fromGroup, tone, shape, size, borderless]);

    // form.reset() fires no input event, so an uncontrolled group resets itself.
    const initial = useRef(defaultValue);
    useFormReset(native, () => {
        setMissing(false);
        if (controlled) return;
        // The newer wish: a change still on its way no longer moves the selection.
        waiting.current = null;
        setStatus("idle");
        setTarget(null);
        setOwn(initial.current);
    });

    // A radiogroup and a tablist are each one tab stop, so arrows move inside
    // them and selection follows focus. A radiogroup takes every arrow, a tablist
    // only its orientation's. `multi` and `actions` keep the normal tab order,
    // which is correct for their roles.
    const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        onKeyDown?.(event);
        if (type !== "switcher" || disabled || event.defaultPrevented) return;
        const items = options(USABLE);
        const rtl = getComputedStyle(event.currentTarget).direction === "rtl";
        const to = rovingIndex(event.key, items.indexOf(activeElement(event.currentTarget) as HTMLElement), items.length, radio ? "both" : orientation, rtl);
        if (to < 0) return;

        event.preventDefault();
        // Focus would leave the option that is about to be picked.
        if (waiting.current) return;
        const el = items[to];
        el.focus();
        if (el.dataset.beyValue !== undefined) select(el.dataset.beyValue);
    };

    const role = type === "switcher" ? (semantics === "tab" ? "tablist" : "radiogroup") : "group";

    const classes = cx(
        "beyBtnGroup",
        `beyBtnGroup--${orientation}`,
        attached && "beyBtnGroup--attached",
        attached && (shape === "pill" || shape === "circle") && "beyBtnGroup--round",
        fullWidth && "beyBtnGroup--full",
        wrap && "beyBtnGroup--wrap",
        className,
    );

    return (
        <GroupContext.Provider value={context}>
            <DisabledContext.Provider value={disabled}>
                <LayoutGroup id={pillId}>
                    <div
                        aria-label={label}
                        aria-labelledby={holds && !label ? field.labelId : undefined}
                        {...rest}
                        id={holds ? field.id : idProp}
                        ref={setList}
                        className={classes}
                        role={role}
                        aria-orientation={switcher ? orientation : undefined}
                        aria-describedby={holds ? field.describedBy : describedByProp}
                        aria-required={(radio && field.required) || undefined}
                        aria-invalid={(radio && (field.invalid || (missing && !selected))) || undefined}
                        // A group role takes no aria-invalid, the outline still shows a Field's error.
                        data-invalid={(multi && field.invalid) || undefined}
                        aria-disabled={disabled || ariaDisabled}
                        aria-busy={busy || ariaBusy}
                        onKeyDown={handleKeyDown}
                    >
                        {children}
                        {switcher && (name || field.required) && (
                            <input
                                ref={native}
                                // Submits and validates with the form. The options are the control, onInvalid hands them the error.
                                hidden
                                name={name}
                                form={form}
                                disabled={disabled}
                                value={typeof selected === "string" ? selected : ""}
                                onChange={() => {}}
                                required={field.required && !disabled}
                                onInvalid={(event) => {
                                    event.preventDefault();
                                    setMissing(true);
                                    announce(missingLabel, "assertive", event.currentTarget);
                                    if (!firstInvalid(event.currentTarget)) return;
                                    const usable = options(USABLE);
                                    (usable.find((el) => el.tabIndex === 0) ?? usable[0])?.focus();
                                }}
                            />
                        )}
                        {multi && name && (
                            <>
                                {/* Carries the reset listener while nothing is picked. */}
                                <input ref={native} type="hidden" form={form} />
                                {picked.filter((v) => !unsent.includes(v)).map((v) => (
                                    <input key={v} type="hidden" name={name} form={form} value={v} disabled={disabled} />
                                ))}
                            </>
                        )}
                    </div>
                </LayoutGroup>
            </DisabledContext.Provider>
        </GroupContext.Provider>
    );
}
