import { create } from "zustand";

/** True while a page has its own background, so the light behind it can rest. */
export const useBackdropCovered = create(() => false);
export const coverBackdrop = (on: boolean) => useBackdropCovered.setState(on, true);
