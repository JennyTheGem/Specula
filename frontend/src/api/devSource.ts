const KEY = "specula-dev-real";

/** On the dev server: whether this browser picked the real backend. */
function pickedReal() {
  try {
    return localStorage.getItem(KEY) !== null;
  } catch {
    return false;
  }
}

/** Whether the data here is the sample: on the dev server and in tests unless this browser picked the real backend, and always in a build with `--mode sample`. False in every other build, which drops what stands behind it. */
export const isSample = import.meta.env.MODE === "sample" || (import.meta.env.DEV && !pickedReal());

/** Starts the page over, since the data of the two never mix. */
export function pickReal(real: boolean) {
  try {
    if (real) localStorage.setItem(KEY, "1");
    else localStorage.removeItem(KEY);
  } catch {
    // Storage is blocked: it stays on sample data.
  }
  location.reload();
}
