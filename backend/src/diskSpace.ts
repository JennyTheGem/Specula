import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import type { DiskSpace, ServerEvent } from "../../shared/server.ts";
import type { Config } from "./config.ts";
import type { Db } from "./db.ts";
import type { Disk } from "./disk.ts";
import type { Parts } from "./parts.ts";
import { folderSize } from "./serverFiles.ts";

const HOUR = 3_600_000;

export type Space = {
  /** What admins see, null while the free space is not known. */
  now(): DiskSpace | null;
  /** Counts the sizes of all servers, one folder after the other. Asked meanwhile, it is the same count. */
  count(): Promise<void>;
  begin(): void;
  close(): void;
};

/** Tells the admins how full the disk is and what takes the room. */
export function createSpace({ db, config, disk, send }: { db: Db; config: Config; disk: Disk; send: (event: ServerEvent) => void }, { every = HOUR, size = folderSize } = {}): Space {
  const servers = db.prepare<[], string>("SELECT id FROM servers WHERE removedAt IS NULL ORDER BY createdAt, rowid").pluck();
  const sizes = new Map<string, { world: number; backups: number }>();
  const end = new AbortController();
  let counting: Promise<void> | undefined;
  let timer: NodeJS.Timeout | undefined;

  const tell = () => {
    const now = space.now();
    if (now) send({ type: "disk", disk: now });
  };
  disk.onChange(({ level, before }) => {
    if (level !== "fine" || before !== "fine") tell();
  });

  async function countAll() {
    const { signal } = end;
    try {
      for (const id of servers.all()) {
        const of = (folder: string) => size(join(config.dataDir, folder, id), signal);
        sizes.set(id, { world: await of("servers"), backups: await of("backups") });
        signal.throwIfAborted();
      }
      tell();
    } catch (error) {
      if (!signal.aborted) process.emitWarning(error instanceof Error ? error : String(error));
    }
  }

  const space: Space = {
    now() {
      const free = disk.free();
      if (free === null) return null;
      return { level: disk.level(), free, servers: servers.all().flatMap((id) => (sizes.has(id) ? [{ id, ...sizes.get(id)! }] : [])) };
    },
    count: () => (counting ??= countAll().finally(() => (counting = undefined))),
    begin() {
      timer = setInterval(space.count, every).unref();
      void space.count();
    },
    close() {
      clearInterval(timer);
      end.abort();
    },
  };
  return space;
}

/** The sizes come with the live data once they are counted. */
export function diskSpace(app: FastifyInstance, { space }: Parts) {
  app.post("/api/disk/count", { config: { access: "admin" } }, async (_request, reply) => {
    void space.count();
    return reply.code(204).send();
  });
  app.addHook("preClose", async () => space.close());
}
