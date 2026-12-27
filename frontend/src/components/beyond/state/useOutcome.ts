"use client";

import { useEffect, useRef, useState, type RefObject } from "react";

import { CheckGlyph, CloseGlyph, WarningGlyph } from "../icon/statusGlyphs";
import { announce } from "./announce";
import { STATUS_DWELL, type Status } from "./status";

/** The glyph each tone is marked with, so a tone never rests on its colour. */
export const TONE_GLYPH = { success: CheckGlyph, warning: WarningGlyph, danger: CloseGlyph } as const;

// Longer than this and setTimeout fires at once.
const LONGEST = 2 ** 31 - 1;

/** The outcome a `status` shows: success or error until its dwell is up, announced once as it arrives. An empty label says nothing. `near` is the element it is about, so it is announced in the window that is in. */
export function useOutcome(status: Status | undefined, successLabel: string, errorLabel: string, dwell?: number, near?: RefObject<Element | null>) {
    const [dwelt, setDwelt] = useState<Status>();
    const [last, setLast] = useState(status);
    if (status !== last) {
        setLast(status);
        setDwelt(undefined);
    }
    useEffect(() => {
        if (status !== "success" && status !== "error") return;
        const ms = dwell ?? STATUS_DWELL[status];
        if (!(ms <= LONGEST)) return;
        const timer = window.setTimeout(() => setDwelt(status), Math.max(0, ms));
        return () => window.clearTimeout(timer);
    }, [status, dwell]);
    const outcome = (status === "success" || status === "error") && status !== dwelt ? status : undefined;

    // Only a new outcome is news; one already showing on mount is read with the page.
    const said = useRef(outcome);
    useEffect(() => {
        const label = outcome === "success" ? successLabel : errorLabel;
        if (outcome && outcome !== said.current && label) announce(label, "polite", near?.current);
        said.current = outcome;
    }, [outcome, successLabel, errorLabel, near]);

    return outcome;
}
