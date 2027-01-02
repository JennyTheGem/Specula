import { Locale } from "discord.js";
import type { Language } from "../../shared/pageTexts.ts";

/** Everything the bot says to a person in Discord. {clock} and {when} are times that Discord writes itself, in the language of whoever reads them. */
export const TEXTS = {
  command: {
    en: "Ask to join the Minecraft server",
    de: "Frag an, ob du auf dem Minecraft-Server mitspielen darfst",
  },
  // What can be typed after it is called "name" in both languages.
  commandName: {
    en: "Your Minecraft name, so the page already has it filled in",
    de: "Dein Minecraft-Name, dann steht er auf der Seite schon drin",
  },
  choose: {
    en: "Which Minecraft server do you want to join?",
    de: "Auf welchem Minecraft-Server willst du mitspielen?",
  },
  pick: {
    en: "Pick a server",
    de: "Server auswählen",
  },
  link: {
    en: "Here you can ask to join **{server}**:\n{address}\n\nThe link works once, until {clock} ({when}). It is only for you, so do not pass it on.",
    de: "Hier kannst du bei **{server}** anfragen:\n{address}\n\nDer Link geht einmal, bis {clock} ({when}). Er ist nur für dich, gib ihn nicht weiter.",
  },
  notTied: {
    en: "You cannot ask to join this Minecraft server from here any more. Type /whitelist again.",
    de: "Bei diesem Minecraft-Server kannst du von hier aus nicht mehr anfragen. Schreib noch einmal /whitelist.",
  },
  whitelistOff: {
    en: "/whitelist is switched off right now. Ask the team if you want to join.",
    de: "/whitelist ist gerade ausgeschaltet. Frag das Team, wenn du mitspielen willst.",
  },
  noPublicUrl: {
    en: "There is no page yet where you could ask to join. Ask the team instead.",
    de: "Es gibt noch keine Seite, auf der du anfragen kannst. Frag stattdessen das Team.",
  },
  shutOut: {
    en: "You are banned from **{server}**, so you cannot ask to join it.",
    de: "Du bist auf **{server}** gebannt und kannst dort nicht anfragen.",
  },
  requestsFull: {
    en: "**{server}** has too many open requests right now. Try again later.",
    de: "Bei **{server}** sind gerade zu viele Anfragen offen. Versuch es später noch einmal.",
  },
  declined: {
    en: "Your last request for **{server}** was declined. You can ask again {when}.",
    de: "Deine letzte Anfrage bei **{server}** wurde abgelehnt. Du kannst {when} wieder anfragen.",
  },
  noNamesLeft: {
    en: "You tried too many names for **{server}**. You can ask again {when}.",
    de: "Du hast für **{server}** zu viele Namen ausprobiert. Anfragen kannst du wieder {when}.",
  },
  isIn: {
    en: "**{player}** is on the whitelist of **{server}** now. You can join.",
    de: "**{player}** steht jetzt auf der Whitelist von **{server}**. Du kannst mitspielen.",
  },
  isInLater: {
    en: "**{player}** is on the whitelist of **{server}** now. The server is under maintenance, so you can join once that is over.",
    de: "**{player}** steht jetzt auf der Whitelist von **{server}**. Der Server wird gerade noch gewartet, danach kannst du mitspielen.",
  },
  isDeclined: {
    en: "Your request for **{server}** was declined. You can ask again after {when}.",
    de: "Deine Anfrage bei **{server}** wurde abgelehnt. Du kannst ab {when} wieder anfragen.",
  },
  isDeclinedForNow: {
    en: "Your request for **{server}** was declined. You can ask again with /whitelist.",
    de: "Deine Anfrage bei **{server}** wurde abgelehnt. Du kannst mit /whitelist wieder anfragen.",
  },
  failed: {
    en: "That did not work. Try again in a few minutes.",
    de: "Das hat nicht geklappt. Versuch es in ein paar Minuten noch einmal.",
  },
};

/** German, or else English. */
export const languageOf = (locale: string): Language => (locale === Locale.German ? "de" : "en");

/** A text in the language of someone's Discord. */
export const textOf = (name: keyof typeof TEXTS, locale: string, values: Record<string, string> = {}) =>
  TEXTS[name][languageOf(locale)].replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? "");

/** A name somebody else typed, so that Discord formats nothing in it: after a backslash it takes each of these as it is. */
export const asTyped = (name: string) => name.replace(/[!-/:-@[-`{-~]/g, "\\$&");
