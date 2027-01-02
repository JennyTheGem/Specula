import { act, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, expect, test, vi } from "vitest";

import { dev } from "../api";
import { setClock } from "../clock";
import i18n from "../i18n";
import { LocaleContext } from "./beyond/settings/locale";
import StateText from "./StateText";

afterEach(() => setClock(Date.now()));

const inLanguage = (locale: string) => ({ wrapper: ({ children }: { children: ReactNode }) => <LocaleContext value={{ locale }}>{children}</LocaleContext> });

test.each([0, 60_000, -60_000])("with a clock that is %i ms off a crash was a moment ago, and never comes", async (off) => {
  setClock(Date.now() + off);
  for (const [language, text] of [["en", /^Crashed [12] seconds? ago$/], ["de", /^Abgestürzt vor [12] Sekunden?$/]] as const) {
    await i18n.changeLanguage(language);
    const { container, unmount } = render(<StateText server={{ ...dev!.servers()[0], state: "crashed", since: Date.now() + off }} />, inLanguage(language));
    expect(container.textContent).toMatch(text);
    unmount();
  }
});

test("it never counts backwards when the server changes meanwhile", async () => {
  await i18n.changeLanguage("en");
  vi.useFakeTimers();
  try {
    const server = { ...dev!.servers()[0], state: "crashed" as const, since: Date.now() };
    const { container, rerender } = render(<StateText server={server} />, inLanguage("en"));
    await act(() => vi.advanceTimersByTimeAsync(1100));
    expect(container.textContent).toBe("Crashed 2 seconds ago");
    rerender(<StateText server={{ ...server }} />);
    expect(container.textContent).toBe("Crashed 2 seconds ago");
  } finally {
    vi.useRealTimers();
  }
});
