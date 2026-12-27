import { createSampleApi } from "./sample";
import { createSampleDev } from "./sampleDev";
import type { Api } from "./types";

const sample = import.meta.env.DEV ? createSampleDev() : null;

// The one place that picks where data comes from.
export const api: Api = sample?.api ?? createSampleApi();
/** For src/dev only. Null in a production build. */
export const dev = sample?.dev ?? null;

export { ConfirmError } from "./confirm";
export type * from "./game";
export type * from "./types";
