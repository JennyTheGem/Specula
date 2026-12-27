"use client";

import { createContext, useContext, useSyncExternalStore } from "react";

export type AppLocale = {
    /** A BCP 47 tag, or a list. */
    locale?: string | string[];
    /** An IANA zone such as "Europe/Berlin". */
    timeZone?: string;
};

export const LocaleContext = createContext<AppLocale>({});

const noSubscribe = () => () => {};
/** False on the server and while hydrating, so what depends on this browser is drawn after both agree. */
export const useClient = () => useSyncExternalStore(noSubscribe, () => true, () => false);

/**
 * The locale to format with: the component's own, else BeyondProvider's, else the browser's (undefined).
 * A server cannot know the browser's, so its render and hydration use en-US, and the browser's follows at once.
 */
export function useLocale<T = string | string[]>(own?: T): T | string | string[] | undefined {
    const app = useContext(LocaleContext).locale;
    const client = useClient();
    return own ?? app ?? (client ? undefined : "en-US");
}

/** The time zone to read moments in, found the same way. The server render and hydration use UTC. */
export function useTimeZone(own?: string): string | undefined {
    const app = useContext(LocaleContext).timeZone;
    const client = useClient();
    return own ?? app ?? (client ? undefined : "UTC");
}

const works = (locale: string | string[] | undefined, timeZone?: string) => {
    try {
        return Boolean(new Intl.DateTimeFormat(locale, { timeZone }));
    } catch {
        return false;
    }
};

/** Leaves out what Intl would throw on, such as "de_DE" from a cookie, so one bad value never takes the page down. */
export function validLocale({ locale, timeZone }: AppLocale): AppLocale {
    return { locale: works(locale) ? locale : undefined, timeZone: works(undefined, timeZone) ? timeZone : undefined };
}

const texts = new Map<string, (value: number) => string>();

/** A number as text in the locale. The same function for the same locale and options. */
export function numberText(locale: string | string[] | undefined, options: Intl.NumberFormatOptions = {}) {
    const key = JSON.stringify([locale ?? null, options]);
    let text = texts.get(key);
    if (!text) {
        const format = new Intl.NumberFormat(locale, options);
        texts.set(key, (text = (value) => format.format(value)));
    }
    return text;
}

/** `own`, or a formatter for plain numbers in the app's locale. */
export function useNumberText(own?: (value: number) => string, options?: Intl.NumberFormatOptions) {
    const locale = useLocale();
    return own ?? numberText(locale, options);
}
