import { setClock } from "../clock";
import { ApiError, errorOf } from "./confirm";

/** An answer that takes longer does not come any more. */
export const LONGEST = 30_000;

/** An address with ids, tokens and names in it, which can hold anything. */
export function path(parts: TemplateStringsArray, ...values: string[]) {
  // A browser takes these as a way up, and the call would reach another address.
  if (values.some((value) => /^\.{0,2}$/.test(value))) throw new ApiError("unknown");
  return String.raw({ raw: parts }, ...values.map(encodeURIComponent));
}

/** Every call to the backend goes through here, and none is sent twice. Fails with an error of confirm.ts. onDate: hears what time it was at the backend, in ms. */
export async function call<T>(method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE", address: string, body?: object, onDate?: (at: number) => void): Promise<T> {
  const ending = new AbortController();
  const timer = setTimeout(() => ending.abort(), LONGEST);
  let status: number;
  let text: string;
  try {
    // Never mode same-origin: Firefox and Safari then send Origin null, and the backend refuses.
    const response = await fetch(address, {
      method,
      headers: { ...(method !== "GET" && { "x-specula": "1" }), ...(body && { "content-type": "application/json" }) },
      body: body && JSON.stringify(body),
      signal: ending.signal,
    });
    status = response.status;
    const at = Date.parse(response.headers.get("date") ?? "");
    setClock(at);
    onDate?.(at);
    text = await response.text();
  } catch {
    throw new ApiError(ending.signal.aborted ? "late" : "unreachable");
  } finally {
    clearTimeout(timer);
  }
  if (status === 204) return undefined as T;
  let answer: unknown;
  try {
    answer = JSON.parse(text);
  } catch {
    throw new ApiError("broken");
  }
  if (status >= 200 && status < 300) return answer as T;
  throw errorOf(answer);
}
