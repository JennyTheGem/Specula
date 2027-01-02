import { create } from "zustand";

const KEY = "specula-dev-tools";

const read = () => {
  try {
    return sessionStorage.getItem(KEY) === "open";
  } catch {
    return false;
  }
};

// Pure, so a production build drops it.
export const useDev = /* @__PURE__ */ create(() => ({ open: read(), stage: 0, unencrypted: false }));

export function showDev(open: boolean) {
  useDev.setState({ open });
  try {
    sessionStorage.setItem(KEY, open ? "open" : "");
  } catch {
    // Storage is blocked: it lasts until a reload.
  }
}

/** Starts the page over, for a new session or new data. */
export const restage = () => useDev.setState(({ stage }) => ({ stage: stage + 1 }));
