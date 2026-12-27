"use client";

import { useCallback, useSyncExternalStore } from "react";

import { ownerDocument, ownerWindow } from "../dom";
import { useOwnerDocument } from "../hooks";
import { useBeyondSettings } from "../settings/settings";

// Reduce-motion, read from the places it can come from: BeyondProvider's
// setting, the attributes on <html> that index.css styles off
// (data-reduce-motion forces it on, data-full-motion forces it off), and the
// OS preference.

const QUERY = "(prefers-reduced-motion: reduce)";

function read(doc: Document | null): boolean {
    const html = ownerDocument(doc).documentElement;
    // data-reduce-motion first: its CSS rules apply whatever else is set.
    if (html.hasAttribute("data-reduce-motion")) return true;
    if (html.hasAttribute("data-full-motion")) return false;
    return ownerWindow(doc).matchMedia?.(QUERY).matches ?? false;
}

function watch(doc: Document | null, onChange: () => void): () => void {
    const media = ownerWindow(doc).matchMedia?.(QUERY);
    media?.addEventListener("change", onChange);
    // The attributes are written by the app, not by the browser, so they need
    // their own observer: a media listener never fires for them.
    const observer = new MutationObserver(onChange);
    observer.observe(ownerDocument(doc).documentElement, { attributes: true, attributeFilter: ["data-reduce-motion", "data-full-motion"] });
    return () => {
        media?.removeEventListener("change", onChange);
        observer.disconnect();
    };
}

export function useReduceMotion(): boolean {
    const { reduceMotion } = useBeyondSettings();
    const doc = useOwnerDocument();
    const subscribe = useCallback((onChange: () => void) => watch(doc, onChange), [doc]);
    const fromPage = useSyncExternalStore(subscribe, () => read(doc), () => false);
    // The provider's value holds from the first render, before it writes <html>.
    return reduceMotion === "system" ? fromPage : reduceMotion === "on";
}
