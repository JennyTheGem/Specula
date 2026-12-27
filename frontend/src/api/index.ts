import { createSampleApi } from "./sample";
import { createSampleDev } from "./sampleDev";
import { SAMPLE_SETUP_CODE } from "./sampleSetup";
import type { Api } from "./types";

const sample = import.meta.env.DEV ? createSampleDev() : null;

// The one place that picks where data comes from.
export const api: Api = sample?.api ?? createSampleApi();
/** For src/dev only. Null in a production build. */
export const dev = sample?.dev ?? null;

/** Shown only beside the note about sample data. Null with the real backend. */
export const sampleSetupCode: string | null = SAMPLE_SETUP_CODE;

export { ConfirmError, MustChangePasswordError, NotOwnPasswordError, SamePasswordError } from "./confirm";
export type * from "./activity";
export type * from "./discord";
export type * from "./game";
export type * from "./types";
