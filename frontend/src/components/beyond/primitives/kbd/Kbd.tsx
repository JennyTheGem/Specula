"use client";

import { Fragment, useSyncExternalStore, type ComponentProps, type ReactNode } from "react";

import { cx } from "../../utils";
import { capsOf, type KbdKey, type KbdPlatform } from "./keyNames";
import "./kbd.css";

export type { KbdKey, KbdPlatform };

const COMMAND_PLATFORM = /^mac/i;
const noSubscribe = () => () => {};
const readPlatform = (): KbdPlatform => {
    const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
    return COMMAND_PLATFORM.test(nav.userAgentData?.platform || nav.platform || "") ? "command" : "control";
};

export type KbdProps = {
    /** A combination such as `"mod+shift+k"`, or its keys as a list. Drawn as one cap per key. Takes over from children. */
    keys?: string | string[];
    /** The key map. Read from the browser when unset, and `"control"` on the server. */
    platform?: KbdPlatform;
    /** Drawn between caps. Defaults to nothing on the command map and `"+"` on the control map. */
    separator?: ReactNode;
    /** Replaces the label drawn on a key's cap. */
    labels?: Partial<Record<KbdKey, string>>;
    /** Replaces the name a screen reader reads for a key. */
    names?: Partial<Record<KbdKey, string>>;
} & ComponentProps<"kbd">;

/** A keycap, or a row of them for a shortcut. Static text, not a control. */
export default function Kbd({ keys, platform, separator, labels, names, className, children, ...rest }: KbdProps) {
    const detected = useSyncExternalStore(noSubscribe, readPlatform, () => "control" as const);
    const map = platform ?? detected;

    if (keys === undefined) {
        return <kbd className={cx("beyKbd", "beyKbd__cap", className)} {...rest}>{children}</kbd>;
    }

    const caps = capsOf(keys, map, labels, names);
    const between = separator === undefined ? (map === "command" ? null : "+") : separator;

    return (
        <kbd className={cx("beyKbd", className)} {...rest}>
            <span className="beyKbd__caps" aria-hidden="true">
                {caps.map((cap, i) => (
                    <Fragment key={i}>
                        {i > 0 && between != null && <span className="beyKbd__sep">{between}</span>}
                        <kbd className="beyKbd__cap">{cap.label}</kbd>
                    </Fragment>
                ))}
            </span>
            <span className="sr-only">{caps.map((cap) => cap.name).join("+")}</span>
        </kbd>
    );
}
