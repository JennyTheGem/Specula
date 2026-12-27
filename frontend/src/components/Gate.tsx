import type { ReactNode } from "react";

import LanguagePicker from "./LanguagePicker";

/** The frame around the pages before the app: sign in, setup and the whitelist link. */
export default function Gate({ wide, children }: { wide?: boolean; children: ReactNode }) {
  return (
    <div className="gate">
      <header>
        <span className="brand">
          <img src="/specula.svg" alt="" width={28} height={28} />
          Specula
        </span>
        <LanguagePicker />
      </header>
      <main className={wide ? "gateMain gateMain--wide" : "gateMain"}>{children}</main>
    </div>
  );
}
