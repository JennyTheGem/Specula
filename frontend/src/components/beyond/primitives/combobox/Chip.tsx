"use client";

import { useRef, type MouseEvent, type ReactNode, type Ref } from "react";

import { AnimatePresence, motion, useIsPresent } from "../../animate/motion";
import { ARRIVE_SCALE, useSprings } from "../../animate/springs";
import { usePopRoot } from "../../animate/usePopRoot";
import { useSwing } from "../../animate/useSwing";
import { useMergedRef } from "../../hooks";
import { CloseGlyph } from "../../icon/statusGlyphs";
import Badge from "../badge/Badge";
import "./chip.css";

export type ChipProps = {
    /** Found again on the remove button as `data-bey-chip`. */
    value: string;
    label: string;
    removable: boolean;
    disabled: boolean;
    tabStop: boolean;
    removeLabel: string;
    buttonRef: (el: HTMLButtonElement | null) => void;
    onRemove: (event: MouseEvent<HTMLButtonElement>) => void;
    /** Glides to a new place by itself. Off when the field around it moves the chips. */
    glide?: boolean;
    ref?: Ref<HTMLLIElement>;
};

/** One removable value inside a text field's box. */
export function Chip({ value, label, removable, disabled, tabStop, removeLabel, buttonRef, onRemove, glide = true, ref }: ChipProps) {
    const springs = useSprings();
    const own = useRef<HTMLLIElement>(null);
    const setOwn = useMergedRef(own, ref);
    const swing = useSwing(springs.popover, own, ".beyInput", true);
    // A chip on its way out is gone for keys, pointers and screen readers at once.
    const present = useIsPresent();
    return (
        <motion.li
            ref={setOwn}
            layout={glide ? "position" : false}
            className="beyChip__item"
            initial={{ opacity: 0, scale: ARRIVE_SCALE }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: ARRIVE_SCALE, transition: springs.exit }}
            {...swing}
            inert={!present || undefined}
        >
            <Badge className="beyChip">
                <span className="beyChip__text">{label}</span>
                {removable && (
                    <button
                        ref={buttonRef}
                        type="button"
                        className="beyChip__remove"
                        aria-label={removeLabel}
                        tabIndex={tabStop ? 0 : -1}
                        disabled={disabled}
                        data-bey-chip={value}
                        onClick={onRemove}
                    >
                        <CloseGlyph />
                    </button>
                )}
            </Badge>
        </motion.li>
    );
}

/** The chips' list. It takes no box of its own, so the text field flows on after the last chip. */
export function ChipList({ label, children }: { label?: string; children: ReactNode }) {
    const list = useRef<HTMLUListElement>(null);
    const popRoot = usePopRoot(list);
    return (
        // role="list" keeps list semantics through display: contents.
        <ul ref={list} role="list" aria-label={label} className="beyChip__list">
            <AnimatePresence mode="popLayout" root={popRoot} initial={false}>{children}</AnimatePresence>
        </ul>
    );
}
