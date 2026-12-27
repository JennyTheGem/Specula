"use client";

import { useSyncExternalStore } from "react";

const noSubscribe = () => () => {};

/**
 * False in a server render and while the client hydrates it, true after. A client-only mount
 * is true at once, so it never renders a placeholder there.
 */
export function useHydrated(): boolean {
    return useSyncExternalStore(noSubscribe, () => true, () => false);
}
