/** Every host the backend ever calls. Fixed here, never from a request or a setting. */
const HOSTS = new Set(["api.minecraftservices.com", "sessionserver.mojang.com", "textures.minecraft.net"]);
/** In ms, for all of it and not only until the first byte. */
const LONGEST = 10_000;
/** In bytes, after unpacking. */
export const MOST = 2 * 1024 * 1024;

/** tooMany: the other side wants a rest (429). refused: a redirect, any other status that is no answer, or another type than asked for. */
export type OutsideProblem = "notAllowed" | "unreachable" | "tooLate" | "tooBig" | "tooMany" | "refused";
export class OutsideError extends Error {
  readonly problem: OutsideProblem;
  constructor(problem: OutsideProblem) {
    super(problem);
    this.problem = problem;
  }
}

/** The one way to call another host, only with GET. type is what has to come back, such as application/json. most: in bytes. Returns the whole body, null when nothing is there (404 or 204). Else it throws an OutsideError. */
export type Outside = (address: string, type: string, most?: number) => Promise<Buffer | null>;

/** Tests give what takes the place of fetch. */
export function createOutside(call: typeof fetch = fetch): Outside {
  return async (address, type, most = MOST) => {
    const url = URL.parse(address);
    // The origin has the port in it.
    if (!url || !HOSTS.has(url.host) || url.origin !== `https://${url.host}` || url.username || url.password) throw new OutsideError("notAllowed");
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), LONGEST);
    try {
      const answer = await call(url, { redirect: "manual", headers: { "user-agent": "Specula" }, signal: stop.signal });
      if (answer.status === 404 || answer.status === 204) return null;
      if (answer.status === 429) throw new OutsideError("tooMany");
      if (!answer.ok || answer.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== type) throw new OutsideError("refused");
      const parts: Uint8Array[] = [];
      let size = 0;
      for await (const part of answer.body ?? []) {
        size += part.length;
        if (size > most) throw new OutsideError("tooBig");
        parts.push(part);
      }
      return Buffer.concat(parts);
    } catch (error) {
      if (error instanceof OutsideError) throw error;
      throw new OutsideError(stop.signal.aborted ? "tooLate" : "unreachable");
    } finally {
      clearTimeout(timer);
      // What was not read is not loaded either.
      stop.abort();
    }
  };
}
