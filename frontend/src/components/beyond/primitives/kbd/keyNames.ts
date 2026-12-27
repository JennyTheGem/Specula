/** The keys that get a glyph or a fixed name. Anything else is drawn as written, capitalised. */
export type KbdKey =
    | "mod" | "meta" | "ctrl" | "alt" | "shift" | "enter" | "esc" | "tab" | "backspace" | "delete" | "space"
    | "up" | "down" | "left" | "right" | "plus";

/** The two key maps: glyphs where the primary modifier is Command, text names where it is Control. */
export type KbdPlatform = "command" | "control";

const ALIASES: Record<string, KbdKey> = {
    cmd: "meta", command: "meta", control: "ctrl", option: "alt", opt: "alt", return: "enter", escape: "esc",
    del: "delete", arrowup: "up", arrowdown: "down", arrowleft: "left", arrowright: "right", "+": "plus",
};

// [label, spoken name] per platform. A glyph never reaches a screen reader, its name does.
const KEYS: Record<Exclude<KbdKey, "mod">, Record<KbdPlatform, [string, string]>> = {
    meta: { command: ["⌘", "Command"], control: ["Meta", "Meta"] },
    ctrl: { command: ["⌃", "Control"], control: ["Ctrl", "Control"] },
    alt: { command: ["⌥", "Option"], control: ["Alt", "Alt"] },
    shift: { command: ["⇧", "Shift"], control: ["Shift", "Shift"] },
    enter: { command: ["↩", "Return"], control: ["↵", "Enter"] },
    esc: { command: ["Esc", "Escape"], control: ["Esc", "Escape"] },
    tab: { command: ["⇥", "Tab"], control: ["Tab", "Tab"] },
    backspace: { command: ["⌫", "Backspace"], control: ["Backspace", "Backspace"] },
    delete: { command: ["⌦", "Delete"], control: ["Del", "Delete"] },
    space: { command: ["Space", "Space"], control: ["Space", "Space"] },
    up: { command: ["↑", "Up arrow"], control: ["↑", "Up arrow"] },
    down: { command: ["↓", "Down arrow"], control: ["↓", "Down arrow"] },
    left: { command: ["←", "Left arrow"], control: ["←", "Left arrow"] },
    right: { command: ["→", "Right arrow"], control: ["→", "Right arrow"] },
    plus: { command: ["+", "Plus"], control: ["+", "Plus"] },
};

/** "mod+shift+k" to its keys. A trailing "+" is the plus key: "ctrl++". */
const splitKeys = (keys: string | string[]) =>
    (Array.isArray(keys) ? keys : (keys.match(/\+$|[^+]+/g) ?? [])).map((k) => k.trim()).filter(Boolean);

const capitalise = (key: string) => (key.length === 1 || /^f\d+$/i.test(key) ? key.toUpperCase() : key[0].toUpperCase() + key.slice(1));

type Names = Partial<Record<KbdKey, string>>;
type Cap = { id: string; label: string; name: string };

/** Each key of a shortcut: what its cap shows and what a screen reader says. */
export const capsOf = (keys: string | string[], map: KbdPlatform, labels?: Names, names?: Names): Cap[] =>
    splitKeys(keys).map((raw) => {
        const lower = raw.toLowerCase();
        const alias = Object.hasOwn(ALIASES, lower) ? ALIASES[lower] : lower;
        const id = (alias === "mod" ? (map === "command" ? "meta" : "ctrl") : alias) as Exclude<KbdKey, "mod">;
        if (!Object.hasOwn(KEYS, id)) return { id, label: capitalise(raw), name: capitalise(raw) };
        return { id, label: labels?.[id] ?? KEYS[id][map][0], name: names?.[id] ?? KEYS[id][map][1] };
    });

/** A shortcut as short text: "Ctrl+K", "⌘K". One character stays as written. */
export const capText = (keys: string, map: KbdPlatform) =>
    keys.length === 1 ? keys : capsOf(keys, map).map((cap) => cap.label).join(map === "command" ? "" : "+");

/** Whether `query` names keys of `keys`: "ctrl", "command", "⌘", "up arrow", "ctrl+n". `partly` also takes the start of a name. */
export function namesKeys(keys: string, query: string, map: KbdPlatform, names?: Names, partly = false): boolean {
    const known = capsOf(keys, map, undefined, names).map(({ id, label, name }) =>
        [id, label.toLowerCase(), name.toLowerCase(), ...Object.keys(ALIASES).filter((alias) => ALIASES[alias] === id)]);
    const asked = query.toLowerCase().replace(/[⌘⌃⌥⇧]/g, "$&+").split("+").map((part) => part.trim()).filter(Boolean);
    return (asked.length ? asked : ["+"]).every((part) => known.some((key) => key.some((word) => (partly ? word.startsWith(part) : word === part))));
}
