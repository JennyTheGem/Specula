import { MAX_MOD, MAX_MOD_NAME, modProblem, sameFile } from "../../shared/mods.ts";
import { attempt } from "./actions";
import { api, type Server } from "./api";
import { toast } from "./components/beyond/primitives/toast";
import { getToasts } from "./components/beyond/primitives/toast/toastQueue";
import { createUploadQueue, isActive, type UploadQueue } from "./components/beyond/primitives/uploadList/uploads";
import i18n from "./i18n";
import { lockNow } from "./mods";
import { accountId, useStore } from "./store";
import { askSure } from "./sure";

// Uploads belong to the app and not to the page: they go on when someone leaves it, and a message tells the end.
const queues = new Map<string, UploadQueue>();
/** The file someone said yes to replacing. Another one with that name asks again. */
const mayReplace = new WeakMap<File, string>();
const oldOne = (server: Server | undefined, name: string) => {
  const old = server?.mods?.find((one) => sameFile(one.name, name));
  return old && { ...old, mark: `${server!.type}/${old.size}/${old.name}` };
};

const { t } = i18n;
const serverOf = (id: string) => useStore.getState().servers.find((one) => one.id === id);
const without = (error: unknown, signal: AbortSignal) => {
  if (!signal.aborted) throw error;
};

const stay = (event: BeforeUnloadEvent) => event.preventDefault();
const watchLeaving = () => window[[...queues.values()].some((queue) => queue.getItems().some(isActive)) ? "addEventListener" : "removeEventListener"]("beforeunload", stay);

let whose: ReturnType<typeof accountId>;
useStore.subscribe(() => {
  if (queues.size === 0 || accountId() === whose) return;
  // Signed out, or someone else now: nothing of it goes on. The last one first, or the next one starts.
  for (const queue of queues.values()) for (const { id } of queue.getItems().toReversed()) queue.remove(id);
  queues.clear();
});

/** The uploads of one server, one after the other. */
export function uploadsOf(serverId: string): UploadQueue {
  const known = queues.get(serverId);
  if (known) return known;
  // Since it last had nothing to do. The rows cannot tell, they leave with the page.
  let done: string[] = [];
  let broke: string[] = [];
  const brokeKey = `${serverId}/uploadsFailed`;
  const doneText = () => (done.length === 1 ? t("mods.uploaded", { name: done[0] }) : t("mods.uploadedMany", { count: done.length }));
  /** One message for all of them: what stops one often stops the rest. */
  const sayBroke = (first?: string) => {
    const what = broke.length === 1 ? t("mods.uploadFailed", { name: broke[0] }) : t("mods.uploadFailedMany", { count: broke.length });
    toast.error([first, what, lockNow(serverId)].filter(Boolean).join(". "), { key: brokeKey });
  };
  const queue: UploadQueue = createUploadQueue(
    async (file, { signal, onProgress }) => {
      let failed = "";
      const worked = await attempt(() => api.uploadMod(serverId, file, { replace: mayReplace.has(file), signal, onProgress }).catch((error: unknown) => without(error, signal)), {
        failed: () => {
          failed = t("mods.broke");
          broke.push(file.name);
          sayBroke();
          return undefined;
        },
        question: { title: t("mods.uploadTitle", { name: file.name }), description: t("mods.trust"), confirmLabel: t("mods.upload") },
      });
      if (worked) return void (signal.aborted || done.push(file.name));
      // The password was not typed: the next file would only ask again.
      if (!failed) for (const { id } of queue.getItems().toReversed()) queue.cancel(id);
      throw new Error(failed);
    },
    { concurrency: 1 },
  );
  let busy = false;
  queue.subscribe(() => {
    watchLeaving();
    const was = busy;
    busy = queue.getItems().some(isActive);
    if (busy === was || accountId() !== whose) return;
    if (busy) {
      const old = getToasts().find(({ key }) => key === brokeKey);
      if (old) toast.dismiss(old.id);
      return;
    }
    // In one message, or the good news would lie on top of the bad.
    if (done.length > 0 && broke.length > 0) sayBroke(doneText());
    else if (done.length > 0) toast.success(doneText(), { key: `${serverId}/uploads` });
    done = [];
    broke = [];
  });
  whose = accountId();
  queues.set(serverId, queue);
  return queue;
}

/** Why this file cannot go to the server, or null. */
function refusal(serverId: string, file: File, taken: File[]): string | null {
  const why = modProblem(file);
  if (why) return t(`mods.refused.${why}`, { size: MAX_MOD / 1_000_000, count: MAX_MOD_NAME });
  if (serverOf(serverId)?.mods?.some(({ name, ours }) => ours && sameFile(name, file.name))) return t("mods.refused.ours");
  const waiting = uploadsOf(serverId).getItems().some((item) => isActive(item) && sameFile(item.name, file.name));
  return waiting || taken.some(({ name }) => sameFile(name, file.name)) ? t("mods.refused.twice") : null;
}

/** Asks once for all that would replace a file. The ones that may go: a no leaves out only those. */
async function agree(serverId: string, files: File[]): Promise<File[]> {
  const server = serverOf(serverId);
  const olds = files.flatMap((file) => {
    const old = oldOne(server, file.name);
    return old && mayReplace.get(file) !== old.mark ? [old] : [];
  });
  if (!server || olds.length === 0) return files;
  const [first] = olds;
  const shown = olds.slice(0, 5).map(({ name }) => name).join(", ");
  const yes = await askSure({
    title: olds.length === 1 ? t("mods.replaceTitle", { name: first.name }) : t("mods.replaceMany", { count: olds.length }),
    description: [
      olds.length === 1 ? t("mods.replaceHint", { server: server.name }) : t("mods.replaceNames", { names: olds.length > 5 ? t("mods.andMore", { names: shown, count: olds.length - 5 }) : shown }),
      olds.some(({ on }) => !on) && t(olds.length === 1 ? "mods.staysOff" : "mods.stayOff"),
    ].filter(Boolean).join(" "),
    confirmLabel: t("mods.replace"),
    destructive: true,
  });
  return files.filter((file) => {
    const old = olds.find(({ name }) => sameFile(name, file.name));
    if (old && yes) mayReplace.set(file, old.mark);
    return !old || yes;
  });
}

export type Refused = { name: string; why: string };

/** Puts files on the server, in the background. What was left out comes back at once, with the reason. */
export function uploadMods(serverId: string, files: File[]): Refused[] {
  const good: File[] = [];
  const refused: Refused[] = [];
  for (const file of files) {
    const why = refusal(serverId, file, good);
    if (why) refused.push({ name: file.name, why });
    else good.push(file);
  }
  const from = accountId();
  void agree(serverId, good).then((agreed) => {
    if (agreed.length === 0 || accountId() !== from) return;
    // It can have started while the question was open.
    const lock = lockNow(serverId);
    if (lock) return void toast.error(lock, { key: `${serverId}/uploads` });
    const queue = uploadsOf(serverId);
    queue.clear();
    // Picked again instead of tried again: the old try is over.
    for (const { id, name, status } of queue.getItems()) if (status === "failed" && agreed.some((file) => sameFile(file.name, name))) queue.remove(id);
    queue.add(agreed);
  });
  return refused;
}

export async function retryMod(serverId: string, itemId: string) {
  const queue = uploadsOf(serverId);
  const file = queue.getItems().find(({ id }) => id === itemId)?.file;
  if (!file || (await agree(serverId, [file])).length === 0) return;
  queue.clear();
  queue.retry(itemId);
}
