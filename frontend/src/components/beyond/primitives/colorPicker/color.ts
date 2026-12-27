// Hex and HSV conversions. Pure, so they run anywhere and test without a DOM.

/** Hue in degrees [0, 360), saturation, value and alpha in [0, 1]. */
export type Hsva = { h: number; s: number; v: number; a: number };

const HEX = /^#?([0-9a-f]{6})([0-9a-f]{2})?$/i;

export const clamp01 = (n: number) => Math.min(1, Math.max(0, n));

/** `#rrggbb` or `#rrggbbaa`, with or without the hash. Null for anything else. */
export function parseHex(text: string): Hsva | null {
    const m = text.trim().match(HEX);
    if (!m) return null;
    const n = parseInt(m[1], 16);
    const r = ((n >> 16) & 255) / 255;
    const g = ((n >> 8) & 255) / 255;
    const b = (n & 255) / 255;
    const max = Math.max(r, g, b);
    const d = max - Math.min(r, g, b);
    let h = 0;
    if (d > 0) {
        if (max === r) h = ((g - b) / d) % 6;
        else if (max === g) h = (b - r) / d + 2;
        else h = (r - g) / d + 4;
        h = (h * 60 + 360) % 360;
    }
    const a = m[2] ? parseInt(m[2], 16) / 255 : 1;
    return { h, s: max > 0 ? d / max : 0, v: max, a };
}

/** Like parseHex, but an unreadable value reads as opaque black. */
export const hexToHsva = (text: string): Hsva => parseHex(text) ?? { h: 0, s: 0, v: 0, a: 1 };

const byte = (x: number) => Math.round(clamp01(x) * 255).toString(16).padStart(2, "0");

/** Opaque `#rrggbb` of the colour, ignoring alpha. */
export function hsvToHex({ h, s, v }: Hsva): string {
    const f = (n: number) => {
        const k = (n + h / 60) % 6;
        return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
    };
    return `#${byte(f(5))}${byte(f(3))}${byte(f(1))}`;
}

/** `#rrggbbaa` while alpha rounds below one byte of opaque, `#rrggbb` otherwise. */
export function hsvaToHex(c: Hsva, withAlpha = true): string {
    const a = byte(c.a);
    return withAlpha && a !== "ff" ? `${hsvToHex(c)}${a}` : hsvToHex(c);
}
