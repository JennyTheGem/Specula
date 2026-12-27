"use client";

import { useSyncExternalStore } from "react";

import { ownerWindow } from "../dom";

type NavigationLike = EventTarget & { canGoBack?: boolean; canGoForward?: boolean };
// The page's own history, also from inside a popout.
const nav = () => (ownerWindow() as { navigation?: NavigationLike }).navigation;

const subscribe = (change: () => void) => {
    ownerWindow().addEventListener("popstate", change);
    nav()?.addEventListener("currententrychange", change);
    return () => {
        ownerWindow().removeEventListener("popstate", change);
        nav()?.removeEventListener("currententrychange", change);
    };
};
// The browser's canGoBack only sees this site's own entries, so a page reached from another site
// also counts when nothing lies ahead of it. Where the browser cannot say, any earlier page counts.
const canGoBack = () => {
    const n = nav();
    if (n?.canGoBack === undefined) return history.length > 1;
    return n.canGoBack || (history.length > 1 && !n.canGoForward);
};
// Unknown on the server, so a page opened directly never shows a dead back button.
const onServer = () => false;

/** Whether `history.back()` has a page to go to. A page opened directly has none. */
export function useCanGoBack(): boolean {
    return useSyncExternalStore(subscribe, canGoBack, onServer);
}
