import type { ReactNode } from "react";

import { DevButton } from "../dev/DevParts";
import LanguagePicker from "./LanguagePicker";

/** The frame around the pages before the app: sign in, setup and the whitelist link. */
export default function Gate({ wide, preview, children }: { wide?: boolean; preview?: boolean; children: ReactNode }) {
  // The preview stands inside a page that has its own main.
  const Body = preview ? "div" : "main";
  return (
    <div className="gate">
      <header>
        <span className="brand">
          <img src="/specula.svg" alt="" width={28} height={28} />
          Specula
        </span>
        <span className="headerEnd">
          {import.meta.env.DEV && !preview && <DevButton />}
          <LanguagePicker />
        </span>
      </header>
      <Body className={wide ? "gateMain gateMain--wide" : "gateMain"}>{children}</Body>
    </div>
  );
}
