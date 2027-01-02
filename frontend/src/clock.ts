/** How many ms the backend is ahead of this device. Its answers say the time in whole seconds, so a small difference is none and a small change keeps what is there. Rounded up: no wait looks longer than it is. */
let ahead = 0;
const SAME = 3000;

/** at: what time it was at the backend a moment ago. NaN when an answer does not say. */
export function setClock(at: number) {
  if (Number.isNaN(at)) return;
  const off = at + 999 - Date.now();
  if (Math.abs(off - ahead) < SAME) return;
  ahead = Math.abs(off) < SAME ? 0 : off;
}

/** What time it is at the backend, for what counts down to a time it gave. */
export const backendNow = () => Date.now() + ahead;

/** When something at the backend happened by the clock of this device, at least a second ago: never "in 1 minute" or "now". */
export const happenedAt = (at: number) => Math.min(at - ahead, Date.now() - 1000);
