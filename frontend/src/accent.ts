import { customTheme, type CustomTheme } from "./components/beyond/themes";

/** Specula's own, the one app.css starts with. */
export const GREEN = "#1f9d65";

export const isAccent = (value: unknown): value is string => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);

const themeOf = (accent: string | null): CustomTheme => (accent && accent.toLowerCase() !== GREEN ? customTheme({ accent }) : {});
/** The accent as it is drawn: one that is hard to read is moved until it is not. */
export const solidOf = (accent: string | null) => themeOf(accent)["--color-accent-solid"]?.match(/#\w{6}/g)?.at(-1) ?? GREEN;

/**
 * The tokens of a page: the open server's accent, else the person's own.
 * The chart colours stay with the person's, they paint the tiles of the servers and accounts without a colour.
 */
export function pageTokens(own: string | null, server: string | null): CustomTheme {
  if (!server) return themeOf(own);
  const isChart = ([name]: [string, unknown]) => name.startsWith("--color-chart-");
  return Object.fromEntries([
    ...Object.entries(themeOf(server)).filter((token) => !isChart(token)),
    ...Object.entries(themeOf(own)).filter(isChart),
    ["--color-chart-1", solidOf(own)],
  ]);
}

const GROUND = "#110f13";
/** For the browser's own bar around the page: the ground with a little of the accent. Plain hex, not every browser takes color-mix() there. */
export function barColor(accent: string | null) {
  const solid = solidOf(accent);
  const channel = (hex: string, at: number) => parseInt(hex.slice(at, at + 2), 16);
  return `#${[1, 3, 5].map((at) => Math.round(channel(GROUND, at) * 0.86 + channel(solid, at) * 0.14).toString(16).padStart(2, "0")).join("")}`;
}
