"use client";

import { useLayoutEffect, useMemo, useRef, type ComponentProps, type FocusEvent, type KeyboardEvent, type ReactNode, type Ref } from "react";

import { AnimatePresence, motion, useIsPresent } from "../../animate/motion";
import { useSprings } from "../../animate/springs";
import { usePopRoot } from "../../animate/usePopRoot";
import { useSwing } from "../../animate/useSwing";
import { activeElement, focusLost } from "../../dom";
import { CloseGlyph } from "../../icon/statusGlyphs";
import { rovingFocus } from "../../keys/listKeys";
import { useNumberText } from "../../settings/locale";
import { announce } from "../../state/announce";
import { useControllableState } from "../../state/useControllableState";
import { cx, mergeRef, useMergedRef } from "../../utils";
import Button, { type ButtonSize } from "../button/Button";
import "./filterChips.css";

export type FilterChip = {
    value: string;
    label: string;
    /** An icon name or any node before the label. */
    icon?: ReactNode;
    /** How many results this filter has, shown after the label and read with it. */
    count?: number;
    disabled?: boolean;
};

export type FilterChipsProps = {
    /** { value, label, icon?, count?, disabled? } per chip. A count shows after the label and is read with it. */
    options: FilterChip[];
    /** The values that are on, controlled. Leave it out and pass `defaultValue` to let the row hold them. */
    value?: string[];
    /** The values on at first, when the row holds them itself. */
    defaultValue?: string[];
    /** Called with the new list after every toggle, removal or Clear all. */
    onValueChange?: (value: string[]) => void;
    /** On by default. Off makes a single-select row: turning one on turns the others off, and pressing the one that is on turns it
     *  off, so the row can end up with none on. When one must always stay on, use a segmented Button.Group. */
    multiple?: boolean;
    /** Shows only the filters that are on, each removed by its press. For a row of applied filters above results. */
    removable?: boolean;
    /** Shows Clear all once two or more are on. A disabled option that is on stays on. */
    clearable?: boolean;
    /** The toolbar's accessible name. */
    label?: string;
    /** The Clear all text. */
    clearLabel?: string;
    /** A removable chip's accessible name. */
    removeLabel?: (label: string) => string;
    /** Announced after a removable chip goes, where focus has moved on. Set to return "" to stay silent. */
    removedLabel?: (label: string) => string;
    /** Announced after Clear all. Set to "" to stay silent. */
    clearedLabel?: string;
    /** The Button size of every chip. */
    size?: ButtonSize;
    /** Every chip stays focusable and says it is unavailable. */
    disabled?: boolean;
    ref?: Ref<HTMLDivElement>;
} & Omit<ComponentProps<"div">, "children" | "onChange" | "role" | "ref" | "defaultValue">;

const ITEMS = "button";

// Inert while it leaves, so focus and the arrow keys skip it.
function Slot({ children, ref }: { children: ReactNode; ref?: Ref<HTMLSpanElement> }) {
    const present = useIsPresent();
    const springs = useSprings();
    const own = useRef<HTMLSpanElement>(null);
    const swing = useSwing(springs.pop, own, ".beyFilterChips", true);
    const from = springs.reduceMotion ? { opacity: 0 } : { opacity: 0, scale: 0.9 };
    return (
        <motion.span
            ref={useMergedRef(own, ref)}
            layout="position"
            className="beyFilterChips__slot"
            data-leaving={present ? undefined : ""}
            inert={!present}
            initial={from}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ ...from, transition: springs.exit }}
            {...swing}
        >
            {children}
        </motion.span>
    );
}

/** A row of filter chips that toggle, or the applied filters with a press to remove each, plus Clear all. */
export default function FilterChips({
    options,
    value,
    defaultValue = [],
    onValueChange,
    multiple = true,
    removable = false,
    clearable = true,
    label = removable ? "Applied filters" : "Filters",
    clearLabel = "Clear all",
    removeLabel = (name) => `Remove ${name}`,
    removedLabel = (name) => `${name} removed`,
    clearedLabel = "Filters cleared",
    size = "sm",
    disabled = false,
    className,
    onKeyDown,
    onFocus,
    ref,
    ...rest
}: FilterChipsProps) {
    const number = useNumberText();
    const [on, set] = useControllableState({ value, defaultValue, onChange: onValueChange });
    const rootRef = useRef<HTMLDivElement | null>(null);
    const popRoot = usePopRoot(rootRef);
    const setRoot = useMemo(() => mergeRef(rootRef, ref), [ref]);
    const current = useRef<HTMLElement | null>(null);
    // Where focus goes once a chip or Clear all has left: that index, or the row itself when nothing is left.
    const focusTo = useRef<number | null>(null);

    const items = () => Array.from(rootRef.current?.querySelectorAll<HTMLElement>(ITEMS) ?? []).filter((el) => !el.closest("[data-leaving]"));
    const rove = (stop: HTMLElement | null) => {
        const all = items();
        const at = stop && all.includes(stop) ? stop : all[0];
        current.current = at ?? null;
        for (const el of all) el.tabIndex = el === at ? 0 : -1;
    };
    useLayoutEffect(() => {
        const to = focusTo.current;
        focusTo.current = null;
        const root = rootRef.current;
        // Not when focus has moved out of the row since, as when the app kept the value and rendered later.
        if (to !== null && (focusLost(root) || root?.contains(activeElement(root)))) {
            const all = items();
            const next = all[Math.min(to, all.length - 1)] ?? null;
            rove(next);
            (next ?? root)?.focus();
            return;
        }
        rove(current.current);
    });

    const toggle = (chip: FilterChip) => {
        if (disabled || chip.disabled) return;
        const has = on.includes(chip.value);
        set(has ? on.filter((v) => v !== chip.value) : multiple ? [...on, chip.value] : [chip.value]);
    };
    const remove = (chip: FilterChip, index: number) => {
        if (disabled || chip.disabled) return;
        focusTo.current = index;
        set(on.filter((v) => v !== chip.value));
        const said = removedLabel(chip.label);
        if (said) announce(said, "polite", rootRef.current);
    };
    const clear = () => {
        if (disabled) return;
        focusTo.current = 0;
        set(on.filter((v) => options.find((o) => o.value === v)?.disabled));
        if (clearedLabel) announce(clearedLabel, "polite", rootRef.current);
    };

    const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        onKeyDown?.(event);
        if (!event.defaultPrevented) rovingFocus(event, items());
    };
    const handleFocus = (event: FocusEvent<HTMLDivElement>) => {
        onFocus?.(event);
        const target = event.target as HTMLElement;
        if (target.matches(ITEMS)) rove(target);
    };

    const shown = removable ? options.filter((o) => on.includes(o.value)) : options;
    const chip = { tone: "field", shape: "pill", size, tooltip: false, focusableWhenDisabled: true } as const;

    return (
        <div
            aria-label={rest["aria-labelledby"] ? undefined : label}
            {...rest}
            ref={setRoot}
            role="toolbar"
            aria-orientation="horizontal"
            // The row takes focus when the last removable chip goes.
            tabIndex={removable ? -1 : undefined}
            className={cx("beyFilterChips", className)}
            onKeyDown={handleKeyDown}
            onFocus={handleFocus}
        >
            <AnimatePresence initial={false} mode="popLayout" root={popRoot}>
                {shown.map((option, i) => (
                    <Slot key={option.value}>
                        {removable ? (
                            <Button
                                {...chip}
                                className="beyFilterChips__chip"
                                icon={option.icon}
                                iconEnd={<CloseGlyph />}
                                badge={option.count === undefined ? undefined : number(option.count)}
                                aria-label={removeLabel(option.label) + (option.count === undefined ? "" : `, ${number(option.count)}`)}
                                disabled={disabled || option.disabled}
                                onClick={() => remove(option, i)}
                            >
                                {option.label}
                            </Button>
                        ) : (
                            <Button
                                {...chip}
                                className="beyFilterChips__chip"
                                icon={option.icon}
                                badge={option.count === undefined ? undefined : number(option.count)}
                                // A comma, or the label and count run together as "PDF12".
                                aria-label={option.count === undefined ? undefined : `${option.label}, ${number(option.count)}`}
                                pressed={on.includes(option.value)}
                                disabled={disabled || option.disabled}
                                onClick={() => toggle(option)}
                            >
                                {option.label}
                            </Button>
                        )}
                    </Slot>
                ))}
                {clearable && on.length >= 2 && (
                    <Slot key="beyFilterChips-clear">
                        <Button tone="ghost" shape="pill" size={size} focusableWhenDisabled disabled={disabled} onClick={clear}>
                            {clearLabel}
                        </Button>
                    </Slot>
                )}
            </AnimatePresence>
        </div>
    );
}
