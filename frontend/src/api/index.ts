import { createSampleApi } from "./sample";
import type { Api } from "./types";

// The one place that picks where data comes from.
export const api: Api = createSampleApi();

export type * from "./types";
