"use client";

import { useLayoutEffect, useRef, useSyncExternalStore } from "react";

import { lookDocument } from "../dom";
import { useOwnerDocument } from "../hooks";
import { usePersistentState } from "../state/usePersistentState";
import { applyCustomTheme, CUSTOM_THEME_KEY, CUSTOM_THEME_MARK, isCustomTheme, keepColors, type CustomTheme } from "./customTheme";

const noop = () => () => {};

export type CustomThemeOptions = {
    /** The localStorage key the theme is kept under. */
    storageKey?: string;
};

/**
 * The user's own theme, kept in localStorage, in sync across tabs, and applied to <html>. null is none.
 * It lies over the light and the dark theme, so ThemeSwitcher still switches between those.
 */
export function useCustomTheme({ storageKey = CUSTOM_THEME_KEY }: CustomThemeOptions = {}) {
    const [theme, setTheme] = usePersistentState<CustomTheme | null>(storageKey, null, { validate: (value) => value === null || isCustomTheme(value) });
    const doc = useOwnerDocument();
    // False while hydrating, when the kept theme is not read yet and the head script's one has to stay.
    const client = useSyncExternalStore(noop, () => true, () => false);
    // The <html> this writes to, and what puts its own colours back. The theme stays there on unmount, as another part of the app may show it too.
    const applied = useRef<{ root: HTMLElement; undo: () => void }>(undefined);

    useLayoutEffect(() => {
        if (!client) return;
        const root = lookDocument(doc).documentElement;
        const before = applied.current;
        if (before?.root !== root) {
            // A provider learns a moment after the first pass that it is in another document: the page gets its own back.
            before?.undo();
            applied.current = { root, undo: keepColors(root) };
        }
        if (theme || root.hasAttribute(CUSTOM_THEME_MARK)) applyCustomTheme(theme, root);
    }, [client, theme, doc]);

    return { theme, setTheme };
}
