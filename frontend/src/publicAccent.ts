import { create } from "zustand";

/** The accent of the server whose public page is open. The page shows no servers, so it cannot come from the list. */
export const usePublicAccent = create<{ accent: string | null }>(() => ({ accent: null }));
