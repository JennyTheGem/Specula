"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { ownerWindow } from "../dom";
import { useOwnerDocument } from "../useOwnerDocument";

type EyeDropperApi = new () => { open(options?: { signal?: AbortSignal }): Promise<{ sRGBHex: string }> };
const eyeDropper = (view: Window) => (view as unknown as { EyeDropper?: EyeDropperApi }).EyeDropper;
const noSubscribe = () => () => {};

export interface EyeDropper {
    /** False on the server, while hydrating and where the browser has no eyedropper. Show the button only while true. */
    supported: boolean;
    /** True while it samples, so a panel can step aside. */
    picking: boolean;
    /** Samples a colour from the screen as `#rrggbb`. Needs a press or key first. Null when dismissed, refused or already sampling. */
    pick: () => Promise<string | null>;
}

/** Picks a colour from anywhere on the screen. Dismissing it is not an error, and unmounting closes it. */
export function useEyeDropper(): EyeDropper {
    const doc = useOwnerDocument();
    const supported = useSyncExternalStore(noSubscribe, () => Boolean(eyeDropper(ownerWindow(doc))), () => false);
    const [picking, setPicking] = useState(false);
    const run = useRef<AbortController | null>(null);

    useEffect(() => () => run.current?.abort(), []);

    const pick = useCallback(async () => {
        const view = ownerWindow(doc);
        const Api = eyeDropper(view);
        if (!Api || run.current) return null;
        const { signal } = (run.current = new AbortController());
        // Escape dismisses the eyedropper, so it must not also close a dialog or popover around the button.
        const keep = (event: KeyboardEvent) => {
            if (event.key === "Escape") event.preventDefault();
        };
        view.addEventListener("keydown", keep, true);
        setPicking(true);
        try {
            const { sRGBHex } = await new Api().open({ signal });
            return signal.aborted ? null : sRGBHex;
        } catch {
            return null;
        } finally {
            view.removeEventListener("keydown", keep, true);
            run.current = null;
            setPicking(false);
        }
    }, [doc]);

    return useMemo(() => ({ supported, picking, pick }), [supported, picking, pick]);
}
