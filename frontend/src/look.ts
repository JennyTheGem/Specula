import { create } from "zustand";

/** How Specula looks in this browser. */
export type Look = {
  /** #rrggbb, or null for Specula's own green. */
  accent: string | null;
  light: boolean;
  /** 0 is solid, 1 as clear as text allows. */
  glass: number;
};

export const DEFAULT_LOOK: Look = { accent: null, light: true, glass: 1 };
const KEY = "specula-look";

/** Stored values are untrusted: whatever does not fit falls back. */
export function cleanLook(raw: unknown): Look {
  const { accent, light, glass } = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    accent: typeof accent === "string" && /^#[0-9a-f]{6}$/i.test(accent) ? accent : DEFAULT_LOOK.accent,
    light: typeof light === "boolean" ? light : DEFAULT_LOOK.light,
    glass: typeof glass === "number" && glass >= 0 && glass <= 1 ? glass : DEFAULT_LOOK.glass,
  };
}

const read = () => {
  try {
    return cleanLook(JSON.parse(localStorage.getItem(KEY) ?? "null"));
  } catch {
    return DEFAULT_LOOK;
  }
};

export const useLook = create<Look>(read);

export function setLook(patch: Partial<Look>) {
  useLook.setState(patch);
  try {
    localStorage.setItem(KEY, JSON.stringify(cleanLook(useLook.getState())));
  } catch {
    // Storage is blocked: it lasts until a reload.
  }
}
