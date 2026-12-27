const formats = new Map<string, Intl.NumberFormat>();

/** A cached Intl.NumberFormat with Latin digits. No locale is the browser's own. */
export function numberFormat(locale?: string | string[], options: Intl.NumberFormatOptions = {}) {
    const key = JSON.stringify([locale ?? "", options]);
    let format = formats.get(key);
    if (!format) formats.set(key, (format = new Intl.NumberFormat(locale, { numberingSystem: "latn", ...options })));
    return format;
}

/** The locale's decimal mark and digit group separator. */
export function separators(locale?: string | string[]) {
    const parts = numberFormat(locale).formatToParts(12345.6);
    const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
    return { decimal: part("decimal") || ".", group: part("group") };
}

/**
 * The first number in the text. With a locale, its group separators are dropped and its
 * decimal mark is read. Without one, a point or a comma is the decimal mark.
 */
export function parseNumber(text: string, locale?: string) {
    // Some locales (sv-SE, fi-FI) write the minus as U+2212.
    text = text.replace(/−/g, "-");
    if (locale !== undefined) {
        const { decimal, group } = separators(locale);
        text = text.replace(/\s/g, "");
        if (group) text = text.split(group).join("");
        text = text.replace(decimal, ".");
    }
    return Number(/-?(?:\d+(?:[.,]\d*)?|[.,]\d+)/.exec(text)?.[0].replace(",", ".") ?? Number.NaN);
}
