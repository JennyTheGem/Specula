"use client";

import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

import { lookDocument, ownerDocument } from "../dom";
import { OwnerDocumentContext, useOwnerDocument } from "../hooks";
import { ToastHost, type ToastHostProps } from "../primitives/toast/Toast";
import { DialogHost } from "../primitives/dialog/DialogHost";
import { DEFAULT_SETTINGS } from "../settings/defaults";
import { LocaleContext, validLocale } from "../settings/locale";
import {
    SettingsContext,
    SettingsUpdateContext,
    useBeyondSettings,
    type BeyondSettings,
    type SettingsUpdate,
} from "../settings/settings";
import { holdLiveRegions } from "../state/announce";
import { usePersistentState } from "../state/usePersistentState";
import { isDev } from "../utils";
import { cleanSettings, cleanTokens, dropEarly, htmlOf, storageKeyOf, writeTokens, type Changes, type Tokens } from "./settingsScript";

export type BeyondProviderProps = Partial<BeyondSettings> & {
    children?: ReactNode;
    /**
     * CSS variables for <html>, such as { "--radius-md": "6px" } or what customTheme() returns: the look your app ships with.
     * A setting beside them wins over its own variable, a theme the user picked through useCustomTheme() over the colours it has.
     * Never stored. A nested provider writes none on the same page. In an iframe or a popout window it
     * writes these over the ones of the provider around it, and the user's theme needs useCustomTheme() run in there too.
     */
    tokens?: Tokens;
    /** The language numbers, dates and times are written in, a BCP 47 tag or a list. Default: the browser's, once the page has hydrated. */
    locale?: string | string[];
    /** The IANA zone moments are read in, such as "Europe/Berlin". Default: the browser's, once the page has hydrated. */
    timeZone?: string;
    /** Keeps what useSetBeyondSettings() changes across reloads, in localStorage. true stores under "beyond-settings", a string is the key. */
    persist?: boolean | string;
    /** Props for the built in ToastHost, or false to mount your own. */
    toast?: ToastHostProps | false;
    /** false to mount your own DialogHost, which confirm(), ask() and prompt() render through. */
    dialogs?: boolean;
    /** A host to mount once with the others, such as <IslandHost /> from activity-island. */
    island?: ReactNode;
};

const isObject = (v: unknown) => !!v && typeof v === "object" && !Array.isArray(v);
const EMPTY: Changes = {};
// As JSON, so an equal one is no change.
const TokensContext = createContext("{}");
const noSubscribe = () => () => {};

/** Stands before the children: a layout effect of the provider itself runs after theirs, and they would measure the page without its settings. */
function PageWriter({ write }: { write: () => void | (() => void) }) {
    useLayoutEffect(write, [write]);
    return null;
}

/**
 * The settings for every component inside it, written onto <html> where
 * index.css reads them, plus the toast and dialog hosts (and an island host if given). Optional: without it
 * components use the index.css defaults and follow the OS for reduce motion.
 *
 * Only what you pass or set is written, so a theme's own tokens stay in charge of the rest.
 * An invalid value (NaN, a negative size, an unknown name) is ignored, with a warning in dev.
 * On a server rendered page settingsScript() in the <head> puts them there before the first paint.
 * A change through useSetBeyondSettings() wins over the prop, and with `persist` it survives a reload.
 * A nested provider only changes what its subtree reads, the rest it inherits:
 * <html> and the hosts belong to the outermost one. One inside an iframe or a popout window
 * also writes the settings onto that document's <html>, and components without an element of
 * their own (a shortcut, a media query) follow that window. In a usePopout() window, which
 * copies the page's <html>, nothing but the outermost one writes, and it writes onto the page's.
 */
export default function BeyondProvider({
    children,
    tokens,
    locale,
    timeZone,
    persist,
    toast,
    dialogs = true,
    island,
    ...props
}: BeyondProviderProps) {
    const parent = useBeyondSettings();
    const outermost = parent === DEFAULT_SETTINGS;
    const outerApp = useContext(LocaleContext);
    // By its text, so a list written inline is no new value on every render.
    const tags = JSON.stringify(locale ?? null);
    const app = useMemo(() => {
        const own = validLocale({ locale: (JSON.parse(tags) as string | string[] | null) ?? undefined, timeZone });
        return { locale: own.locale ?? outerApp.locale, timeZone: own.timeZone ?? outerApp.timeZone };
    }, [tags, timeZone, outerApp]);
    const badLocale = locale !== undefined && validLocale({ locale }).locale === undefined ? tags : timeZone !== undefined && validLocale({ timeZone }).timeZone === undefined ? timeZone : "";
    useEffect(() => {
        if (isDev && badLocale) console.warn(`BeyondProvider: ignored invalid locale or timeZone ${badLocale}.`);
    }, [badLocale]);

    const allTokens = JSON.stringify({ ...JSON.parse(useContext(TokensContext)), ...cleanTokens(tokens) });

    // Which document this is in, asked from a marker that is gone again before the first paint. Null for the page's own.
    const around = useOwnerDocument();
    const [found, setFound] = useState<Document>();
    const [asked, setAsked] = useState(around);
    // Moved to another window (usePopout): asked again there.
    if (asked !== around) {
        setAsked(around);
        setFound(undefined);
    }
    const client = useSyncExternalStore(noSubscribe, () => true, () => false);
    const mark = useRef<HTMLTemplateElement | null>(null);
    const marker = useCallback((node: HTMLTemplateElement | null) => {
        mark.current = node;
        if (node) setFound(ownerDocument(node));
    }, []);
    const doc = found === undefined ? around : found === ownerDocument() ? null : found;

    // On the first pass only the marker knows the document. Written then already, so a child's first effect sees the settings.
    useLayoutEffect(() => holdLiveRegions(mark.current ?? doc), [doc]);

    // Asks the page, as a browser drops a value it cannot parse without a word.
    const tokenNames = isDev ? JSON.stringify(Object.keys(tokens ?? {}).filter((name) => tokens?.[name] !== undefined)) : "";
    useEffect(() => {
        if (!isDev || (persist && !client)) return;
        const { style } = lookDocument(mark.current ?? doc).documentElement;
        const lost = (JSON.parse(tokenNames) as string[]).filter((name) => !style.getPropertyValue(name));
        if (lost.length) console.warn(`BeyondProvider: ignored tokens ${lost}.`);
    }, [tokenNames, allTokens, persist, client, doc]);

    const key = storageKeyOf(persist);
    const [memory, setMemory] = useState<Changes>(EMPTY);
    const [stored, setStored, clearStored] = usePersistentState<Changes>(key, EMPTY, { validate: isObject });
    const changes = persist ? stored : memory;

    const update = useCallback<SettingsUpdate>(
        (patch) => {
            if (persist) {
                if (patch === null) clearStored();
                else setStored((prev) => ({ ...cleanSettings(prev), ...cleanSettings(patch) }));
            } else {
                setMemory((prev) => (patch === null ? EMPTY : { ...prev, ...cleanSettings(patch) }));
            }
        },
        [persist, setStored, clearStored],
    );

    // A change wins over the prop. Props and stored values pass the same checks, so NaN or a negative never reaches the CSS.
    const fromProps = cleanSettings(props);
    const own: Changes = { ...fromProps, ...(persist ? cleanSettings(changes) : changes) };
    const rejected = String(Object.keys(DEFAULT_SETTINGS).filter((k) => (props as Record<string, unknown>)[k] !== undefined && !Object.hasOwn(fromProps, k)));
    useEffect(() => {
        if (isDev && rejected) console.warn(`BeyondProvider: ignored invalid ${rejected}.`);
    }, [rejected]);
    const { density, blur, reduceMotion, highContrast, reduceTransparency, focusIndicators, keyShortcuts, textSpacing } = own;
    const { animationSpeed: speed, motion, textSize } = own;

    const settings = useMemo<BeyondSettings>(() => ({
        density: density ?? parent.density,
        blur: blur ?? parent.blur,
        animationSpeed: speed ?? parent.animationSpeed,
        motion: motion ?? parent.motion,
        reduceMotion: reduceMotion ?? parent.reduceMotion,
        highContrast: highContrast ?? parent.highContrast,
        reduceTransparency: reduceTransparency ?? parent.reduceTransparency,
        focusIndicators: focusIndicators ?? parent.focusIndicators,
        keyShortcuts: keyShortcuts ?? parent.keyShortcuts,
        textSize: textSize ?? parent.textSize,
        textSpacing: textSpacing ?? parent.textSpacing,
    }), [parent, density, blur, speed, motion, reduceMotion, highContrast, reduceTransparency, focusIndicators, keyShortcuts, textSize, textSpacing]);

    const write = useCallback(() => {
        // Hydrating, the stored values are not read yet: writing the props would undo what settingsScript() put there.
        if (persist && !client) return;
        const page = ownerDocument(mark.current ?? doc);
        if (!outermost && (page === ownerDocument() ? null : page) === around) return;
        const html = lookDocument(page).documentElement;
        // What was passed or set here, or by a provider around it that wrote it onto another page.
        const set = <K extends keyof BeyondSettings>(name: K, value: BeyondSettings[K] | undefined) =>
            value ?? (settings[name] === DEFAULT_SETTINGS[name] ? undefined : settings[name]);
        const { vars, attrs } = htmlOf({
            density: set("density", density),
            blur: set("blur", blur),
            animationSpeed: set("animationSpeed", speed),
            motion: set("motion", motion),
            textSize: set("textSize", textSize),
            reduceMotion: set("reduceMotion", reduceMotion),
            highContrast: set("highContrast", highContrast),
            reduceTransparency: set("reduceTransparency", reduceTransparency),
            focusIndicators: set("focusIndicators", focusIndicators),
            textSpacing: set("textSpacing", textSpacing),
        });
        dropEarly(html);
        // Before the settings, so those win.
        const takeTokens = writeTokens(html, Object.entries(JSON.parse(allTokens)));
        vars.forEach(([name, value]) => html.style.setProperty(name, value));
        attrs.forEach((name) => html.setAttribute(name, ""));
        return () => {
            takeTokens();
            vars.forEach(([name]) => html.style.removeProperty(name));
            attrs.forEach((name) => html.removeAttribute(name));
        };
    }, [persist, client, doc, outermost, around, settings, allTokens, density, blur, speed, motion, textSize, reduceMotion, highContrast, reduceTransparency, focusIndicators, textSpacing]);

    return (
        <SettingsContext.Provider value={settings}>
            <SettingsUpdateContext.Provider value={update}>
                <LocaleContext.Provider value={app}>
                    <TokensContext.Provider value={allTokens}>
                        <OwnerDocumentContext.Provider value={doc}>
                            {client && !found && <template ref={marker} />}
                            <PageWriter write={write} />
                            {children}
                            {outermost && toast !== false && <ToastHost {...toast} />}
                            {outermost && dialogs && <DialogHost />}
                            {outermost && island}
                        </OwnerDocumentContext.Provider>
                    </TokensContext.Provider>
                </LocaleContext.Provider>
            </SettingsUpdateContext.Provider>
        </SettingsContext.Provider>
    );
}
