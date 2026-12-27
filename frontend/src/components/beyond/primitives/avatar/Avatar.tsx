"use client";

import { useContext, useRef, useState, type ComponentProps, type ReactNode } from "react";

import { useLocale } from "../../settings/locale";
import { useServerImage } from "../../state/useServerImage";
import { useAutoAway } from "../../timing/useIdle";
import { cx, useMergedRef } from "../../utils";
import Skeleton from "../skeleton/Skeleton";
import { AvatarGroupContext, type AvatarShape, type AvatarSize } from "./groupContext";
import "./avatar.css";

export type AvatarStatus = "online" | "away" | "busy" | "offline";

const STATUS_LABELS: Record<AvatarStatus, string> = { online: "Online", away: "Away", busy: "Busy", offline: "Offline" };
const TONES = 6;

const PERSON =
    "M12 12q-1.65 0-2.825-1.175T8 8t1.175-2.825T12 4t2.825 1.175T16 8t-1.175 2.825T12 12m-8 8v-2.8q0-.85.438-1.562T5.6 14.55q1.55-.775 3.15-1.162T12 13t3.25.388t3.15 1.162q.725.375 1.163 1.088T20 17.2V20z";

/** First letter of the first and last word, whole characters only. */
export function initials(name: string, locale?: string | string[]) {
    const words = name.trim().split(/\s+/).filter(Boolean);
    const first = (word: string | undefined) => (word ? Array.from(word)[0] : "");
    return (first(words[0]) + (words.length > 1 ? first(words[words.length - 1]) : "")).toLocaleUpperCase(locale);
}

/** The same name always gets the same tone, 1 to 6. */
export function toneOf(name: string) {
    let hash = 0;
    for (const char of name) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
    return (hash % TONES) + 1;
}

export type AvatarProps = {
    /** The picture. While it loads a shimmer holds its place, and a broken one falls back without moving anything. */
    src?: string;
    /** The accessible name, over `name`. `alt=""` makes the avatar decorative. */
    alt?: string;
    /** Whose avatar it is: the accessible name, the initials and their tone. The same name always gets the same tone. */
    name?: string;
    /** sm 1.5rem, md 2.5rem, lg 3.5rem, xl 5rem. Inside Avatar.Group the group's size is the default. */
    size?: AvatarSize;
    /** rounded is a square with corners that scale with the size. */
    shape?: AvatarShape;
    /** A dot at the corner. Its label joins the accessible name, and each one has its own shape. */
    status?: AvatarStatus;
    /** What each status reads as. */
    statusLabels?: Partial<Record<AvatarStatus, string>>;
    /**
     * Shows "online" as "away" after a while with no input in this page: true is 5 minutes, a number that many ms.
     * It watches whoever uses this device, so set it on your own avatar only.
     */
    autoAway?: boolean | number;
    /** Hidden from screen readers, for an avatar inside a control that already names the person. */
    decorative?: boolean;
    /** The accessible name when there is neither `alt` nor `name`. */
    unknownLabel?: string;
    /** Shows the shimmer before there is anything to draw, such as while the profile itself loads. */
    loading?: boolean;
    /** Drawn instead of the initials when there is no picture, or it fails to load, such as a SpiritAvatar. It fills the face and
     *  is hidden from screen readers. */
    placeholder?: ReactNode;
} & ComponentProps<"span">;

type Loaded = { src: string | undefined; state: "loaded" | "error" };

/** A person's picture, their initials, or a generic glyph, in that order. */
export default function Avatar({
    src,
    alt,
    name,
    size,
    shape,
    status,
    autoAway,
    statusLabels,
    decorative,
    unknownLabel = "Unknown user",
    loading,
    placeholder,
    className,
    ref,
    ...rest
}: AvatarProps) {
    const group = useContext(AvatarGroupContext);
    const [loaded, setLoaded] = useState<Loaded>();
    const [imgRef, early] = useServerImage(loading ? undefined : src);
    const fetched = !src ? "none" : loaded?.src === src ? loaded.state : "loading";
    const image = loading ? "loading" : fetched;
    const showImage = Boolean(src) && fetched !== "error";
    const fallback = !showImage && image !== "loading";
    const locale = useLocale();
    const letters = name ? initials(name, locale) : "";

    const own = useRef<HTMLSpanElement>(null);
    const setOwn = useMergedRef(own, ref);
    const seen = useAutoAway(status, autoAway, own);

    const hidden = decorative || alt === "";
    const base = alt || name?.trim() || unknownLabel;
    const label = seen ? `${base}, ${statusLabels?.[seen] ?? STATUS_LABELS[seen]}` : base;

    return (
        <span
            ref={setOwn}
            className={cx(
                "beyAvatar",
                `beyAvatar--${size ?? group?.size ?? "md"}`,
                (shape ?? group?.shape) === "rounded" && "beyAvatar--rounded",
                fallback && !placeholder && letters && `beyAvatar--tone${toneOf(name ?? "")}`,
                className,
            )}
            data-image={image}
            data-early={early || undefined}
            role={hidden ? undefined : "img"}
            aria-label={hidden ? undefined : label}
            aria-hidden={hidden || undefined}
            {...rest}
        >
            <span className="beyAvatar__face">
                {image === "loading" && <Skeleton shape="circle" className="beyAvatar__skeleton" />}
                {showImage && (
                    <img
                        // An image already in the cache can finish before the handlers see it.
                        ref={(node) => {
                            imgRef.current = node;
                            if (node?.complete && node.naturalWidth > 0 && loaded?.src !== src) setLoaded({ src, state: "loaded" });
                        }}
                        className="beyAvatar__image"
                        src={src}
                        alt=""
                        draggable={false}
                        onLoad={() => setLoaded({ src, state: "loaded" })}
                        onError={() => setLoaded({ src, state: "error" })}
                    />
                )}
                {fallback && (placeholder ? (
                    <span className="beyAvatar__placeholder" aria-hidden="true">{placeholder}</span>
                ) : letters ? (
                    <span className="beyAvatar__initials">{letters}</span>
                ) : (
                    <svg className="beyAvatar__glyph" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false">
                        <path d={PERSON} />
                    </svg>
                ))}
            </span>
            {seen && <span className={cx("beyAvatar__status", `beyAvatar__status--${seen}`)} />}
        </span>
    );
}
