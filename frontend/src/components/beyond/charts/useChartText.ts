"use client";

import { numberText, useLocale } from "../settings/locale";

export type ChartText = {
    /** Up to 2 decimals, or 3 digits for a value below 1, so a small one never reads as 0. */
    number: (value: number) => string;
    /** A tick's label: the app's own format, or as many decimals as the step between two ticks needs. */
    tick: (value: number, step: number, own?: (value: number) => string) => string;
    /** A part of 1 in percent, with the decimals it takes near both ends: only nothing reads 0% and only all of it 100%. */
    share: (part: number) => string;
};

const VALUE = { maximumFractionDigits: 2 };
const SMALL = { maximumSignificantDigits: 3 };

const texts = new Map<string, ChartText>();

/** How numbers read in a chart, in its own locale or the app's. The same functions for the same locale. */
export function useChartText(own?: Intl.LocalesArgument): ChartText {
    const locale = [useLocale(own) ?? []].flat().map(String);
    const key = locale.join();
    let text = texts.get(key);
    if (!text) {
        const write = (value: number, options: Intl.NumberFormatOptions) => numberText(locale, options)(value);
        text = {
            number: (value) => write(value, Math.abs(value) < 1 ? SMALL : VALUE),
            tick: (value, step, own) => (own ? own(value) : write(value, { maximumFractionDigits: Math.min(20, Math.max(0, -Math.floor(Math.log10(step)))) })),
            share: (part) => {
                const percent = part * 100;
                const rest = Math.min(Math.abs(percent), Math.abs(percent - 100));
                // Float noise around either end is that end.
                const near = rest <= 0.5 && rest > 1e-9;
                return `${write(near ? percent : Math.round(percent) + 0, { maximumFractionDigits: near ? Math.ceil(-Math.log10(rest)) : 0 })}%`;
            },
        };
        texts.set(key, text);
    }
    return text;
}
