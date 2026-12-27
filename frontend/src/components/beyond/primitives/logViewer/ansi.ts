// ANSI styling in log text: the 16 colours, bold, dim, italic and underline. Every other escape is
// dropped. 256 and RGB colours past the first 16 fall back to the default colour, so a theme keeps its contrast.

export type AnsiColor = "black" | "red" | "green" | "yellow" | "blue" | "magenta" | "cyan" | "white";

export type AnsiStyle = { color?: AnsiColor; bold?: boolean; dim?: boolean; italic?: boolean; underline?: boolean };

/** A stretch of text in one style. */
export type AnsiRun = AnsiStyle & { text: string };

const COLORS: readonly AnsiColor[] = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"];

// CSI sequences (parameters, intermediates, a final byte; SGR ends in m), OSC strings such as links
// and titles, and the other escapes (ESC ( B, ESC 7, ESC c).
// eslint-disable-next-line no-control-regex
const ESCAPE = /\x1b\[([0-?]*)([ -/]*)([@-~])|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?|\x1b[ -/]*[0-~]/g;

/** Text split into styled runs, escapes removed. */
export function parseAnsi(text: string): AnsiRun[] {
    const runs: AnsiRun[] = [];
    let style: AnsiStyle = {};
    let last = 0;
    const push = (t: string) => t && runs.push({ ...style, text: t });
    for (const m of text.matchAll(ESCAPE)) {
        push(text.slice(last, m.index));
        last = m.index + m[0].length;
        // Only plain SGR: a private marker (ESC [ > 4 m) or an intermediate byte makes it another command.
        if (m[3] !== "m" || m[2] || !/^[\d;:]*$/.test(m[1] ?? "")) continue;
        // An empty parameter is 0. Colons join the sub-parameters of one, as in 38:2::r:g:b.
        const params = (m[1] ?? "").split(";");
        for (let i = 0; i < params.length; i++) {
            const [c, ...sub] = params[i].split(":").map(Number);
            if (c === 0) style = {};
            else if (c === 1) style = { ...style, bold: true };
            else if (c === 2) style = { ...style, dim: true };
            else if (c === 3) style = { ...style, italic: true };
            else if (c === 4) style = { ...style, underline: true };
            else if (c === 22) style = { ...style, bold: false, dim: false };
            else if (c === 23) style = { ...style, italic: false };
            else if (c === 24) style = { ...style, underline: false };
            else if ((c >= 30 && c <= 37) || (c >= 90 && c <= 97)) style = { ...style, color: COLORS[c % 10] };
            else if (c === 39) style = { ...style, color: undefined };
            else if (c === 38 || c === 48) {
                // 38;5;n and 38;2;r;g;b take the next parameters. Backgrounds (48) are skipped whole.
                const [mode, n] = sub.length ? sub : params.slice(i + 1, i + 3).map(Number);
                if (!sub.length) i += mode === 5 ? 2 : mode === 2 ? 4 : 0;
                if (c === 38) style = { ...style, color: mode === 5 && n < 16 ? COLORS[n % 8] : undefined };
            }
        }
    }
    push(text.slice(last));
    return runs;
}

/** Text with every escape removed. */
export const stripAnsi = (text: string) => parseAnsi(text).map((r) => r.text).join("");
