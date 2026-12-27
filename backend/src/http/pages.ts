import { readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import fastifyStatic from "@fastify/static";
import type { FastifyInstance } from "fastify";
import type { Parts } from "../parts.ts";
import { Refusal } from "./errors.ts";
import { FRAMED_CSP } from "./shield.ts";

export const BUILT = fileURLToPath(new URL("../../../frontend/dist/", import.meta.url));
const INDEX = "index.html";

/** The built frontend. Every address outside /api that is no file of it opens the app, which has its own pages. Without a build there is nothing to open. */
export function pages(app: FastifyInstance, _parts: Parts, folder = BUILT) {
  // Only what is there at the start is ever sent, so no address reaches a file outside.
  const files = filesOf(folder);
  // Its own route would have no access.
  if (files.has(INDEX)) void app.register(fastifyStatic, { root: folder, serve: false, cacheControl: false, acceptRanges: false });

  app.get<{ Params: { "*": string } }>("/*", { config: { access: "public" } }, (request, reply) => {
    const asked = request.params["*"];
    const file = files.has(asked) ? asked : INDEX;
    if (!files.has(file)) throw new Refusal("unknown");
    // The page itself is never kept: its address can hold the token of a link.
    if (file.startsWith("assets/")) reply.header("cache-control", "public, max-age=31536000, immutable");
    else if (file !== INDEX) reply.header("cache-control", "no-cache");
    if (file === "sample-map.html") reply.header("content-security-policy", FRAMED_CSP);
    // One that does not fit would be an error of ours.
    for (const name of ["if-match", "if-unmodified-since"]) delete request.headers[name];
    return reply.sendFile(file);
  });

  for (const url of ["/api", "/api/*"]) {
    app.get(url, { config: { access: "public" } }, () => {
      throw new Refusal("unknown");
    });
  }
}

function filesOf(folder: string): Set<string> {
  try {
    const found = readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
    return new Set(found.map((entry) => relative(folder, join(entry.parentPath, entry.name)).split(sep).join("/")));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return new Set();
  }
}

/** The answer to an address nothing else took. */
export function notFound(app: FastifyInstance) {
  app.setNotFoundHandler(async () => {
    throw new Refusal("unknown");
  });
}
