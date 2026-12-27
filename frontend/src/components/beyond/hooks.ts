"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, type Ref, type RefObject } from "react";

export { OwnerDocumentContext, useOwnerDocument } from "./useOwnerDocument";

/** One ref for the component's own use and the caller's, whichever kind it is. A cleanup the caller's ref returns runs in place of a call with null, as React does it. */
export function mergeRef<T>(own: RefObject<T | null>, ref?: Ref<T>) {
    let cleanup: (() => void) | void;
    return (node: T | null) => {
        own.current = node;
        if (typeof ref === "function") {
            if (node === null && cleanup) {
                cleanup();
                cleanup = undefined;
            } else cleanup = ref(node);
        } else if (ref) ref.current = node;
    };
}

/** mergeRef that stays the same callback across renders, so React does not detach and reattach the caller's ref on each one. */
export function useMergedRef<T>(own: RefObject<T | null>, ref?: Ref<T>) {
    return useMemo(() => mergeRef(own, ref), [own, ref]);
}

/** A handler that keeps one identity and calls the newest `fn`, so memoized rows can take it. Events only, not render. */
export function useStableHandler<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
    const latest = useRef(fn);
    useLayoutEffect(() => {
        latest.current = fn;
    });
    return useCallback((...args: A) => latest.current(...args), []);
}

/** Runs onReset when the control's form resets: form.reset() fires no input event, so state kept beside the DOM follows it here. */
export function useFormReset(control: RefObject<{ form: HTMLFormElement | null } | null>, onReset: () => void) {
    // Every render, so a `form` attribute change or a control mounted later is picked up.
    useEffect(() => {
        const form = control.current?.form;
        if (!form) return;
        form.addEventListener("reset", onReset);
        return () => form.removeEventListener("reset", onReset);
    });
}
