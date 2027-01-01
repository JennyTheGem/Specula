import { useCallback, useState } from "react";

import { run } from "./actions";
import { api, type ServerSettings, type SettingsChanges } from "./api";
import { keptIn } from "./api/discord";
import i18n from "./i18n";
import { differing } from "./serverRules";
import { useRunning, useStore } from "./store";
import type { Question } from "./sure";
import { useLive } from "./useLive";

/** What is saved for a server, kept current. Null until it is there. */
export function useSavedSettings(id: string) {
  const settingsChanged = useStore((s) => s.settingsChanged);
  const ask = useCallback(() => Promise.all([api.setupInfo(), api.settings(id)]), [id]);
  const { data, failed, again, trying, put } = useLive(ask, String(settingsChanged), null);
  const [host, saved] = data ?? [null, null];
  return { host, saved, setSaved: (settings: ServerSettings) => host && put([host, settings]), failed, again, trying };
}

// Spaces in front of a message centre it in Minecraft's list.
const tidied = (key: string, value: unknown) => (typeof value !== "string" ? value : key.startsWith("message") ? value.trimEnd() : value.trim());

/** What the changes of a section stand on. In another Discord server not all of what is saved counts. */
function baseOf<Section extends keyof ServerSettings>(section: Section, fields: Partial<ServerSettings[Section]>, saved: ServerSettings): ServerSettings[Section] {
  if (section !== "discord") return saved[section];
  const { guild = saved.discord.guild } = fields as Partial<ServerSettings["discord"]>;
  return keptIn(guild, saved.discord) as ServerSettings[Section];
}

/** What gets sent: only the sections and fields that someone changed. Bans switched on name the Discord server that was shown, or someone who moves the server a moment before would have them in another one. */
function changesOf(draft: SettingsChanges, saved: ServerSettings): SettingsChanges {
  const sections = (Object.keys(draft) as (keyof ServerSettings)[]).map((section) => {
    const tidy = Object.entries(draft[section] ?? {}).map(([key, value]) => [key, tidied(key, value)]);
    const fields = differing<object>(Object.fromEntries(tidy), baseOf(section, draft[section] ?? {}, saved));
    return [section, section === "discord" && "ban" in fields && fields.ban ? { guild: saved.discord.guild, ...fields } : fields] as const;
  });
  return Object.fromEntries(sections.filter(([, fields]) => Object.keys(fields).length > 0));
}

/** What someone changed on a page with a Save bar and did not save yet. Everything else follows the saved values. */
export function useSettingsDraft(id: string, saved: ServerSettings, onSaved: (settings: ServerSettings) => void) {
  const [draft, setDraft] = useState<SettingsChanges>({});
  const key = `${id}/settings`;
  const busy = useRunning()(key) !== undefined;
  const changes = changesOf(draft, saved);

  const edit = <Section extends keyof ServerSettings>(section: Section, patch: Partial<ServerSettings[Section]>) =>
    setDraft((now) => {
      const fields = { ...now[section], ...patch };
      // Back at the saved value is not a change. During a save that value is about to be another one.
      return { ...now, [section]: busy ? fields : differing<ServerSettings[Section]>(fields, baseOf<Section>(section, fields, saved)) };
    });

  /** failed can say what went wrong, or show it itself with undefined. */
  const send = async (question?: Question, failed?: (error: unknown) => string | undefined) => {
    const sent = draft;
    const waits = () => useStore.getState().servers.some((s) => s.id === id && s.restartNeeded);
    const worked = await run(key, "save", async () => onSaved(await api.saveSettings(id, changes)), {
      done: () => i18n.t(waits() ? "settings.server.savedWaits" : "settings.server.saved"),
      failed: failed ?? i18n.t("accounts.changeFailed"),
      question,
    });
    if (!worked) return false;
    // What was typed meanwhile stays.
    setDraft((now) => Object.fromEntries((Object.keys(now) as (keyof ServerSettings)[]).map((section) => [section, differing<object>(now[section]!, sent[section] ?? {})])));
    return true;
  };

  return {
    changes,
    changed: Object.keys(changes).length > 0,
    busy,
    edit,
    send,
    discard: () => setDraft({}),
    valuesOf: <Section extends keyof ServerSettings>(section: Section): ServerSettings[Section] => ({ ...baseOf<Section>(section, draft[section] ?? {}, saved), ...draft[section] }),
    /** A server that is gone lets everyone leave. */
    holds: () => useStore.getState().servers.some((s) => s.id === id),
  };
}
