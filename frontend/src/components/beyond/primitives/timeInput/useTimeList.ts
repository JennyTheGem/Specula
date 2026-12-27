"use client";

import { useRef } from "react";

import { useTimeZone } from "../../settings/locale";
import { wallTime } from "../../settings/zone";
import { nearest, pad } from "./segments";

/** Puts a list of times, a Listbox, on the picked time or the nearest one. Call `reset` as it opens. */
export function useTimeList(slots: string[], value: string) {
    const timeZone = useTimeZone();
    const focus = useRef<HTMLElement | null>(null);
    // Scrolled once per opening, so a re-render while open never jumps the list.
    const placed = useRef(false);
    // Points the panel's first focus at that time, and scrolls it into the middle.
    const ref = (list: HTMLDivElement | null) => {
        if (!list || !slots.length || placed.current) return;
        placed.current = true;
        const now = new Date(wallTime(new Date(), timeZone));
        const at = nearest(slots, value || `${pad(now.getUTCHours())}:${pad(now.getUTCMinutes())}`);
        const option = list.querySelectorAll<HTMLElement>('[role="option"]')[at];
        focus.current = option ?? null;
        if (option) list.scrollTop = option.offsetTop - (list.clientHeight - option.offsetHeight) / 2;
    };
    const reset = () => {
        placed.current = false;
    };
    return { ref, focus, reset };
}
