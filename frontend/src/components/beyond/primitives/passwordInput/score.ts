/** 0 is nothing typed, 1 to 4 run from weak to strong. */
export type PasswordStrength = 0 | 1 | 2 | 3 | 4;

/**
 * A rough length and variety score, enough for a hint while typing. It knows
 * nothing about leaked or common passwords, so pass your own scorer to
 * `strength` when the server checks those.
 */
export function scorePassword(value: string): PasswordStrength {
    if (!value) return 0;
    const kinds = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z\d]/].filter((kind) => kind.test(value)).length;
    let score = [8, 12, 16].filter((length) => value.length >= length).length + (kinds >= 3 ? 1 : 0);
    // A few characters repeated ("aaaaaaaa", "abababab") is weak at any length.
    if (new Set(value).size < 5) score -= 2;
    return Math.min(4, Math.max(1, score)) as PasswordStrength;
}
