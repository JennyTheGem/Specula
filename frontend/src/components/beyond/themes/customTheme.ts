/** Up to four colours, each #rgb or #rrggbb. One left out keeps the theme's own. */
export type ThemeColors = {
    /** The page. Its hue gives a dark ground in the dark theme and a pale one in the light theme. */
    background?: string;
    /** Text. */
    foreground?: string;
    accent?: string;
    /** The second accent, for gradients and links. Without it, a paler accent. */
    accentSecondary?: string;
};

/** CSS variables for the <html> element, also usable as its `style`. */
export type CustomTheme = Partial<Record<`--${string}`, string>>;

const NAMES = ["--color-background", "--color-ui", "--color-ui-solid", "--color-foreground", "--color-accent", "--color-accent-solid", "--color-accent-secondary", "--color-hold-fill", "--color-island-ink", "--color-chart-2", "--color-chart-3", "--color-chart-4", "--color-chart-5", "--color-chart-6", "--color-success", "--color-danger", "--color-hold-fill-danger", "--code-comment"] as const;
const COLOR = "#[0-9a-f]{6}(?:[0-9a-f]{2})?";
/** Lists on <html> which names a custom theme wrote, so the hook also takes off one the head script applied and the provider keeps its tokens under it. */
export const CUSTOM_THEME_MARK = "data-custom-theme";
const VALUE = `^light-dark\\(${COLOR}, ${COLOR}\\)$`;

type Rgb = [number, number, number];
type Range = [low: number, high: number];
type Scheme = {
    ground: Rgb;
    /** What an ink moves toward to stand out more. */
    ink: number;
    /** How far a ground may leave black or white, as relative luminance. */
    grounded: (luminance: number) => boolean;
    ui: (ground: Rgb) => Rgb;
    uiAlpha: number;
    /** The contrast an accent gets on the ground, lowest and highest. */
    accent: Range;
    text: Range;
    /** How much of the accent a tint and the hold sweep have. */
    tint: number;
    hold: number;
    /** What goes with a ground of any hue: the success and danger inks, how much danger the hold sweep has, and code comments. */
    success: Rgb;
    danger: Rgb;
    sweep: number;
    comment: Rgb;
    /** The theme's chart colours as a ring, its own accent first: each stands apart from the ones beside it. */
    charts: string[];
};

// Tuned so that every colour pair the components draw passes WCAG AA, whatever goes in.
const DARK: Scheme = {
    ground: [8, 8, 8], ink: 255, grounded: (l) => l <= 0.0048, ui: (ground) => mix(ground, 255, 0.035), uiAlpha: 0.8,
    accent: [5.05, 5.3], text: [16.5, 21], tint: 0.3, hold: 0.7, success: [34, 197, 94], danger: [243, 92, 92], sweep: 0.65, comment: [158, 164, 182],
    charts: ["#cc1aec", "#00a888", "#2b7fd6", "#d28e05", "#e24d8b", "#0aac23"],
};
const LIGHT: Scheme = {
    ground: [236, 238, 242], ink: 0, grounded: (l) => l >= 0.87, ui: () => [255, 255, 255], uiAlpha: 0.78,
    accent: [5.5, 5.8], text: [15.5, 17.4], tint: 0.28, hold: 0.35, success: [19, 121, 57], danger: [185, 28, 28], sweep: 0.35, comment: [90, 96, 112],
    charts: ["#a315bd", "#00806a", "#1f66b8", "#946200", "#c2346f", "#0a7d1c"],
};

function parse(hex: unknown): Rgb | undefined {
    const digits = typeof hex === "string" ? /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim())?.[1] : undefined;
    if (!digits) return undefined;
    const full = digits.length === 3 ? digits.replace(/./g, "$&$&") : digits;
    return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as Rgb;
}

const byte = (n: number) => Math.round(n).toString(16).padStart(2, "0");
const toHex = (color: Rgb, alpha = 1) => `#${color.map(byte).join("")}${alpha < 1 ? byte(alpha * 255) : ""}`;
/** Toward black (0) or white (255) by t. */
const mix = (color: Rgb, to: number, t: number) => color.map((c) => c + (to - c) * t) as Rgb;

/** Degrees on the colour wheel, undefined for a grey. */
function hue([r, g, b]: Rgb) {
    const max = Math.max(r, g, b), range = max - Math.min(r, g, b);
    if (range < 24) return undefined;
    return 60 * (max === r ? ((g - b) / range + 6) % 6 : max === g ? (b - r) / range + 2 : (r - g) / range + 4);
}

/** The place in the ring whose hue is closest, which the accent takes over. A grey takes the accent's own. */
function closest(accent: Rgb, ring: string[]) {
    const own = hue(accent);
    if (own === undefined) return 0;
    const away = ring.map((color) => Math.abs(((hue(parse(color)!)! - own + 540) % 360) - 180));
    return away.indexOf(Math.min(...away));
}

const luminance = (color: Rgb) => color
    .map((c) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4))
    .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);

function contrast(a: Rgb, b: Rgb) {
    const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
    return (high + 0.05) / (low + 0.05);
}

/** The first step from the colour toward `to` that holds. */
function move(color: Rgb, to: number, holds: (color: Rgb) => boolean) {
    for (let t = 0; t < 1; t += 0.01) {
        // Rounded, so what is checked is what is written.
        const next = mix(color, to, t).map(Math.round) as Rgb;
        if (holds(next)) return next;
    }
    return mix(color, to, 1);
}

const inkOn = (color: Rgb, ground: Rgb, { ink }: Scheme, [low, high]: Range) =>
    contrast(color, ground) > high ? move(color, 255 - ink, (c) => contrast(c, ground) <= high) : move(color, ink, (c) => contrast(c, ground) >= low);

function solve(colors: ThemeColors, scheme: Scheme) {
    const out: Partial<Record<(typeof NAMES)[number], string>> = {};
    const [background, foreground, own, secondary] = [colors.background, colors.foreground, colors.accent, colors.accentSecondary].map(parse);
    // A new ground or ink needs the theme's own accents solved for it too.
    const usual = (n: number) => (background || foreground ? parse(scheme.charts[n]) : undefined);
    const accent = own ?? usual(0);
    const ground = background ? move(background, 255 - scheme.ink, (c) => scheme.grounded(luminance(c))) : scheme.ground;
    if (background) {
        const ui = scheme.ui(ground);
        out["--color-background"] = toHex(ground);
        out["--color-ui"] = toHex(ui, scheme.uiAlpha);
        out["--color-ui-solid"] = toHex(ui.map((c, i) => c * scheme.uiAlpha + ground[i] * (1 - scheme.uiAlpha)) as Rgb);
        out["--code-comment"] = toHex(scheme.comment);
    }
    if (background || foreground) {
        out["--color-success"] = toHex(scheme.success);
        out["--color-danger"] = toHex(scheme.danger);
        out["--color-hold-fill-danger"] = toHex(scheme.danger, scheme.sweep);
    }
    if (foreground) out["--color-foreground"] = toHex(inkOn(foreground, ground, scheme, scheme.text));
    if (accent) {
        const solid = inkOn(accent, ground, scheme, scheme.accent);
        out["--color-accent"] = toHex(solid, scheme.tint);
        out["--color-accent-solid"] = toHex(solid);
        out["--color-hold-fill"] = toHex(solid, scheme.hold);
        // --color-chart-1 is the accent. The ring goes on from the place it took. DARK's, so both themes agree.
        const at = closest(accent, DARK.charts);
        for (const n of [2, 3, 4, 5, 6] as const) out[`--color-chart-${n}`] = scheme.charts[(at + n - 1) % 6];
    }
    const second = secondary ?? (own ? mix(own, 255, 0.45) : usual(2));
    if (second) {
        out["--color-accent-secondary"] = toHex(inkOn(second, ground, scheme, scheme.accent));
        // The island is dark in every theme.
        out["--color-island-ink"] = toHex(mix(inkOn(second, DARK.ground, DARK, DARK.accent), 255, 0.22));
    }
    return out;
}

/**
 * Turns a few colours into a theme for the whole page: variables for <html>, each with a value for the light and one for
 * the dark theme, so a theme switch keeps working. Colours that would be hard to read move until they are not.
 * One that is no hex colour is left out. Runs on the server too.
 */
export function customTheme(colors: ThemeColors): CustomTheme {
    const light = solve(colors, LIGHT), dark = solve(colors, DARK);
    return Object.fromEntries(NAMES.filter((name) => dark[name]).map((name) => [name, `light-dark(${light[name]}, ${dark[name]})`]));
}

const isEntry = (name: string, color: unknown) => (NAMES as readonly string[]).includes(name) && typeof color === "string" && new RegExp(VALUE).test(color);

/** Whether a stored or imported value is a theme customTheme() made. */
export function isCustomTheme(value: unknown): value is CustomTheme {
    if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
    return Object.entries(value).every(([name, color]) => isEntry(name, color));
}

/** Notes the theme colours on `root`, the user's and the app's alike. Returns what puts them back as they are now. */
export function keepColors(root: HTMLElement) {
    const had = NAMES.map((name) => [name, root.style.getPropertyValue(name)]), mark = root.getAttribute(CUSTOM_THEME_MARK);
    return () => {
        for (const [name, value] of had) root.style.setProperty(name, value);
        if (mark === null) root.removeAttribute(CUSTOM_THEME_MARK);
        else root.setAttribute(CUSTOM_THEME_MARK, mark);
    };
}

/** Writes a theme onto `root`, the <html> element of the page to theme. null takes it off again. */
export function applyCustomTheme(theme: CustomTheme | null, root: HTMLElement) {
    const own = NAMES.filter((name) => theme && Object.hasOwn(theme, name) && isEntry(name, theme[name]));
    for (const name of NAMES) root.style.setProperty(name, own.includes(name) ? theme![name]! : "");
    if (theme) root.setAttribute(CUSTOM_THEME_MARK, own.join(" "));
    else root.removeAttribute(CUSTOM_THEME_MARK);
}

const json = (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c");

/** The localStorage key useCustomTheme and customThemeScript share. */
export const CUSTOM_THEME_KEY = "beyond-custom-theme";

/**
 * An inline script for the <head> that applies the saved custom theme before the page paints.
 * Pass the storageKey useCustomTheme has.
 */
export function customThemeScript(storageKey = CUSTOM_THEME_KEY) {
    return `(function(){try{var t=JSON.parse(localStorage.getItem(${json(storageKey)}))||{},r=new RegExp(${json(VALUE)}),a=${json(NAMES)},k=Object.keys(t),h=document.documentElement;if(k.length&&k.every(function(n){return a.indexOf(n)>-1&&typeof t[n]=="string"&&r.test(t[n])})){k.forEach(function(n){h.style.setProperty(n,t[n])});h.setAttribute(${json(CUSTOM_THEME_MARK)},k.join(" "))}}catch(e){}})()`;
}
