"use client";

import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type CSSProperties, type KeyboardEvent, type ReactNode, type Ref, type RefObject } from "react";

import { AnimatePresence, motion } from "../../animate/motion";
import { POPOVER_SCALE, useSprings } from "../../animate/springs";
import { activeElement, focusBack, ownerWindow } from "../../dom";
import { AlertGlyph, CheckGlyph, ChevronGlyph } from "../../icon/statusGlyphs";
import { useClickOutside } from "../../events/useClickOutside";
import { announce } from "../../state/announce";
import { useDisabled, useStopWhenOff } from "../../state/disabled";
import { useStatus, type Status } from "../../state/status";
import { useFieldControl } from "../field/fieldContext";
import { nextRow, pageRow, typeahead, typeBuffer } from "../../keys/listKeys";
import { dragToSelect } from "../../overlay/dragToSelect";
import Portal from "../../overlay/Portal";
import { useVirtualRows } from "../../scroll/useVirtualRows";
import { followAnchor, placeAt } from "../../position/followAnchor";
import GroupedRows from "../../keys/GroupedRows";
import { listRows, mountedRows, orderPicks, revealOption } from "../../keys/listRows";
import { cx, firstInvalid, useFormReset, useMergedRef, useStableHandler, isDev } from "../../utils";
import "./select.css";

export type SelectOption = {
    label: string;
    value: string;
    disabled?: boolean;
    /** The label's language, like "de", so a screen reader reads it in its own voice. */
    lang?: string;
    /** The label's direction, so a right to left name lines up and keeps its punctuation in place. */
    dir?: "ltr" | "rtl" | "auto";
    /** Drawn before the label, here and in the trigger: a colour dot, an icon or an avatar up to 1.5rem.
     *  Decorative and hidden from screen readers, so the label has to say what it shows.
     *  Options without one keep 1rem free, so beside wider avatars give them a blank of that size. */
    leading?: ReactNode;
    /** Secondary text under the label, read as the option's description. */
    hint?: string;
    /** More content under the hint, like badges. Read with the description. */
    details?: ReactNode;
    /** Shown at the row's end, like a size or a count. Read with the description. */
    meta?: ReactNode;
    /** A heading is drawn above the options that share it. Keep them next to each other, and options without one first. */
    group?: string;
};

type SelectBase = {
    /** Disabled options are skipped by arrows and typing. lang sets the label's language and dir its direction. leading draws a
     *  colour dot, an icon or an avatar up to 1.5rem before the label, in the row and in the trigger; it is hidden from screen
     *  readers. hint adds a line under it that is read as its description. details adds any content under the hint (badges), meta
     *  a short value at the row's end (a size); both join the description and let the row wrap. group puts a heading above the
     *  options that share it: keep them next to each other, and options without one first. */
    options: SelectOption[];
    /** Shown while no option is picked. */
    placeholder?: string;
    /** Submits the value with a form through a hidden input, also one it sits outside of through form. With multiple, one input per value. */
    name?: string;
    /** Greyed and out of the tab order. */
    disabled?: boolean;
    /** Marks the value invalid. A Field with an error sets it for you. */
    invalid?: boolean;
    /** Focusable and announced, but the list does not open. */
    readOnly?: boolean;
    /** Blocks form submit until an option is picked, then focuses the trigger, marks it invalid and announces why. A required
     *  Field sets it for you. */
    required?: boolean;
    /** Announced when a required select blocks submit. */
    missingLabel?: string;
    /** Names the select when no Field or label does. */
    label?: string;
    /** Externally driven status. An async onValueChange drives this on its own. */
    status?: Status;
    /** Announced when an async change settles. Set to "" to stay silent. */
    successLabel?: string;
    /** Announced when it fails. */
    errorLabel?: string;
    /** The row shown when there are no options. */
    emptyLabel?: string;
    /** Fired as the list opens. */
    onOpen?: () => void;
    /** Past this many options only the rows near the view are mounted, and the list is at least 20rem wide, so long labels wrap
     *  only when they must. */
    virtualAfter?: number;
    className?: string;
    ref?: Ref<HTMLButtonElement>;
} & Omit<ComponentProps<"button">, "children" | "onClick" | "type" | "role" | "ref" | "value" | "name">;

export type SelectSingleProps = SelectBase & {
    /** Picks any number of options. The list stays open while picking. */
    multiple?: false;
    /** The picked option's value, or every picked value with `multiple`. Leave empty to show the placeholder. */
    value?: string;
    /** Returning a promise puts the select in its loading state until it settles. With `multiple` it gets all values, in option order. */
    onValueChange: (value: string) => void | Promise<unknown>;
    /** What the trigger shows for the picked option, by default its leading and label. With `multiple` it gets the picked options. */
    renderValue?: (option: SelectOption) => ReactNode;
    summaryLabel?: undefined;
};

export type SelectMultipleProps = SelectBase & {
    /** Picks any number. Every row gets a box and the list stays open while picking. */
    multiple: true;
    /** Controlled. The shown value only changes when this does. An array with multiple. */
    value: string[];
    /** A returned promise drives the loading state. With multiple it gets every picked value, in option order. */
    onValueChange: (value: string[]) => void | Promise<unknown>;
    /** What the trigger shows for the picked option, by default its leading and label. With multiple it gets all picked options. */
    renderValue?: (options: SelectOption[]) => ReactNode;
    /** With multiple, what the trigger says once two or more are picked. */
    summaryLabel?: (labels: string[]) => string;
};

export type SelectProps = SelectSingleProps | SelectMultipleProps;

const GAP = 4;
const NO_KEYS: string[] = [];
const SUMMARY = (labels: string[]) => (labels.length < 3 ? labels.join(", ") : `${labels[0]} and ${labels.length - 1} more`);
// Rows a PageUp or PageDown moves when the list has no layout to measure.
const PAGE_FALLBACK = 10;

// `cond && <Badge />` gives false or "", which draws nothing and must not count as content.
const filled = (node: ReactNode) => node != null && node !== false && node !== "";

type OptionRowProps = {
    option: SelectOption;
    idBase: string;
    index: number;
    on: boolean;
    /** Some option in the list has a leading, so every row keeps its place. */
    slot: boolean;
    /** Several can be picked, so the row shows a box. */
    multiple: boolean;
    /** Names the option's group when no group element around it does. */
    groupId?: string;
    setSize?: number;
    top?: CSSProperties["top"];
    left?: CSSProperties["left"];
    right?: CSSProperties["right"];
    els: RefObject<Map<string, HTMLElement>>;
    /** Stable, so the row stays memoized. */
    focusIn: (value: string) => void;
    pick: (option: SelectOption) => void;
};

// Memoized: the highlight is focus, so moving it re-renders no option.
const OptionRow = memo(function OptionRow({ option, idBase, index, on, slot, multiple, groupId, setSize, top, left, right, els, focusIn, pick }: OptionRowProps) {
    const value = option.value;
    const ref = useCallback((el: HTMLDivElement | null) => {
        if (!el) return;
        els.current.set(value, el);
        return () => {
            if (els.current.get(value) === el) els.current.delete(value);
        };
    }, [els, value]);
    const details = filled(option.details);
    const meta = filled(option.meta);
    const rich = details || meta;
    // With a description, the label alone names the row and the rest describes it.
    const described = Boolean(option.hint) || rich;
    const id = (part: string) => `${idBase}${part}${index}`;
    const describedBy = cx(groupId, option.hint && id("h"), details && id("d"), meta && id("m")) || undefined;
    return (
        <div
            ref={ref}
            role="option"
            style={top === undefined ? undefined : { top, left, right }}
            aria-setsize={setSize}
            aria-posinset={setSize === undefined ? undefined : index + 1}
            aria-selected={on}
            aria-disabled={option.disabled || undefined}
            aria-labelledby={described ? id("l") : undefined}
            aria-describedby={describedBy}
            tabIndex={-1}
            className={cx("beySelect__option", on && "beySelect__option--selected", rich && "beySelect__option--rich", slot && "beySelect__option--slot", option.disabled && "deactive")}
            onFocus={() => focusIn(value)}
            onClick={() => pick(option)}
        >
            <span className="beySelect__check">{multiple ? <span className="beyListBox"><CheckGlyph /></span> : on && <CheckGlyph />}</span>
            {slot && <span className="beySelect__leading" aria-hidden="true">{option.leading}</span>}
            {described ? (
                <span className="beySelect__text">
                    <span id={id("l")} className="beySelect__label" lang={option.lang} dir={option.dir}>{option.label}</span>
                    {option.hint && <span id={id("h")} className="beySelect__hint">{option.hint}</span>}
                    {details && <span id={id("d")} className="beySelect__details">{option.details}</span>}
                </span>
            ) : (
                <span className="beySelect__label" lang={option.lang} dir={option.dir}>{option.label}</span>
            )}
            {meta && <span id={id("m")} className="beySelect__meta">{option.meta}</span>}
        </div>
    );
});

// Controlled, like Switch: the shown value only changes when `value` does, so a
// change that failed to save never looks saved.
export default function Select({
    multiple = false,
    value,
    options,
    onValueChange,
    placeholder = "Select an option",
    name,
    disabled: disabledProp = false,
    invalid: invalidProp,
    readOnly = false,
    required: requiredProp,
    missingLabel = "Choose an option",
    label,
    status: statusProp,
    successLabel = "Updated",
    errorLabel = "Could not update, try again",
    emptyLabel = "No options",
    onOpen,
    renderValue,
    summaryLabel = SUMMARY,
    virtualAfter = 100,
    className,
    ref,
    onKeyDown,
    onPointerDown,
    ...rest
}: SelectProps) {
    const disabled = useDisabled(disabledProp);
    const auto = useId();
    const field = useFieldControl({ id: rest.id, invalid: invalidProp, required: requiredProp, "aria-describedby": rest["aria-describedby"] });
    const triggerId = field.id ?? `${auto}trigger`;
    const listId = `${auto}list`;
    const triggerRef = useRef<HTMLButtonElement | null>(null);
    const setTrigger = useMergedRef(triggerRef, ref);
    const { status, observe } = useStatus(statusProp, { success: successLabel, error: errorLabel }, triggerRef);
    const busy = status === "loading";
    const [open, setOpen] = useState(false);
    // Kept until the close animation ends, so the portal outlives `open`.
    const [mounted, setMounted] = useState(false);
    const springs = useSprings();
    const panelRef = useRef<HTMLDivElement>(null);
    const els = useRef(new Map<string, HTMLDivElement>());
    // The focused option, and the one the open or a key moves focus to before it mounts.
    const [active, setActive] = useState<string | null>(null);
    const [goTo, setGoTo] = useState<string | null>(null);
    const [typed] = useState(typeBuffer);
    // A mouse opens the list on press, so the click its release sends is skipped.
    const pressed = useRef(false);

    const native = useRef<HTMLInputElement>(null);
    const [missing, setMissing] = useState(false);
    const values = Array.isArray(value) ? value : value === undefined ? [] : [value];
    const filledIn = multiple ? values.length > 0 : Boolean(value);
    const invalid = field.invalid || (missing && !filledIn);
    useFormReset(native, () => setMissing(false));
    const change = onValueChange as (next: string | string[]) => void | Promise<unknown>;

    const chosen = new Set(values);
    const picked = options.filter((o) => chosen.has(o.value));
    // The one option the trigger can draw in full.
    const selected = picked.length === 1 ? picked[0] : undefined;
    const selectedIndex = options.findIndex((o) => chosen.has(o.value) && !o.disabled);
    const summary = picked.length > 1 ? summaryLabel(picked.map((o) => o.label)) : selected?.label;
    const slot = options.some((o) => filled(o.leading));
    const trigger = () => triggerRef.current;

    const virtual = options.length > virtualAfter && mounted;
    const list = useMemo(() => listRows(options), [options]);
    const rows = useVirtualRows({ on: virtual, keys: virtual ? list.keys : NO_KEYS, entries: () => els.current, list: panelRef });
    const indexOf = (v: string | null) => (v === null ? -1 : options.findIndex((o) => o.value === v));
    // Virtual: the rows near the view, plus the focused one and the one focus is heading to.
    const shown = rows.offsets ? mountedRows(list, rows.start, rows.end, indexOf(active), indexOf(goTo)) : undefined;

    const named = Boolean(label || field.labelId || rest["aria-label"] || rest["aria-labelledby"] || rest.id);
    useEffect(() => {
        if (isDev && !named) console.warn("[Select] has no Field, `label` or aria-label, so it is announced without a name.");
    }, [named]);

    // Portaled out of the trigger, so it is placed in fixed coordinates and re-measured while open.
    useLayoutEffect(() => {
        const panel = panelRef.current;
        if (!open || !panel) return;
        return followAnchor(panel, trigger, (space) => {
            const { box: { width }, viewport } = space;
            // Widen to the trigger before measuring, or the height is read at the wrong width.
            // Virtual rows sit out of flow and cannot widen it, so it takes a reading width.
            panel.style.minWidth = virtual ? `max(${width}px, min(20rem, ${viewport ? `${viewport.width}px` : "100vw"} - 2 * var(--padding-sm)))` : `${width}px`;
            placeAt(panel, space, { align: "start", offset: GAP, minWidth: width });
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, options.length, rows.height, summary]);

    // Virtual: the option focus heads to is shown first, then held in view while the rows near it measure.
    const virtualNow = rows.offsets !== null;
    const showGoTo = () => {
        const at = virtualNow ? indexOf(goTo) : -1;
        if (at >= 0) revealOption(list, rows.reveal, at);
        return goTo !== null ? els.current.get(goTo) : undefined;
    };

    // The keyboard starts on the picked option, or on the one typed while closed.
    useLayoutEffect(() => {
        if (!open) return;
        const panel = panelRef.current;
        if (panel && pressed.current) panel.dataset.beyPointer = "";
        (showGoTo() ?? panel?.querySelector<HTMLElement>("[role=option]") ?? panel)?.focus({ preventScroll: virtualNow });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open]);

    useLayoutEffect(() => {
        if (open) showGoTo()?.focus({ preventScroll: virtualNow });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [goTo]);

    // Spread on the trigger and the list, so a press on either counts as inside.
    const outside = useClickOutside(panelRef, () => setOpen(false), open);

    useEffect(() => {
        if (!open) return;
        // Another window took focus (an app switch, a click into a frame): close, as a native select does.
        const blur = () => {
            const inList = panelRef.current?.contains(activeElement(panelRef.current));
            setOpen(false);
            if (inList) trigger()?.focus({ preventScroll: true });
        };
        const view = ownerWindow(trigger());
        view.addEventListener("blur", blur);
        return () => view.removeEventListener("blur", blur);
    }, [open]);

    const blocked = disabled || readOnly || busy;

    const show = (at = -1) => {
        if (blocked || open) return;
        const start = at >= 0 ? at : selectedIndex >= 0 ? selectedIndex : options.findIndex((o) => !o.disabled);
        setActive(null);
        setGoTo(options[start]?.value ?? null);
        onOpen?.();
        setMounted(true);
        setOpen(true);
    };

    // Focus returns to the trigger, so Tab carries on from there.
    const close = () => {
        setOpen(false);
        focusBack(trigger(), `[id="${listId}"]`);
    };
    useStopWhenOff(disabled || readOnly, () => open && close());

    const pick = (option: SelectOption) => {
        if (option.disabled) return;
        if (multiple) {
            // The list stays open, so a press while a save runs has to wait.
            if (busy) return;
            const next = new Set(chosen);
            if (!next.delete(option.value)) next.add(option.value);
            observe(change(orderPicks(options, next, values)));
            return;
        }
        close();
        if (option.value !== value) observe(change(option.value));
    };
    const pickRow = useStableHandler(pick);
    const focusIn = useCallback((value: string) => {
        setActive(value);
        setGoTo(null);
    }, []);

    const focusRow = (i: number) => {
        const option = options[i];
        if (!option) return;
        const el = els.current.get(option.value);
        if (el) el.focus();
        else setGoTo(option.value);
    };

    const find = (key: string, from: number) => typeahead(options, typed.add(key), from);
    // A space mid-word is part of the search, not a pick.
    const typing = (key: string) => key.length === 1 && (key !== " " || typed.active);

    const handleTriggerKey = (e: KeyboardEvent<HTMLButtonElement>) => {
        onKeyDown?.(e);
        if (e.defaultPrevented || open || e.altKey || e.ctrlKey || e.metaKey) return;
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            show();
        } else if (e.key.length === 1 && e.key !== " " && !blocked) {
            e.preventDefault();
            show(find(e.key, selectedIndex));
        }
    };

    const handlePanelKey = (e: KeyboardEvent<HTMLDivElement>) => {
        delete e.currentTarget.dataset.beyPointer;
        const at = options.findIndex((o) => o.value === active);
        if (e.key === "Escape" || e.key === "Tab") {
            // Escape is the select's alone: a dialog around it must not close too.
            e.stopPropagation();
            if (e.key === "Escape") e.preventDefault();
            close();
        } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) {
            e.preventDefault();
            e.stopPropagation();
            e.currentTarget.dataset.beyKeys = "";
            focusRow(nextRow(options, at, e.key));
        } else if (e.key === "PageDown" || e.key === "PageUp") {
            e.preventDefault();
            e.stopPropagation();
            e.currentTarget.dataset.beyKeys = "";
            // One view of rows, less one so the row focus leaves stays in sight.
            const row = active !== null ? els.current.get(active)?.offsetHeight : 0;
            const page = row ? Math.max(1, Math.floor(e.currentTarget.clientHeight / row) - 1) : PAGE_FALLBACK;
            focusRow(pageRow(options, at, e.key, page));
        } else if (!e.altKey && !e.ctrlKey && !e.metaKey && typing(e.key)) {
            e.preventDefault();
            e.stopPropagation();
            e.currentTarget.dataset.beyKeys = "";
            focusRow(find(e.key, at));
        } else if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            e.stopPropagation();
            if (options[at]) pick(options[at]);
        }
    };

    const end = busy
        ? <span className="beySpinner" />
        : status === "success" ? <CheckGlyph />
        : status === "error" ? <AlertGlyph />
        : <ChevronGlyph />;

    return (
        <>
            <button
                aria-label={label}
                {...rest}
                ref={setTrigger}
                id={triggerId}
                type="button"
                role="combobox"
                aria-haspopup="listbox"
                aria-expanded={open}
                aria-controls={open ? listId : undefined}
                aria-describedby={field.describedBy}
                aria-busy={busy || undefined}
                aria-invalid={invalid || undefined}
                aria-readonly={readOnly || undefined}
                aria-required={field.required || undefined}
                disabled={disabled}
                data-bey-status={status !== "idle" ? status : undefined}
                className={cx(
                    "beySelect",
                    open && "beySelect--open",
                    busy && "beySelect--busy",
                    disabled && "deactive",
                    className,
                )}
                onPointerDownCapture={(e) => {
                    rest.onPointerDownCapture?.(e);
                    outside.onPointerDownCapture(e);
                }}
                onPointerDown={(e) => {
                    onPointerDown?.(e);
                    pressed.current = !blocked && !e.defaultPrevented && e.pointerType === "mouse" && e.button === 0;
                    if (!pressed.current) return;
                    // Keeps the trigger from taking focus back from the list it just opened.
                    e.preventDefault();
                    if (open) return close();
                    show();
                    // Held down and dragged onto an option, the release picks it, as a native select does.
                    dragToSelect(e, `[id="${listId}"] [role="option"]:not([aria-disabled="true"])`);
                }}
                onClick={(e) => {
                    // A keyboard click has no detail, so it is never the press's echo.
                    if (pressed.current && e.detail > 0) {
                        pressed.current = false;
                        return;
                    }
                    if (open) close();
                    else show();
                }}
                onKeyDown={handleTriggerKey}
            >
                {selected && !renderValue && filled(selected.leading) && (
                    <span className="beySelect__leading" aria-hidden="true">{selected.leading}</span>
                )}
                <span
                    className={picked.length ? "beySelect__value" : "beySelect__value beySelect__value--placeholder"}
                    lang={selected && !renderValue ? selected.lang : undefined}
                    dir={selected && !renderValue ? selected.dir : undefined}
                >
                    {!picked.length ? placeholder
                        : renderValue ? (renderValue as (picked: SelectOption | SelectOption[]) => ReactNode)(multiple ? picked : picked[0])
                        : summary}
                </span>
                <span className="beySelect__end">{end}</span>
            </button>
            {(name || field.required) && (
                <input
                    ref={native}
                    // Submits and validates with the form. The trigger is the control, onInvalid hands it the error.
                    hidden
                    // With nothing picked a multiple select submits nothing, as a native one does.
                    name={multiple && !values.length ? undefined : name}
                    form={rest.form}
                    value={values[0] ?? ""}
                    onChange={() => {}}
                    required={field.required}
                    disabled={disabled}
                    onInvalid={(event) => {
                        event.preventDefault();
                        setMissing(true);
                        announce(missingLabel, "assertive", event.currentTarget);
                        if (firstInvalid(event.currentTarget)) trigger()?.focus();
                    }}
                />
            )}
            {name && values.slice(1).map((v) => <input key={v} type="hidden" name={name} form={rest.form} value={v} disabled={disabled} />)}
            {mounted && (
                <Portal near={triggerRef}>
                    <AnimatePresence onExitComplete={() => setMounted(false)}>
                        {open && (
                            <motion.div
                                ref={panelRef}
                                onPointerDownCapture={(e) => {
                                    e.currentTarget.dataset.beyPointer = "";
                                    outside.onPointerDownCapture(e);
                                }}
                                id={listId}
                                role="listbox"
                                tabIndex={-1}
                                aria-labelledby={field.labelId ?? (label || rest["aria-label"] ? undefined : rest["aria-labelledby"])}
                                aria-label={field.labelId ? undefined : label ?? rest["aria-label"]}
                                aria-required={field.required || undefined}
                                aria-multiselectable={multiple || undefined}
                                aria-busy={(multiple && busy) || undefined}
                                className="beySelect__panel"
                                data-virtual={rows.offsets ? "" : undefined}
                                style={rows.offsets ? { "--bey-select-rows": `${rows.height}px` } as CSSProperties : undefined}
                                onKeyDown={handlePanelKey}
                                // The pointer and the keys share one highlight. A row the keys scrolled under a still pointer waits for it to move.
                                onPointerMove={(e) => {
                                    if (e.pointerType !== "mouse") return;
                                    delete e.currentTarget.dataset.beyKeys;
                                    // Not for a list that opened under a resting pointer, where the keys still need their ring.
                                    if (e.movementX || e.movementY) e.currentTarget.dataset.beyPointer = "";
                                    const row = (e.target as Element).closest<HTMLElement>('[role="option"]:not([aria-disabled="true"])');
                                    if (row && row !== activeElement(row)) row.focus({ preventScroll: true });
                                }}
                                initial={{ opacity: 0, scale: POPOVER_SCALE }}
                                animate={{ opacity: 1, scale: 1 }}
                                // A closing panel takes no clicks while it fades.
                                exit={{ opacity: 0, scale: POPOVER_SCALE, pointerEvents: "none" }}
                                transition={springs.popover}
                            >
                                {options.length === 0 ? (
                                    <div role="option" aria-selected={false} aria-disabled="true" tabIndex={-1} className="beySelect__option beySelect__option--empty">
                                        {emptyLabel}
                                    </div>
                                ) : (
                                    <GroupedRows
                                        list={list}
                                        idBase={auto}
                                        shown={shown}
                                        place={rows.place}
                                        els={els}
                                        option={(i, place, groupId) => (
                                            <OptionRow
                                                key={options[i].value}
                                                option={options[i]}
                                                idBase={auto}
                                                index={i}
                                                on={chosen.has(options[i].value)}
                                                slot={slot}
                                                multiple={multiple}
                                                groupId={groupId}
                                                setSize={rows.offsets ? options.length : undefined}
                                                top={place?.top}
                                                left={place?.left}
                                                right={place?.right}
                                                els={els}
                                                focusIn={focusIn}
                                                pick={pickRow}
                                            />
                                        )}
                                    />
                                )}
                            </motion.div>
                        )}
                    </AnimatePresence>
                </Portal>
            )}
        </>
    );
}
