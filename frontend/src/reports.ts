import type { Server } from "./api";

/** Open ones of one server. */
export const MAX_REPORTS = 100;
/** Characters of what happened. */
export const MAX_REPORT = 500;

/** What waits for someone on a server's players page. */
export const waitingIn = ({ requests, reports }: Pick<Server, "requests" | "reports">) => ({ requests: requests.length, reports: reports?.length ?? 0 });
