import { ComponentType, MessageFlags, time, TimestampStyles, type Interaction } from "discord.js";
import { BOT_LIMITS } from "../../shared/bot.ts";
import { isPlayerName } from "../../shared/playerName.ts";
import { plain } from "../../shared/text.ts";
import type { Backend } from "./backend.ts";
import { COMMAND } from "./command.ts";
import { writeError } from "./log.ts";
import { asTyped, languageOf, textOf } from "./texts.ts";

/** As many as Discord takes in one choice. */
const CHOICES = 25;
type Server = { id: string; name: string };
/** The log says it once, until an answer goes through again: strangers could fill it. */
let failing = false;

/** The id of a choice, with the name that was typed before it: 26 letters at most, Discord takes 100. */
const choiceId = (player?: string) => (player ? `${COMMAND.name}:${player}` : COMMAND.name);

/** Answers someone who typed /whitelist or picked a server after it, and nobody else sees it. serversOf says which Minecraft servers take requests in a Discord server right now. */
export async function answer(asked: Interaction, serversOf: (guild: string) => Server[], link: Backend["link"]) {
  const isTyped = asked.isChatInputCommand() && asked.commandName === COMMAND.name;
  const isPicked = asked.isStringSelectMenu() && (asked.customId === choiceId() || asked.customId.startsWith(`${COMMAND.name}:`));
  const { guildId: guild, user, locale } = asked;
  if (!(isTyped || isPicked) || guild === null) return;
  const flags = MessageFlags.Ephemeral;
  const servers = serversOf(guild);
  let fails = false;

  try {
    const given = asked.isChatInputCommand() ? asked.options.getString(COMMAND.options[0].name)?.trim() : asked.customId.slice(COMMAND.name.length + 1);
    // Nothing is said about one that does not fit: the field of the form stays empty.
    const player = isPlayerName(given) ? given : undefined;
    if (isTyped && servers.length === 0) return void (await asked.reply({ content: textOf("whitelistOff", locale), flags }));
    if (isTyped && servers.length > 1) {
      const options = [...servers].sort((a, b) => a.name.localeCompare(b.name)).slice(0, CHOICES).map(({ id, name }) => ({ value: id, label: plain(name, BOT_LIMITS.name) }));
      const choice = { type: ComponentType.StringSelect, customId: choiceId(player), placeholder: textOf("pick", locale), options } as const;
      return void (await asked.reply({ content: textOf("choose", locale), components: [{ type: ComponentType.ActionRow, components: [choice] }], flags }));
    }
    const server = isPicked ? servers.find(({ id }) => id === asked.values[0]) : servers[0];
    if (!server) return void (await asked.reply({ content: textOf("notTied", locale), flags }));

    // Discord waits 3 seconds, the backend can need longer. A picked one gets a message of its own: the choice stays, and two picks at once cannot put the link that is over above the one that works.
    await asked.deferReply({ flags });
    const made = await link({ guild, server: server.id, discordId: user.id, discordName: user.username, language: languageOf(locale), ...(player && { player }) });
    const seconds = made && "until" in made ? Math.floor(made.until / 1000) : Math.ceil((Date.now() + (made?.waitFor ?? 0)) / 1000);
    const values = {
      server: asTyped(made && "server" in made ? made.server : server.name),
      // No button: Discord does not say whether one may lead to http://localhost. In these brackets it shows no preview.
      address: made && "address" in made ? `<${made.address}>` : "",
      clock: time(seconds, TimestampStyles.ShortTime),
      when: time(seconds, TimestampStyles.RelativeTime),
    };
    await asked.editReply(textOf(!made ? "failed" : "error" in made ? made.error : "link", locale, values));
  } catch (error) {
    fails = true;
    if (!failing) writeError("The bot could not answer /whitelist", error);
  } finally {
    failing = fails;
  }
}
