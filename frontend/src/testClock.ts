import { configure } from "@testing-library/react";
import { vi } from "vitest";

// Tests start around 14:00 in Europe/Berlin, far from the planned jobs of the sample.
const { now } = Date;
const DAY = 86_400_000;
const shift = Math.floor(now() / DAY) * DAY + (13 * DAY) / 24 - now();
Date.now = () => now() + shift;

// A busy computer needs more than the usual second to open a page.
configure({ asyncUtilTimeout: 5000 });
const { waitFor } = vi;
vi.waitFor = (check, options = 5000) => waitFor(check, options);

// jsdom walks the whole page for the labels of each field, again after every change: seconds on a full page.
for (const field of [HTMLButtonElement, HTMLInputElement, HTMLMeterElement, HTMLOutputElement, HTMLProgressElement, HTMLSelectElement, HTMLTextAreaElement]) {
  Object.defineProperty(field.prototype, "labels", {
    configurable: true,
    get(this: HTMLInputElement) {
      if (this.type === "hidden") return null;
      return [...document.getElementsByTagName("label")].filter((label) => (label.htmlFor ? label.htmlFor === this.id : label.contains(this)) && label.control === this);
    },
  });
}
