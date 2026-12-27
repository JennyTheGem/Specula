import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";

import type { PageLook } from "../api";
import { coverBackdrop } from "../backdropCover";
import { usePublicAccent } from "../publicAccent";
import { useReduceMotion } from "./beyond/animate/useReduceMotion";
import MediaBackground, { mediaKindOf } from "./beyond/backgrounds/media";
import Gate from "./Gate";
import "../publicPage.css";

type Props = {
  look: PageLook;
  /** The server's own colour. */
  accent?: string | null;
  /** Drawn inside another page. */
  preview?: boolean;
  /** The browser cannot show the background. The page then keeps Specula's light. */
  onBroken?: (url: string) => void;
  children: ReactNode;
};

/** The frame of the pages anyone with the link can open. */
export default function PublicPage({ look, accent = null, preview, onBroken, children }: Props) {
  const still = useReduceMotion();
  const [broken, setBroken] = useState<string | null>(null);
  const media = look.background?.url === broken ? null : look.background;
  const covers = !preview && media !== null;

  useEffect(() => {
    if (!covers) return;
    coverBackdrop(true);
    return () => coverBackdrop(false);
  }, [covers]);

  useLayoutEffect(() => {
    if (!accent) return;
    usePublicAccent.setState({ accent });
    return () => usePublicAccent.setState({ accent: null });
  }, [accent]);

  return (
    <div className="publicPage" data-form={look.form} data-media={media ? "" : undefined} data-preview={preview ? "" : undefined}>
      {media && (
        <div className="publicPage__media">
          <div>
            <MediaBackground
              key={media.url}
              src={media.url}
              kind={media.kind === "video" ? "video" : mediaKindOf(media.name) === "gif" ? "gif" : "image"}
              // A webp or avif can move too. Drawn at less than its full size it holds still.
              resolution={still ? 0.99 : 1}
              onError={() => {
                setBroken(media.url);
                onBroken?.(media.url);
              }}
            />
          </div>
        </div>
      )}
      <Gate preview={preview}>{children}</Gate>
    </div>
  );
}
