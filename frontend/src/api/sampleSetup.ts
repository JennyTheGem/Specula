import { readSetupCode } from "../../../shared/setupCode.ts";
import { ApiError } from "./confirm";
import { stored } from "./sampleStore";
import type { SetupAccess } from "./types";

/** The real code is random, and only the backend's log shows it. */
export const SAMPLE_SETUP_CODE = "K7QM-3XWP";
const TRIES = 5;
const WAIT = 60_000;

/** What stands before the setup: a code that has to be right once, with a wait after five wrong ones. */
export function createSampleSetup() {
  const store = stored("specula-sample-setup");
  const read = () => {
    let value: unknown;
    try {
      value = JSON.parse(store.get() ?? "");
    } catch {
      // Nothing is saved yet.
    }
    const { accepted, wrong, until } = Object(value);
    return { accepted: accepted === true, wrong: Number(wrong) || 0, until: Number(until) || 0 };
  };
  const access = (): SetupAccess => {
    const { accepted, until } = read();
    const left = until - Date.now();
    // More than the wait: the clock was set back.
    return { accepted, waitFor: accepted || left > WAIT ? 0 : Math.max(0, left) };
  };
  return {
    access,
    send(code: string): SetupAccess {
      const now = access();
      // While it waits not even the right one counts.
      if (now.accepted || now.waitFor > 0) return now;
      const wrong = read().wrong + 1;
      if (readSetupCode(code) === readSetupCode(SAMPLE_SETUP_CODE)) store.set(JSON.stringify({ accepted: true }));
      else store.set(JSON.stringify(wrong < TRIES ? { wrong } : { until: Date.now() + WAIT }));
      return access();
    },
    need() {
      if (!access().accepted) throw new ApiError("forbidden");
    },
    forget: () => store.set(null),
  };
}
