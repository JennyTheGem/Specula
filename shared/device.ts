import type { OpenSession } from "./contract.ts";

// The first hit counts: Edge also says Chrome, Chrome also says Safari, an iPhone also says Mac OS X.
const BROWSERS: [RegExp, string][] = [
  [/\bEdg(e|A|iOS)?\//, "Edge"],
  [/\b(OPR|OPiOS|OPT)\//, "Opera"],
  [/\bSamsungBrowser\//, "Samsung Internet"],
  [/\b(Firefox|FxiOS)\//, "Firefox"],
  [/\b(Chrome|CriOS)\//, "Chrome"],
  [/\bVersion\/.*\bSafari\//, "Safari"],
];
const SYSTEMS: [RegExp, string][] = [
  [/\biPhone\b/, "iPhone"],
  [/\biPad\b/, "iPad"],
  [/\bAndroid\b/, "Android"],
  [/\bWindows\b/, "Windows"],
  [/\bCrOS\b/, "ChromeOS"],
  [/\bMac OS X\b/, "macOS"],
  [/\bLinux\b/, "Linux"],
];
const find = (list: typeof BROWSERS, text: string) => list.find(([sign]) => sign.test(text))?.[1] ?? null;

/** Browser and system from a User-Agent header. It is sent by the other side, so only names from these lists come out. */
export const deviceOf = (userAgent: string): Pick<OpenSession, "browser" | "system"> => {
  const text = userAgent.slice(0, 512);
  return { browser: find(BROWSERS, text), system: find(SYSTEMS, text) };
};
