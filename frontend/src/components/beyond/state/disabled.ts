"use client";

import { createContext, useContext, useEffect } from "react";

import { useStableHandler } from "../utils";

/** True inside a disabled Fieldset. The browser disables only native buttons and inputs there, so every other control reads this. */
export const DisabledContext = createContext(false);

/** A control's own `disabled`, or the disabled Fieldset around it. */
export const useDisabled = (own = false): boolean => useContext(DisabledContext) || own;

/** Runs `stop` when a control turns off, so a drag, a lifted row or an open list does not go on. It must do nothing when nothing is under way. */
export function useStopWhenOff(off: boolean, stop: () => void): void {
    const run = useStableHandler(stop);
    useEffect(() => {
        if (off) run();
    }, [off, run]);
}
