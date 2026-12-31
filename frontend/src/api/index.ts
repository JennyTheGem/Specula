import { ApiError, MustChangePasswordError } from "./confirm";
import { pickedReal } from "./devSource";
import { createRealApi } from "./real";
import { createSampleDev } from "./sampleDev";
import { SAMPLE_SETUP_CODE } from "./sampleSetup";
import type { Api } from "./types";

// The one place that picks where data comes from. A build holds nothing of the sample.
const sample = import.meta.env.DEV && !pickedReal() ? createSampleDev() : null;
const source: Api = sample?.api ?? createRealApi();

let mustChange = async () => {};
/** then: runs when any call failed with a MustChangePasswordError, before its caller hears of it. */
export const onMustChangePassword = (then: () => Promise<void>) => void (mustChange = then);
let signedOut = async () => {};
/** The same for a call that found the session gone. */
export const onSignedOut = (then: () => Promise<void>) => void (signedOut = then);

const watched = (key: keyof Api) =>
  (...args: never[]) => {
    const answer = (source[key] as (...args: never[]) => unknown)(...args);
    if (!(answer instanceof Promise)) return answer;
    return answer.catch(async (error: unknown) => {
      if (error instanceof MustChangePasswordError) await mustChange().catch(() => {});
      // What it does is ask session(), which must not start it again.
      if (error instanceof ApiError && error.code === "signedOut" && key !== "session") await signedOut().catch(() => {});
      throw error;
    });
  };
export const api = Object.fromEntries((Object.keys(source) as (keyof Api)[]).map((key) => [key, watched(key)])) as Api;
/** For src/dev only. Null with the real backend. */
export const dev = sample?.dev ?? null;

/** Whether the pages say that this is sample data. */
export const isSample = import.meta.env.DEV && sample !== null;
/** Shown only beside the note about sample data. Null with the real backend. */
export const sampleSetupCode: string | null = import.meta.env.DEV && sample ? SAMPLE_SETUP_CODE : null;

export { ApiError, ConfirmError, MustChangePasswordError, NotBuiltError, NotOwnPasswordError, SamePasswordError } from "./confirm";
export type * from "./activity";
export type * from "./discord";
export type * from "./game";
export type * from "./types";
