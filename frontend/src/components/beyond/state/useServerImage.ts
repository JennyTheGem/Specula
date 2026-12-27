"use client";

import { useLayoutEffect, useRef, useState, type RefObject } from "react";

import { useHydrated } from "./useHydrated";

/**
 * For an image the server drew. The second value is true while `src` is still that one: the browser may
 * have painted it long before hydration, so it stays visible and never fades in again. An image that
 * loaded or broke before React listened gets its `load` or `error` event again.
 */
export function useServerImage(src: string | undefined): [RefObject<HTMLImageElement | null>, boolean] {
    const img = useRef<HTMLImageElement>(null);
    const hydrated = useHydrated();
    const [early, setEarly] = useState(hydrated ? undefined : src);
    // Another image ends it, so coming back to the first one fades in like any other.
    if (early !== undefined && early !== src) setEarly(undefined);

    useLayoutEffect(() => {
        const el = img.current;
        if (!early || !el?.complete) return;
        const tell = (type: "load" | "error") => {
            if (img.current === el && el.getAttribute("src") === early) el.dispatchEvent(new Event(type));
        };
        // An SVG without a size is 0 wide too, so only decoding tells it from a broken file.
        if (el.naturalWidth > 0) tell("load");
        else el.decode().then(() => tell("load"), () => tell("error"));
    }, [early]);

    return [img, early !== undefined && early === src];
}
