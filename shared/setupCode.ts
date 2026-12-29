export const SETUP_CODE_LENGTH = 8;
/** What the setup code is made of: 32 characters without I, O, 0 and 1. */
export const SETUP_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** What was typed as it is compared: upper or lower case, spaces and dashes do not matter. */
export const readSetupCode = (typed: string) => typed.toUpperCase().replace(/[^A-Z0-9]/g, "");
/** How people read it. */
export const showSetupCode = (code: string) => `${code.slice(0, SETUP_CODE_LENGTH / 2)}-${code.slice(SETUP_CODE_LENGTH / 2)}`;
