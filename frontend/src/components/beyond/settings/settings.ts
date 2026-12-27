"use client";

import { createContext, useContext } from "react";
import { isDev } from "../utils";
import { DEFAULT_SETTINGS, type BeyondSettings } from "./defaults";

export type { BeyondSettings, ReduceMotion } from "./defaults";

export const SettingsContext = createContext<BeyondSettings>(DEFAULT_SETTINGS);

export function useBeyondSettings(): BeyondSettings {
    return useContext(SettingsContext);
}

/** A change to some settings, or null to drop every change and go back to the provider's props. */
export type SettingsUpdate = (patch: Partial<BeyondSettings> | null) => void;

export const SettingsUpdateContext = createContext<SettingsUpdate>(() => {
    if (isDev) console.warn("useSetBeyondSettings: no BeyondProvider above, so the change goes nowhere.");
});

/** Changes settings from inside the app, such as a settings screen. Kept across reloads when the provider has `persist`. Targets the nearest provider. */
export function useSetBeyondSettings(): SettingsUpdate {
    return useContext(SettingsUpdateContext);
}
