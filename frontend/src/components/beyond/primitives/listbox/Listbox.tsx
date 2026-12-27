"use client";

import { memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type CSSProperties, type KeyboardEvent, type ReactNode, type Ref, type RefObject, type SyntheticEvent } from "react";

import { AlertGlyph, CheckGlyph } from "../../icon/statusGlyphs";
import GroupedRows from "../../keys/GroupedRows";
import { nextRow, typeahead, typeBuffer } from "../../keys/listKeys";
import { listRows, mountedRows, orderPicks, revealOption } from "../../keys/listRows";
import { useVirtualRows } from "../../scroll/useVirtualRows";
import { useDisabled } from "../../state/disabled";
import { useStatus, type Status } from "../../state/status";
import { useOptimisticValue } from "../../state/optimistic";
import EmptyState from "../emptyState/EmptyState";
import { useFieldControl } from "../field/fieldContext";
import { cx, mergeRef, isDev } from "../../utils";
import "./listbox.css";

export type ListboxOption = {
    value: string;
    /** Visible text, the option's name, and what typeahead matches. */
    label: string;
    /** Secondary text under the label, read as the option's description. */
    hint?: ReactNode;
    /** Skipped by arrows and typing, cannot be selected. */
    disabled?: boolean;
    /** A heading is drawn above the options that share it. Keep them next to each other, and options without one first. */
    group?: string;
};

export type ListboxProps = {
    /** Disabled options are skipped by arrows and typing. group puts a heading above the options that share it: keep them next to
     *  each other, and options without one first. */
    options: ListboxOption[];
    /** Selected values, controlled. Single selection holds at most one. */
    value: string[];
    /** Receives the new selection in option order. A returned promise drives the loading state. */
    onValueChange: (value: string[]) => void | Promise<unknown>;
    /** The new selection shows at once while the save runs. A failure puts the live value back and marks the option that changed. */
    optimistic?: boolean;
    /** Multiple adds a box to every row, Shift ranges and Ctrl+A. */
    selectionMode?: "single" | "multiple";
    /** Submits every selected value with a form, one hidden input each. */
    name?: string;
    /** Names the list when no Field does. */
    label?: string;
    /** Out of the tab order, clicks ignored. */
    disabled?: boolean;
    /** Marks the value as failing validation. Inside a Field, its `error` does this. */
    invalid?: boolean;
    /** Focusable and navigable, but the selection cannot change. */
    readOnly?: boolean;
    /** Announced as required. A required Field sets it for you. */
    required?: boolean;
    /** Externally driven status. An async onValueChange drives this on its own. */
    status?: Status;
    /** Announced when an async change settles. Set to "" to stay silent. */
    successLabel?: string;
    /** Announced when it fails. */
    errorLabel?: string;
    /** Shown instead of the list when `options` is empty. */
    empty?: ReactNode;
    /** Past this many options only the rows near the view are mounted. Rows keep their own heights. */
    virtualAfter?: number;
    /** The element that scrolls the list once it is virtual. Default: the list itself, which needs a height or max-height. */
    scrollRef?: RefObject<HTMLElement | null>;
    className?: string;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "children" | "onChange" | "role" | "ref" | "defaultValue">;

const MOVES = ["ArrowDown", "ArrowUp", "Home", "End"];
const NO_KEYS: string[] = [];

type OptionRowProps = {
    option: ListboxOption;
    labelId: string;
    hintId?: string;
    /** Names the option's group when no group element around it does. */
    groupId?: string;
    on: boolean;
    mark?: Status;
    tabbable: boolean;
    listDisabled: boolean;
    posInSet?: number;
    setSize?: number;
    top?: CSSProperties["top"];
    left?: CSSProperties["left"];
    right?: CSSProperties["right"];
    els: RefObject<Map<string, HTMLDivElement>>;
};

// Memoized: moving focus or the selection re-renders only the options it changes.
const OptionRow = memo(function OptionRow({ option, labelId, hintId, groupId, on, mark, tabbable, listDisabled, posInSet, setSize, top, left, right, els }: OptionRowProps) {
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
            role="option"
            data-value={value}
            style={top === undefined ? undefined : { top, left, right }}
            aria-setsize={setSize}
            aria-posinset={posInSet}
            aria-selected={on}
            aria-disabled={option.disabled || undefined}
            aria-labelledby={labelId}
            aria-describedby={cx(groupId, hintId) || undefined}
            tabIndex={tabbable ? 0 : -1}
            data-bey-status={mark}
            // A disabled list already fades, so its options do not fade twice.
            className={cx("beyListbox__option", option.disabled && !listDisabled && "deactive")}
            // A disabled row never takes focus, so the tab stop stays on a real choice.
            onMouseDown={(e) => (option.disabled || listDisabled) && e.preventDefault()}
        >
            <span className="beyListbox__mark" aria-hidden="true">
                {mark === "loading" ? <span className="beySpinner" />
                    : mark === "error" ? <AlertGlyph />
                    : <span className="beyListbox__check"><CheckGlyph /></span>}
            </span>
            <span className="beyListbox__text">
                <span id={labelId} className="beyListbox__label">{option.label}</span>
                {option.hint && <span id={hintId} className="beyListbox__hint">{option.hint}</span>}
            </span>
        </div>
    );
});

// A visible list, following the listbox pattern. Arrows only move focus, Space,
// Enter or a click selects, so arrowing through never fires a save per row.
// Controlled like Select: a row is only marked once `value` says so, unless `optimistic`.
export default function Listbox({
    options,
    value: valueProp,
    onValueChange,
    optimistic = false,
    selectionMode = "single",
    name,
    label,
    disabled: disabledProp = false,
    invalid: invalidProp,
    readOnly = false,
    required: requiredProp,
    status: statusProp,
    successLabel = "Updated",
    errorLabel = "Could not update, try again",
    empty,
    virtualAfter = 100,
    scrollRef,
    className,
    ref,
    id,
    onKeyDown,
    onBlur,
    "aria-describedby": describedByProp,
    ...rest
}: ListboxProps) {
    const disabled = useDisabled(disabledProp);
    const auto = useId();
    const field = useFieldControl({ id, invalid: invalidProp, required: requiredProp, "aria-describedby": describedByProp });
    const own = useRef<HTMLDivElement>(null);
    const setRef = useMemo(() => mergeRef(own, ref), [ref]);
    const { status: observed, observe } = useStatus(statusProp, { success: successLabel, error: errorLabel }, own);
    const opt = useOptimisticValue<string[], string>(valueProp, errorLabel, own);
    const value = opt.shown;
    const status = statusProp ?? (opt.failed ? "error" : observed);
    const busy = status === "loading";
    const blocked = disabled || readOnly || (busy && !optimistic);
    const multi = selectionMode === "multiple";
    const els = useRef(new Map<string, HTMLDivElement>());
    const anchor = useRef<string | null>(null);
    const [active, setActive] = useState<string | null>(null);
    const [typed] = useState(typeBuffer);
    // The option a pending change is for. An external status lands on the first selected one.
    const [target, setTarget] = useState<string | null>(null);
    if (status === "idle" && target !== null) setTarget(null);
    const marked = status === "idle" ? null : (opt.failed?.key ?? target ?? value[0] ?? null);

    const selected = new Set(value);
    const enabled = (o: ListboxOption | undefined) => o !== undefined && !o.disabled;
    // The one tab stop: the focused option, else the first selected, else the first enabled.
    const stop = [options.find((o) => o.value === active), options.find((o) => selected.has(o.value)), options.find((o) => !o.disabled)]
        .find(enabled)?.value;

    const virtual = options.length > virtualAfter;
    const list = useMemo(() => listRows(options), [options]);
    const rows = useVirtualRows({ on: virtual, keys: virtual ? list.keys : NO_KEYS, entries: () => els.current, list: own, scrollRef });
    // An option keys moved focus to before it was mounted. `reveal` already scrolled it into view.
    const [goTo, setGoTo] = useState<string | null>(null);
    useLayoutEffect(() => {
        if (goTo !== null) els.current.get(goTo)?.focus({ preventScroll: true });
    }, [goTo]);
    // Virtual: the rows near the view, plus the tab stop and the row focus is heading to.
    const indexOf = (v: string | null | undefined) => options.findIndex((o) => o.value === v);
    const shown = rows.offsets ? mountedRows(list, rows.start, rows.end, indexOf(stop), indexOf(goTo)) : undefined;

    const named = field.labelId !== undefined || label !== undefined || rest["aria-label"] !== undefined || rest["aria-labelledby"] !== undefined;
    useEffect(() => {
        if (isDev && !named) console.warn("[Listbox] has no label and no Field, so it is announced as an unnamed list.");
    }, [named]);

    const commit = (next: Set<string>, at: string) => {
        if (blocked) return;
        const picks = orderPicks(options, next, value);
        if (picks.length === value.length && picks.every((v) => selected.has(v))) return;
        if (optimistic) opt.run(picks, () => onValueChange(picks), at);
        else setTarget(observe(onValueChange(picks)) ? at : null);
    };

    const pick = (option: ListboxOption) => {
        if (!enabled(option) || blocked) return;
        anchor.current = option.value;
        if (!multi) return commit(new Set([option.value]), option.value);
        const next = new Set(selected);
        if (next.has(option.value)) next.delete(option.value);
        else next.add(option.value);
        commit(next, option.value);
    };

    // Adds every enabled option between the anchor and `to`, keeping what was already picked.
    const range = (to: number, from = options.findIndex((o) => o.value === anchor.current)) => {
        const start = from < 0 ? to : from;
        const [a, b] = start < to ? [start, to] : [to, start];
        const next = new Set(selected);
        for (const o of options.slice(a, b + 1)) if (!o.disabled) next.add(o.value);
        commit(next, options[to].value);
    };

    const focus = (i: number) => {
        const option = options[i];
        if (!option) return;
        const el = els.current.get(option.value);
        if (el) return el.focus();
        revealOption(list, rows.reveal, i);
        setGoTo(option.value);
    };

    // Options take no handlers of their own, so they stay memoized.
    const optionAt = (e: SyntheticEvent) => {
        const el = (e.target as Element).closest<HTMLElement>('[role="option"]');
        return el && e.currentTarget.contains(el) ? options.findIndex((o) => o.value === el.dataset.value) : -1;
    };

    const handleKey = (e: KeyboardEvent<HTMLDivElement>) => {
        onKeyDown?.(e);
        if (e.defaultPrevented || e.altKey || disabled) return;
        const at = options.findIndex((o) => o.value === stop);
        const mod = e.ctrlKey || e.metaKey;
        const key = e.key;
        if (MOVES.includes(key)) {
            if (mod && !(multi && e.shiftKey && (key === "Home" || key === "End"))) return;
            const to = nextRow(options, at, key);
            // Shift+arrow extends the selection, so it stops at the ends instead of wrapping.
            const stuck = key === "ArrowDown" ? to <= at : key === "ArrowUp" ? to >= at : false;
            if (e.shiftKey && multi && stuck) return e.preventDefault();
            focus(to);
            if (multi && e.shiftKey) {
                if (key === "Home" || key === "End") range(to, at);
                else pick(options[to]);
            }
        } else if (key === " " && !typed.active) {
            if (multi && e.shiftKey) range(at);
            else if (options[at]) pick(options[at]);
        } else if (key === "Enter") {
            if (options[at]) pick(options[at]);
        } else if (multi && mod && key.toLowerCase() === "a") {
            const all = options.filter((o) => !o.disabled).map((o) => o.value);
            // Pressing it again with everything picked clears it. Disabled and unlisted picks stay.
            const clear = all.every((v) => selected.has(v));
            const next = new Set(selected);
            for (const v of all) {
                if (clear) next.delete(v);
                else next.add(v);
            }
            commit(next, options[at]?.value ?? all[0]);
        } else if (key.length === 1 && !mod) {
            // A space mid-word reaches here and belongs to the search.
            const to = typeahead(options, typed.add(key), at);
            if (to >= 0) focus(to);
        } else return;
        e.preventDefault();
    };

    const hidden = name ? value.map((v) => <input key={v} type="hidden" name={name} value={v} disabled={disabled} />) : null;

    if (!options.length) {
        return (
            <div {...rest} ref={ref} id={field.id} aria-describedby={field.describedBy} className={cx("beyListbox", "beyListbox--empty", className)}>
                {empty ?? <EmptyState title="No options" />}
                {hidden}
            </div>
        );
    }

    return (
        <>
            <div
                aria-label={field.labelId ? undefined : label}
                aria-labelledby={field.labelId}
                {...rest}
                ref={setRef}
                id={field.id}
                role="listbox"
                data-virtual={rows.offsets ? "" : undefined}
                style={rows.offsets ? { ...rest.style, "--bey-listbox-rows": `${rows.height}px` } as CSSProperties : rest.style}
                aria-multiselectable={multi || undefined}
                aria-describedby={field.describedBy}
                aria-invalid={field.invalid || undefined}
                aria-required={field.required || undefined}
                aria-readonly={readOnly || undefined}
                aria-disabled={disabled || undefined}
                aria-busy={busy || undefined}
                data-bey-status={status !== "idle" ? status : undefined}
                className={cx("beyListbox", "scroll-contain", "ui-text", multi && "beyListbox--multiple", busy && "beyListbox--busy", disabled && "deactive", className)}
                onKeyDown={handleKey}
                onBlur={(e) => {
                    onBlur?.(e);
                    // Tabbing back in lands on the selected option again, not the last one passed.
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setActive(null);
                }}
                onFocus={(e) => {
                    const option = options[optionAt(e)];
                    if (option) {
                        if (enabled(option)) setActive(option.value);
                        setGoTo(null);
                    }
                    rest.onFocus?.(e);
                }}
                onClick={(e) => {
                    const i = optionAt(e);
                    const option = options[i];
                    if (enabled(option) && !disabled) {
                        setActive(option.value);
                        if (multi && e.shiftKey) range(i);
                        else pick(option);
                    }
                    rest.onClick?.(e);
                }}
            >
                <GroupedRows list={list} idBase={auto} shown={shown} place={rows.place} els={els} option={(i, place, groupId) => {
                    const option = options[i];
                    return (
                        <OptionRow
                            key={option.value}
                            option={option}
                            labelId={`${auto}l${i}`}
                            hintId={option.hint ? `${auto}h${i}` : undefined}
                            groupId={groupId}
                            on={selected.has(option.value)}
                            mark={marked === option.value ? status : undefined}
                            tabbable={!disabled && option.value === stop}
                            listDisabled={disabled}
                            posInSet={rows.offsets ? i + 1 : undefined}
                            setSize={rows.offsets ? options.length : undefined}
                            top={place?.top}
                            left={place?.left}
                            right={place?.right}
                            els={els}
                        />
                    );
                }} />
            </div>
            {hidden}
        </>
    );
}
