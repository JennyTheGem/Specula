import { MOTION_PROFILES } from "../animate/profiles";
import { ownerWindow } from "../dom";
import type { BeyondSettings } from "../settings/defaults";

export type Changes = Partial<BeyondSettings>;
/** CSS variables by name, such as { "--radius-md": "6px" }. What customTheme() returns fits too. */
export type Tokens = Readonly<Record<string, string | undefined>>;

/** The localStorage key for `persist`. */
export const storageKeyOf = (persist: boolean | string | undefined) => (typeof persist === "string" && persist ? persist : "beyond-settings");

// The provider and the inline script both read these tables, so the first paint and the app agree.
type Size = [setting: keyof BeyondSettings, variable: string, unit: string, zero: boolean];
type Flag = [setting: keyof BeyondSettings, attribute: string];
const SIZES: Size[] = [
    ["density", "--ui-density", "", false],
    ["blur", "--surface-blur", "px", true],
    ["animationSpeed", "--animation-speed", "", false],
    ["textSize", "--text-scale", "", false],
];
const FLAGS: Flag[] = [
    ["highContrast", "data-high-contrast"],
    ["reduceTransparency", "data-reduce-transparency"],
    ["focusIndicators", "data-focus-indicators"],
    ["textSpacing", "data-text-spacing"],
    // Read from the context, nothing on <html>.
    ["keyShortcuts", ""],
];
const REDUCE = { system: "", on: "data-reduce-motion", off: "data-full-motion" };
// The CSS half of `motion`: the pace the duration tokens multiply by, in step with the springs.
const PACE = "--motion-pace";
const PACES = Object.fromEntries(Object.entries(MOTION_PROFILES).map(([name, { pace }]) => [name, pace]));

/** Only the known settings with a usable value: stored data is untrusted. */
export function cleanSettings(raw: unknown): Changes {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
    const from = raw as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const [key, , , zero] of SIZES) {
        const v = from[key];
        if (typeof v === "number" && Number.isFinite(v) && (v > 0 || (zero && v === 0))) out[key] = v;
    }
    for (const [key] of FLAGS) if (typeof from[key] === "boolean") out[key] = from[key];
    const { reduceMotion, motion } = from;
    if (typeof reduceMotion === "string" && Object.hasOwn(REDUCE, reduceMotion)) out.reduceMotion = reduceMotion;
    if (typeof motion === "string" && Object.hasOwn(MOTION_PROFILES, motion)) out.motion = motion;
    return out as Changes;
}

/** What settings put on <html>: CSS variables and attributes. */
export function htmlOf(settings: Changes): { vars: [name: string, value: string][]; attrs: string[] } {
    return {
        vars: [
            ...SIZES.flatMap(([key, name, unit]) => (settings[key] === undefined ? [] : [[name, `${settings[key]}${unit}`] as [string, string]])),
            ...(settings.motion === undefined ? [] : [[PACE, String(PACES[settings.motion])] as [string, string]]),
        ],
        attrs: [REDUCE[settings.reduceMotion ?? "system"], ...FLAGS.map(([key, name]) => (settings[key] ? name : ""))].filter(Boolean),
    };
}

const TOKEN = /^--[\w-]+$/;
// What could end the declaration or the script it is written in. A value in quotes is held to it too.
const BREAKS = /[;{}<!]|\/\*/;

/** Only the CSS variables with a value that stays inside its declaration. */
export function cleanTokens(raw: unknown): Record<string, string> {
    // A list or a text has no name that passes.
    return Object.fromEntries(Object.entries(raw ?? {}).flatMap(([name, value]) => (TOKEN.test(name) && typeof value === "string" && value.trim() && !BREAKS.test(value) ? [[name, value.trim()]] : [])));
}

// Lists the colours of the user's own theme (useCustomTheme), which win over the app's tokens.
const USERS = "data-custom-theme";
const isUsers = (html: HTMLElement, name: string) => !!html.getAttribute(USERS)?.split(" ").includes(name);

/** Puts the app's tokens on <html>, under the user's own theme: what that one takes off comes back. Returns what removes them. */
export function writeTokens(html: HTMLElement, tokens: [name: string, value: string][]) {
    if (!tokens.length) return () => {};
    for (const [name, value] of tokens) if (!isUsers(html, name)) html.style.setProperty(name, value);
    const watch = new (ownerWindow(html).MutationObserver)(() => {
        for (const [name, value] of tokens) if (!html.style.getPropertyValue(name)) html.style.setProperty(name, value);
    });
    watch.observe(html, { attributes: true, attributeFilter: ["style"] });
    return () => {
        watch.disconnect();
        for (const [name] of tokens) if (!isUsers(html, name)) html.style.removeProperty(name);
    };
}

// The names the inline script wrote, so the provider can take back what no longer holds.
const EARLY = "data-beyond-early";

/** Removes what settingsScript() wrote, right before the provider writes its own. A colour the user's theme put over a token stays. */
export function dropEarly(html: HTMLElement) {
    for (const name of html.getAttribute(EARLY)?.split(" ") ?? []) {
        if (name.startsWith("--")) {
            if (!isUsers(html, name)) html.style.removeProperty(name);
        } else if (name) html.removeAttribute(name);
    }
    html.removeAttribute(EARLY);
}

const json = (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c");

/**
 * An inline script for the <head> that puts the settings on <html> before the page paints, so a server
 * rendered page never shows the default spacing, blur or text size first. Pass the same `persist`,
 * `tokens` and settings as BeyondProvider, which takes over as it mounts. Put it in a <script> tag, before the stylesheet.
 */
export function settingsScript({ persist, tokens, ...settings }: Changes & { persist?: boolean | string; tokens?: Tokens } = {}) {
    const own = Object.entries(cleanTokens(tokens));
    const read = persist ? `try{p=JSON.parse(localStorage.getItem(${json(storageKeyOf(persist))}))}catch(e){}if(!p||typeof p!=="object")p={};` : "";
    return `(function(){try{var s=${json(cleanSettings(settings))},p={},w=[],h=document.documentElement;${read}`
        + "function a(n){h.setAttribute(n,'');w.push(n)}function g(k,ok){var v=Object.prototype.hasOwnProperty.call(p,k)?p[k]:undefined;return ok(v)?v:s[k]}"
        + (own.length ? `var u=(h.getAttribute("${USERS}")||"").split(" ");${json(own)}.forEach(function(r){if(u.indexOf(r[0])>-1)return;h.style.setProperty(r[0],r[1]);w.push(r[0])});` : "")
        + `${json(SIZES)}.forEach(function(r){var v=g(r[0],function(x){return typeof x==="number"&&isFinite(x)&&(x>0||r[3]&&x===0)});if(v!==undefined){h.style.setProperty(r[1],v+r[2]);w.push(r[1])}});`
        + `${json(FLAGS.filter(([, name]) => name))}.forEach(function(r){if(g(r[0],function(x){return typeof x==="boolean"}))a(r[1])});`
        + `var o=${json(PACES)},k=g("motion",function(x){return typeof x==="string"&&Object.prototype.hasOwnProperty.call(o,x)});if(k!==undefined){h.style.setProperty("${PACE}",o[k]);w.push("${PACE}")}`
        + `var m=${json(REDUCE)}[g("reduceMotion",function(x){return x==="system"||x==="on"||x==="off"})];if(m)a(m);if(w.length)h.setAttribute(${json(EARLY)},w.join(" "))`
        + "}catch(e){}})()";
}
