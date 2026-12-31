const KEY = "specula-dev-real";

/** On the dev server: whether this browser picked the real backend. A build never asks. */
export function pickedReal() {
  try {
    return localStorage.getItem(KEY) !== null;
  } catch {
    return false;
  }
}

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
