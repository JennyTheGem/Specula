import { customTheme, type CustomTheme } from "./components/beyond/themes";

export type Theme = "dark" | "light";

/** Specula's own, and what someone sees who picks it. */
export const GREEN = "#1f9d65";
// app.css starts with these.
const GREENS = { dark: GREEN, light: "#046c46" };
const GROUNDS = { dark: "#110f13", light: "#e5f0eb" };

export const isAccent = (value: unknown): value is string => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value);

const channels = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16));
const toHex = (color: number[]) => `#${color.map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`;
const mix = (hex: string, other: string, share: number) => {
  const to = channels(other);
  return toHex(channels(hex).map((c, i) => c * (1 - share) + to[i] * share));
};
const luminance = (hex: string) =>
  channels(hex)
    .map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4))
    .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);

// BeyondUI solves an accent for its own light ground, this one is for Specula's.
const LIGHT_GROUND = luminance(GROUNDS.light) + 0.05;
const onLight = (hex: string) => LIGHT_GROUND / (luminance(hex) + 0.05);
/** The accent on the light ground: dark enough for text, and never so black that a pressed button could not get darker. */
function lightSolid(accent: string) {
  let solid = accent.toLowerCase();
  for (let share = 0.01; onLight(solid) < 5.5 && share < 1; share += 0.01) solid = mix(accent, "#000000", share);
  for (let share = 0.01; onLight(solid) > 11 && share < 1; share += 0.01) solid = mix(accent, "#ffffff", share);
  return solid;
}

/** BeyondUI's chart colours for the dark, and Specula's for the light. */
export const CHARTS = new Map([
  ["#cc1aec", "#814085"],
  ["#00a888", "#006f6f"],
  ["#2b7fd6", "#2b6496"],
  ["#d28e05", "#865812"],
  ["#e24d8b", "#9e3d55"],
  ["#0aac23", "#516f21"],
]);

const darkOf = (value: string | undefined) => value?.match(/#\w+/g)?.at(-1);

/** The tokens of an accent, each with a value for the light and one for the dark mode. */
function themeOf(accent: string | null): CustomTheme {
  if (!isAccent(accent) || accent.toLowerCase() === GREEN) return {};
  const theme = customTheme({ accent });
  const solid = lightSolid(accent);
  const light: Record<string, string | undefined> = {
    "--color-accent-solid": solid,
    "--color-accent-secondary": lightSolid(mix(accent, "#ffffff", 0.45)),
    "--color-accent": `${solid}33`,
    "--color-hold-fill": `${solid}57`,
  };
  return Object.fromEntries(
    Object.entries(theme).map(([name, value]) => {
      const dark = darkOf(value)!;
      return [name, `light-dark(${light[name] ?? CHARTS.get(dark) ?? dark}, ${dark})`];
    }),
  );
}

/** The accent as it is drawn: one that is hard to read is moved until it is not. */
export const solidOf = (accent: string | null, theme: Theme) =>
  !isAccent(accent) || accent.toLowerCase() === GREEN ? GREENS[theme] : theme === "light" ? lightSolid(accent) : darkOf(themeOf(accent)["--color-accent-solid"])!;
/** The same for CSS, which picks the one of the mode. */
export const drawnAccent = (accent: string | null) => `light-dark(${solidOf(accent, "light")}, ${solidOf(accent, "dark")})`;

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
    ["--color-chart-1", drawnAccent(own)],
  ]);
}

/** Whether it reads as red, which then cannot stand next to a red with a meaning. */
export function isRed(accent: string | null) {
  if (!isAccent(accent)) return false;
  const [r, g, b] = channels(accent);
  const [high, low] = [Math.max(r, g, b), Math.min(r, g, b)];
  return high === r && high - low > 0.35 * high && Math.abs(g - b) < 0.5 * (high - low);
}

/** For the browser's own bar around the page: the ground with a little of the accent. Plain hex, not every browser takes color-mix() there. */
export const barColor = (accent: string | null, theme: Theme) => mix(GROUNDS[theme], solidOf(accent, theme), theme === "light" ? 0.05 : 0.14);
