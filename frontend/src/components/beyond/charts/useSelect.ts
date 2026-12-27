"use client";

import { useRef, type KeyboardEvent } from "react";

/**
 * Selecting an entry of a chart: a click or a tap on it, or Enter and Space while it is read.
 * A press that goes on to read another one selects none.
 */
export function useSelect(onSelect?: (index: number) => void) {
    const press = useRef<{ index: number | null; moved: boolean } | null>(null);
    return {
        down: (index: number | null) => { press.current = { index, moved: false }; },
        move: (index: number | null) => { if (press.current && press.current.index !== index) press.current.moved = true; },
        cancel: () => { press.current = null; },
        click: () => {
            const { index, moved } = press.current ?? { index: null, moved: false };
            press.current = null;
            if (index !== null && !moved) onSelect?.(index);
        },
        /** Whether the key was one that selects. */
        key: (e: KeyboardEvent<HTMLElement>, current: number | null) => {
            if (!onSelect || current === null || e.target !== e.currentTarget || (e.key !== "Enter" && e.key !== " ")) return false;
            if (e.altKey || e.ctrlKey || e.metaKey) return false;
            e.preventDefault();
            if (!e.repeat) onSelect(current);
            return true;
        },
    };
}
