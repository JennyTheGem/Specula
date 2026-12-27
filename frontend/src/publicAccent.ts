import { useLayoutEffect } from "react";
import { create } from "zustand";

/** The accent of the server whose public page is open. The page shows no servers, so it cannot come from the list. */
export const usePublicAccent = create<{ accent: string | null }>(() => ({ accent: null }));

/** Colours the app for as long as the public page that asks is open. */
export function useGiveAccent(accent: string | null | undefined) {
  useLayoutEffect(() => {
    if (!accent) return;
    usePublicAccent.setState({ accent });
    return () => usePublicAccent.setState({ accent: null });
  }, [accent]);
}
