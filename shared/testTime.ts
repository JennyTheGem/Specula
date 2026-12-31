// Taken before a test can put fake ones in their place.
const real = performance;
const now = real.now.bind(real);
const next = setImmediate;

/** One round of the network, whatever the timers do. */
export const tick = () => new Promise<void>((resolve) => next(resolve));

/** Waits for something to come true, however long a busy computer takes. */
export async function until(is: () => unknown) {
  const start = now();
  while (!is()) {
    if (now() - start > 30_000) throw new Error(`Never: ${is}`);
    await tick();
  }
}

/** Long enough for anything on this machine to arrive. Only for what must not come. */
export async function settle(ms = 20) {
  const start = now();
  while (now() - start < ms) await tick();
}
