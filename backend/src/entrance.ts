// The way from this computer to the backend, a process of its own that only passes bytes on.
// Docker Desktop sends a published port into any of a container's networks, and the backend is in one with every Minecraft server. This one is in the front network only.
import { connect, createServer, isIP } from "node:net";
import { pipeline } from "node:stream";
import { addressForm } from "./auth/limits.ts";

type Way = { /** The only address it takes calls from. */ from: string; to: { host: string; port: number } };

/** In ms, to reach the backend. One that is gone from the network answers nothing at all. */
const LONGEST = 5000;

export function createEntrance({ from, to }: Way, longest = LONGEST) {
  const allowed = addressForm(from);
  return createServer({ noDelay: true }, (caller) => {
    caller.on("error", () => {});
    if (addressForm(caller.remoteAddress ?? "") !== allowed) return void caller.destroy();
    const backend = connect({ ...to, noDelay: true });
    const timer = setTimeout(() => backend.destroy(new Error("too long")), longest);
    for (const event of ["connect", "close"]) backend.once(event, () => clearTimeout(timer));
    const end = (error?: Error | null) => {
      if (!error) return;
      caller.destroy();
      backend.destroy();
    };
    pipeline(caller, backend, end);
    pipeline(backend, caller, end);
  });
}

if (import.meta.main) {
  const { HOST = "", FROM = "", BACKEND = "" } = process.env;
  if (![HOST, FROM, BACKEND].every((address) => isIP(address))) {
    console.error("HOST, FROM and BACKEND have to be IP addresses, compose.yaml sets them.");
    process.exit(1);
  }
  for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => process.exit(0));
  createEntrance({ from: FROM, to: { host: BACKEND, port: 8080 } }).listen(8080, HOST, () => console.log("entrance: open"));
}
