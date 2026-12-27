"use client";

import { memo, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type CSSProperties, type FocusEvent, type KeyboardEvent, type MouseEvent, type Ref, type RefObject } from "react";

import { activeElement, byId } from "../../dom";
import { CheckGlyph, ChevronGlyph, PlusGlyph } from "../../icon/statusGlyphs";
import { announce } from "../../state/announce";
import { useDisabled } from "../../state/disabled";
import { useStatus, type Status } from "../../state/status";
import GroupedRows from "../../keys/GroupedRows";
import { nextRow, rovingIndex } from "../../keys/listKeys";
import { gatherGroups, listRows, mountedRows, revealOption } from "../../keys/listRows";
import { useVirtualRows } from "../../scroll/useVirtualRows";
import AnchoredPanel from "../anchoredPanel/AnchoredPanel";
import { FieldContext, useFieldControl } from "../field/fieldContext";
import Input from "../input/Input";
import { cx, mergeRef, useStableHandler } from "../../utils";
import { Chip, ChipList } from "./Chip";
import { filterOptions, fold, matchRange } from "./match";
import "./combobox.css";

export type ComboboxOption = {
    label: string;
    value: string;
    disabled?: boolean;
    /** A heading is drawn above the options that share it. Keep them next to each other, and options without one first. */
    group?: string;
};

type ComboboxBase = {
    /** Disabled options are shown, skipped by arrows and never picked. group puts a heading above the options that share it: keep
     *  them next to each other, and options without one first. */
    options: ComboboxOption[];
    /** Adds a row that creates what was typed when no option has that exact label. Add the option and pick it yourself. A returned
     *  promise drives the loading state. */
    onCreate?: (text: string) => void | Promise<unknown>;
    /** The row that creates, and what is announced when nothing else matches. */
    createLabel?: (text: string) => string;
    /** The text as it is typed, and "" once the edit ends. With `filter={false}`, fetch the options from it. */
    onQueryChange?: (query: string) => void;
    /** Off when `options` already are the results of a search, so they show as given. */
    filter?: boolean;
    /** Results are on their way: a spinner in the field, and a row saying so while there are none. */
    searching?: boolean;
    /** Shown while the text is empty. */
    placeholder?: string;
    /** Submits the value with a form through a hidden input. With multiple, one input per value. */
    name?: string;
    /** Greyed and out of the tab order. */
    disabled?: boolean;
    /** Marks the value invalid. A Field with an error sets it for you. */
    invalid?: boolean;
    /** Focusable and announced, but nothing can be typed and the list does not open. */
    readOnly?: boolean;
    /** Announced as required. A required Field sets it for you. */
    required?: boolean;
    /** Names the combobox and its list when no Field or label does. */
    label?: string;
    /** Externally driven status. An async onValueChange drives this on its own. */
    status?: Status;
    /** Announced when an async change settles. Set to "" to stay silent. */
    successLabel?: string;
    /** Announced when it fails. */
    errorLabel?: string;
    /** The row shown when nothing matches. */
    emptyLabel?: string;
    /** The row shown while `searching` and there are no results yet. */
    searchingLabel?: string;
    /** Names the button that opens the list. */
    toggleLabel?: string;
    /** Announced after typing pauses, with the number of options that match. */
    resultsLabel?: (count: number) => string;
    /** Past this many shown options only the rows near the list's view are mounted. Counts the filtered results, so typing can
     *  switch it on and off. While virtual the panel takes the field's width and long labels wrap. */
    virtualAfter?: number;
    /** Goes on the box around the input. */
    className?: string;
    style?: CSSProperties;
    ref?: Ref<HTMLInputElement>;
} & Omit<ComponentProps<"input">, "ref" | "className" | "style" | "value" | "defaultValue" | "name" | "type" | "role" | "children" | "onChange" | "multiple">;

export type ComboboxSingleProps = ComboboxBase & {
    /** Picks any number of options, shown as removable chips in the field. The list stays open while picking. */
    multiple?: false;
    /** The picked option's value, or every picked value with `multiple`. Leave empty for none. */
    value?: string;
    /** Returning a promise puts the combobox in its loading state until it settles. Clearing the text sends "". With `multiple` it gets all values, in the order picked. */
    onValueChange: (value: string) => void | Promise<unknown>;
};

export type ComboboxMultipleProps = ComboboxBase & {
    /** Several options can be picked. */
    multiple: true;
    /** The picked options' values. */
    value: string[];
    /** Called with the new list. A returned promise shows loading until it settles. */
    onValueChange: (value: string[]) => void | Promise<unknown>;
};

type ChipLabels = {
    /** With `multiple`: names a chip's remove button. */
    removeLabel?: (label: string) => string;
    /** With `multiple`: announced after a pick. */
    addedLabel?: (label: string) => string;
    /** With `multiple`: announced after a chip is removed. */
    removedLabel?: (label: string) => string;
    /** With `multiple`: read after the field's name, how many are picked. */
    countLabel?: (count: number) => string;
};

export type ComboboxProps = (ComboboxSingleProps | ComboboxMultipleProps) & ChipLabels;

const RESULTS = (count: number) => (count === 1 ? "1 result" : `${count} results`);
// Long enough that typing a word announces once, at the end.
const ANNOUNCE_PAUSE_MS = 600;
const NO_KEYS: string[] = [];
// The create row's value. Never an option's own.
const CREATE = "\u0000create";

function Label({ text, query }: { text: string; query: string }) {
    const r = matchRange(text, query);
    if (!r) return text;
    return <>{text.slice(0, r[0])}<span className="beyCombobox__match">{text.slice(r[0], r[1])}</span>{text.slice(r[1])}</>;
}

type OptionRowProps = {
    option: ComboboxOption;
    id: string;
    on: boolean;
    current: boolean;
    keyed: boolean;
    query: string;
    /** Several can be picked, so the row shows a box. */
    multiple: boolean;
    /** Names the option's group when no group element around it does. */
    groupId?: string;
    posInSet?: number;
    setSize?: number;
    top?: CSSProperties["top"];
    left?: CSSProperties["left"];
    right?: CSSProperties["right"];
    els: RefObject<Map<string, HTMLElement>>;
    /** Stable, so the row stays memoized. */
    hover: (option: ComboboxOption) => void;
    pick: (option: ComboboxOption) => void;
};

// Memoized: a hover or a key moving the highlight re-renders only the two options it moves between.
const OptionRow = memo(function OptionRow({ option, id, on, current, keyed, query, multiple, groupId, posInSet, setSize, top, left, right, els, hover, pick }: OptionRowProps) {
    const value = option.value;
    const ref = useCallback((el: HTMLDivElement | null) => {
        if (!el) return;
        els.current.set(value, el);
        return () => {
            if (els.current.get(value) === el) els.current.delete(value);
        };
    }, [els, value]);
    return (
        <div
            ref={ref}
            id={id}
            role="option"
            style={top === undefined ? undefined : { top, left, right }}
            aria-setsize={setSize}
            aria-posinset={posInSet}
            aria-selected={on}
            aria-disabled={option.disabled || undefined}
            aria-describedby={groupId}
            className={cx(
                "beyCombobox__option",
                on && "beyCombobox__option--selected",
                current && "beyCombobox__option--active",
                current && keyed && "beyCombobox__option--keyed",
                option.disabled && "deactive",
            )}
            onPointerMove={() => hover(option)}
            onClick={() => pick(option)}
        >
            <span className="beyCombobox__check">
                {value === CREATE ? <PlusGlyph /> : multiple ? <span className="beyListBox"><CheckGlyph /></span> : on && <CheckGlyph />}
            </span>
            <span className="beyCombobox__label">{value === CREATE ? option.label : <Label text={option.label} query={query} />}</span>
        </div>
    );
});

// Controlled, like Select: the shown value only changes when `value` does, so a
// change that failed to save never looks saved.
export default function Combobox({
    multiple = false,
    value,
    options,
    onValueChange,
    onCreate,
    createLabel = (text) => `Create "${text}"`,
    removeLabel = (text) => `Remove ${text}`,
    addedLabel = (text) => `${text} added`,
    removedLabel = (text) => `${text} removed`,
    countLabel = (count) => (count === 0 ? "None selected" : `${count} selected`),
    onQueryChange,
    filter = true,
    searching = false,
    placeholder,
    name,
    disabled: disabledProp = false,
    invalid,
    readOnly = false,
    required,
    label,
    status: statusProp,
    successLabel = "Updated",
    errorLabel = "Could not update, try again",
    emptyLabel = "No matches",
    searchingLabel = "Searching",
    toggleLabel = "Show options",
    resultsLabel = RESULTS,
    virtualAfter = 100,
    className,
    style,
    ref,
    onKeyDown,
    onBlur,
    onClick,
    ...rest
}: ComboboxProps) {
    const disabled = useDisabled(disabledProp);
    const auto = useId();
    const listId = `${auto}list`;
    const field = useFieldControl({ invalid, required });
    const context = useContext(FieldContext);
    const input = useRef<HTMLInputElement>(null);
    const setInput = useMemo(() => mergeRef(input, ref), [ref]);
    const { status, observe } = useStatus(statusProp, { success: successLabel, error: errorLabel }, input);
    const busy = status === "loading";
    const blocked = disabled || readOnly || busy;
    // The list hangs from the whole box, not the bare input, so it matches the field's width.
    const box = useMemo(() => ({ get current() { return input.current?.closest<HTMLElement>(".beyCombobox") ?? null; } }), []);

    const [open, setOpen] = useState(false);
    // The typed text, null while not editing.
    const [draft, setDraft] = useState<string | null>(null);
    // Keyed draws the focus ring; a hover only tints.
    const [active, setActive] = useState<{ value: string; keyed: boolean } | null>(null);
    // Labels of the value and of picks, for when a later search drops them from `options`.
    const [known, setKnown] = useState(() => new Map<string, ComboboxOption>());

    const values = Array.isArray(value) ? value : value === undefined ? [] : [value];
    const chosen = new Set(values);
    const change = onValueChange as (next: string | string[]) => void | Promise<unknown>;
    // The first option of each value: two that share one but not a label would never settle.
    const fresh = values.flatMap((v) => options.find((o) => o.value === v) ?? []).filter((o) => known.get(o.value)?.label !== o.label);
    if (fresh.length) setKnown(new Map([...known, ...fresh.map((o) => [o.value, o] as const)]));
    const optionOf = (v: string) => options.find((o) => o.value === v) ?? known.get(v);
    const labelOf = (v: string) => optionOf(v)?.label ?? v;
    const selected = values.length ? optionOf(values[0]) : undefined;
    const text = draft ?? (multiple ? "" : selected?.label ?? "");
    const query = draft ?? "";
    const matches = useMemo(() => (filter && query.trim() ? gatherGroups(filterOptions(options, query)) : options), [filter, options, query]);
    const typed = query.trim();
    const creatable = onCreate !== undefined && typed !== "" && !searching;
    const taken = useMemo(() => creatable && options.some((o) => fold(o.label) === fold(typed)), [creatable, options, typed]);
    const creates = creatable && !taken && !(multiple && values.some((v) => fold(labelOf(v)) === fold(typed)));
    const newLabel = creates ? createLabel(typed) : "";
    // A long list renders while it scrolls: only a change lays it out again.
    const shown = useMemo(() => (creates ? [...matches, { value: CREATE, label: newLabel }] : matches), [creates, matches, newLabel]);
    // With several to pick, the list stays open through a save.
    const isOpen = open && !disabled && !readOnly && (multiple || !busy);

    let activeIndex = active ? shown.findIndex((o) => o.value === active.value && !o.disabled) : -1;
    const keyed = activeIndex >= 0 ? active!.keyed : true;
    // While typing, the first match is highlighted, so Enter picks it. Not while a search may still replace it.
    if (activeIndex < 0 && query.trim() && !searching) activeIndex = shown.findIndex((o) => !o.disabled);
    // Keyed by value, so the id changes whenever the highlighted option does.
    const optionId = (v: string) => `${auto}o${[...v].map((c) => c.codePointAt(0)!.toString(36)).join(".")}`;
    const activeId = isOpen && activeIndex >= 0 ? optionId(shown[activeIndex].value) : undefined;

    const count = matches.filter((o) => !o.disabled).length;
    const noneLabel = newLabel || emptyLabel;
    useEffect(() => {
        if (!isOpen || draft === null || searching) return;
        const timer = window.setTimeout(() => announce(count ? resultsLabel(count) : noneLabel, "polite", input.current), ANNOUNCE_PAUSE_MS);
        return () => window.clearTimeout(timer);
    }, [isOpen, draft, searching, count, resultsLabel, noneLabel]);

    // The panel is the scroller. Virtual only while open, so the window reads the panel that is there.
    const panel = useRef<HTMLDivElement>(null);
    const els = useRef(new Map<string, HTMLElement>());
    const virtual = shown.length > virtualAfter;
    const list = useMemo(() => listRows(shown), [shown]);
    const rows = useVirtualRows({ on: virtual && isOpen, keys: virtual && isOpen ? list.keys : NO_KEYS, entries: () => els.current, list: panel });
    const windowed = rows.offsets !== null;
    // The rows near the view plus the highlighted one, so aria-activedescendant always points at an element.
    const drawn = windowed ? mountedRows(list, rows.start, rows.end, activeIndex) : virtual ? [] : undefined;

    const reveal = useStableHandler((i: number) => revealOption(list, rows.reveal, i));
    // Only a row the keys or typing reached: scrolling to a hovered row would move the list under the pointer.
    useLayoutEffect(() => {
        if (!activeId || !keyed) return;
        if (windowed) reveal(activeIndex);
        else byId(activeId, input.current)?.scrollIntoView?.({ block: "nearest" });
    }, [activeId, activeIndex, keyed, windowed, reveal]);

    const endEdit = () => {
        if (draft !== null) onQueryChange?.("");
        setDraft(null);
        setActive(null);
    };

    // The chips. The remove buttons are one Tab stop, with arrow keys between them.
    const chips = useRef(new Map<string, HTMLButtonElement>());
    const [chipStop, setChipStop] = useState<string | null>(null);
    // A picked option that is disabled stays picked.
    const removable = multiple && !readOnly ? values.filter((v) => !options.some((o) => o.value === v && o.disabled)) : [];
    const stop = chipStop !== null && removable.includes(chipStop) ? chipStop : removable[removable.length - 1];

    const toggle = (v: string, label: string) => {
        const off = chosen.has(v);
        const saving = observe(change(off ? values.filter((x) => x !== v) : [...values, v]));
        // A save announces its own outcome.
        if (!saving) announce(off ? removedLabel(label) : addedLabel(label), "polite", input.current);
    };

    // Focus moves on before the chip leaves, so it never drops to the page.
    const removeChip = (v: string, focusTo?: string) => {
        if (blocked) return;
        (focusTo === undefined ? input.current : chips.current.get(focusTo))?.focus();
        toggle(v, labelOf(v));
    };

    const pick = (option: ComboboxOption) => {
        if (option.disabled || blocked) return;
        if (option.value === CREATE) {
            if (!multiple) setOpen(false);
            endEdit();
            observe(onCreate?.(typed));
            return;
        }
        if (multiple) {
            // Picking by arrow keeps its place, picking from a search starts the next one.
            if (draft !== null) endEdit();
            setKnown((k) => new Map(k).set(option.value, option));
            toggle(option.value, option.label);
            return;
        }
        setKnown((k) => new Map(k).set(option.value, option));
        setOpen(false);
        endEdit();
        if (option.value !== value) observe(change(option.value));
    };
    const pickRow = useStableHandler(pick);
    // A keyed highlight stays keyed while the pointer rests on it.
    const hoverRow = useStableHandler((option: ComboboxOption) => {
        if (!option.disabled && active?.value !== option.value) setActive({ value: option.value, keyed: false });
    });

    // Ending an edit without a pick: an exact label picks it, empty text clears, anything else reverts.
    const finish = () => {
        if (draft === null) return;
        const exact = typed ? options.find((o) => !o.disabled && fold(o.label) === fold(typed)) : undefined;
        // Already picked: leaving never takes a chip away.
        if (exact && !(multiple && chosen.has(exact.value))) return pick(exact);
        endEdit();
        if (!multiple && !typed && value) observe(change(""));
    };

    const show = () => {
        if (!blocked) setOpen(true);
    };

    // A reopened list starts fresh, not on the row it closed on.
    const close = () => {
        setOpen(false);
        setActive(null);
    };

    const move = (key: string) => {
        const start = shown.findIndex((o) => chosen.has(o.value) && !o.disabled);
        const at = activeIndex >= 0 ? nextRow(shown, activeIndex, key) : start >= 0 && key === "ArrowDown" ? start : nextRow(shown, -1, key);
        if (shown[at]) setActive({ value: shown[at].value, keyed: true });
    };

    const handleKey = (e: KeyboardEvent<HTMLInputElement>) => {
        onKeyDown?.(e);
        // Safari sends the Enter that ends a composition after compositionend, marked only by keyCode 229.
        if (e.defaultPrevented || e.nativeEvent.isComposing || e.keyCode === 229 || disabled || readOnly) return;
        // Escape and Enter belong to the combobox while it is busy too, so a dialog or form around it is not triggered.
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (busy) return;
            if (e.altKey) return e.key === "ArrowDown" ? show() : close();
            show();
            move(e.key);
        } else if (e.key === "Enter" && (isOpen || busy)) {
            e.preventDefault();
            if (busy) return;
            if (activeIndex >= 0) pick(shown[activeIndex]);
            else {
                close();
                finish();
            }
        } else if (e.key === "Enter") {
            finish();
        } else if (e.key === "Escape" && (isOpen || text || busy)) {
            // Escape is the combobox's alone: a dialog around it must not close too.
            e.preventDefault();
            e.stopPropagation();
            if (isOpen) {
                close();
                endEdit();
            } else if (!busy) {
                setDraft("");
                onQueryChange?.("");
            }
        } else if (multiple && text === "" && !blocked && removable.length) {
            const back = getComputedStyle(e.currentTarget).direction === "rtl" ? "ArrowRight" : "ArrowLeft";
            // Not while Backspace is held, so clearing the text never runs on into the chips.
            if (e.key === "Backspace" && !e.repeat) {
                e.preventDefault();
                removeChip(removable[removable.length - 1]);
            } else if (e.key === back) {
                e.preventDefault();
                chips.current.get(removable[removable.length - 1])?.focus();
            }
        }
    };

    const chipOf = (target: EventTarget) => removable.indexOf((target as HTMLElement).dataset.beyChip ?? "\u0000");

    const handleChipKey = (e: KeyboardEvent<HTMLDivElement>) => {
        const at = chipOf(e.target);
        if (at < 0) return;
        if (e.key === "Backspace" || e.key === "Delete") {
            e.preventDefault();
            // Backspace leans back, Delete forward. Past the last chip is the text field.
            removeChip(removable[at], e.key === "Backspace" ? removable[at - 1] ?? removable[at + 1] : removable[at + 1]);
            return;
        }
        // The text field counts as the stop after the last chip.
        const to = rovingIndex(e.key, at, removable.length + 1, "horizontal", getComputedStyle(e.currentTarget).direction === "rtl", { wrap: false });
        if (to < 0) return;
        e.preventDefault();
        (to === removable.length ? input.current : chips.current.get(removable[to]))?.focus();
    };

    const handleChipFocus = (e: FocusEvent<HTMLDivElement>) => {
        const at = chipOf(e.target);
        if (at >= 0) setChipStop(removable[at]);
    };

    // A press on the box beside the chips lands in the text field.
    const handleBoxDown = (e: MouseEvent<HTMLDivElement>) => {
        if (disabled || (e.target as HTMLElement).closest("button, input")) return;
        e.preventDefault();
        input.current?.focus();
        show();
    };

    const shownStatus = status !== "idle" ? status : searching ? "loading" : "idle";
    const countId = `${auto}count`;

    const control = (
            <Input
                {...rest}
                label={label}
                ref={setInput}
                className={multiple ? "beyCombobox__field" : cx("beyCombobox", isOpen && "beyCombobox--open", className)}
                style={multiple ? undefined : style}
                value={text}
                placeholder={multiple && values.length ? undefined : placeholder}
                disabled={disabled}
                readOnly={readOnly}
                invalid={invalid}
                // Native required checks the text, so with chips it only asks while there are none.
                required={required && !(multiple && values.length)}
                aria-required={(multiple && field.required) || rest["aria-required"]}
                aria-describedby={multiple ? cx(rest["aria-describedby"], countId) : rest["aria-describedby"]}
                status={shownStatus}
                role="combobox"
                autoComplete="off"
                aria-autocomplete="list"
                aria-expanded={isOpen}
                aria-controls={isOpen ? listId : undefined}
                aria-activedescendant={activeId}
                onChange={(e) => {
                    // Ignored while saving, so the controlled text stays put.
                    if (busy) return;
                    setDraft(e.target.value);
                    setActive(null);
                    setOpen(true);
                    onQueryChange?.(e.target.value);
                }}
                onClick={(e) => {
                    onClick?.(e);
                    if (!e.defaultPrevented) show();
                }}
                onBlur={(e) => {
                    onBlur?.(e);
                    close();
                    // Still focused: the window lost focus (an app switch), and the edit goes on when it comes back.
                    if (activeElement(e.currentTarget) !== e.currentTarget) finish();
                }}
                onKeyDown={handleKey}
                end={
                    <button
                        type="button"
                        tabIndex={-1}
                        aria-label={toggleLabel}
                        aria-expanded={isOpen}
                        aria-controls={isOpen ? listId : undefined}
                        disabled={disabled || readOnly}
                        className="beyCombobox__toggle"
                        // Focus stays in the input, which the keyboard and screen reader are on.
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                            input.current?.focus();
                            if (isOpen) close();
                            else show();
                        }}
                    >
                        <ChevronGlyph />
                    </button>
                }
            />
    );

    return (
        <>
            {multiple ? (
                <div
                    role="group"
                    aria-labelledby={field.labelId ?? rest["aria-labelledby"]}
                    aria-label={field.labelId ? undefined : label ?? rest["aria-label"]}
                    className={cx("beyInput", "beyCombobox", "beyCombobox--multiple", isOpen && "beyCombobox--open", field.invalid && "beyInput--invalid", readOnly && "beyInput--readonly", disabled && "deactive", className)}
                    style={style}
                    data-bey-status={shownStatus !== "idle" ? shownStatus : undefined}
                    onMouseDown={handleBoxDown}
                    onKeyDown={handleChipKey}
                    onFocus={handleChipFocus}
                >
                    {values.length > 0 && (
                        <ChipList>
                            {values.map((v) => {
                                const at = removable.indexOf(v);
                                return (
                                    <Chip
                                        key={v}
                                        value={v}
                                        label={labelOf(v)}
                                        removable={at >= 0}
                                        disabled={disabled}
                                        tabStop={!disabled && v === stop}
                                        removeLabel={removeLabel(labelOf(v))}
                                        buttonRef={(el) => {
                                            if (el) chips.current.set(v, el);
                                            else chips.current.delete(v);
                                        }}
                                        // A keyboard press moves on to the next chip, a pointer press back to typing.
                                        onRemove={(e) => removeChip(v, e.detail === 0 ? removable[at + 1] : undefined)}
                                    />
                                );
                            })}
                        </ChipList>
                    )}
                    <FieldContext.Provider value={context && { ...context, required: context.required && !values.length }}>{control}</FieldContext.Provider>
                    <span id={countId} className="sr-only">{countLabel(values.length)}</span>
                </div>
            ) : control}
            {name && (multiple ? values : [values[0] ?? ""]).map((v) => <input key={multiple ? v : "value"} type="hidden" name={name} value={v} disabled={disabled} />)}
            <AnchoredPanel
                open={isOpen}
                onOpenChange={(next) => (next ? show() : close())}
                anchor={box}
                ref={panel}
                id={listId}
                role="listbox"
                data-virtual={windowed ? "" : undefined}
                style={windowed ? { "--bey-combobox-rows": `${rows.height}px` } as CSSProperties : undefined}
                aria-labelledby={field.labelId ?? (label || rest["aria-label"] ? undefined : rest["aria-labelledby"])}
                aria-label={field.labelId ? undefined : label ?? rest["aria-label"]}
                aria-busy={searching || (multiple && busy) || undefined}
                aria-multiselectable={multiple || undefined}
                // Never a tab stop: a scroller with nothing focusable in it would otherwise be one.
                tabIndex={-1}
                className="beyCombobox__panel"
                // A press in the list keeps focus in the input, so it never blurs and reverts.
                onMouseDown={(e) => e.preventDefault()}
            >
                {shown.length === 0 ? (
                    <div role="option" aria-selected={false} aria-disabled="true" className="beyCombobox__option beyCombobox__option--empty">
                        {searching && <span className="beySpinner" aria-hidden="true" />}
                        {searching ? searchingLabel : emptyLabel}
                    </div>
                ) : <GroupedRows list={list} idBase={auto} shown={drawn} place={rows.place} els={els} option={(i, place, groupId) => {
                    const option = shown[i];
                    const current = i === activeIndex;
                    return (
                        <OptionRow
                            key={option.value}
                            option={option}
                            id={optionId(option.value)}
                            on={chosen.has(option.value)}
                            current={current}
                            keyed={current && keyed}
                            query={query}
                            multiple={multiple}
                            groupId={groupId}
                            posInSet={windowed ? i + 1 : undefined}
                            setSize={windowed ? shown.length : undefined}
                            top={place?.top}
                            left={place?.left}
                            right={place?.right}
                            els={els}
                            hover={hoverRow}
                            pick={pickRow}
                        />
                    );
                }} />}
            </AnchoredPanel>
        </>
    );
}
