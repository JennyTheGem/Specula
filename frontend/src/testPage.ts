import { configure } from "@testing-library/react";
import { MotionGlobalConfig } from "motion/react";
import * as React from "react";

// A busy computer needs more than the usual second to open a page.
configure({ asyncUtilTimeout: 5000 });

// What moves is at its end one frame later.
MotionGlobalConfig.skipAnimations = true;

// React makes an Error for the stack of each element it creates, a fifth of the time. Over its own limit it leaves that out.
const inside = (React as unknown as Record<string, object | undefined>).__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
if (inside && "recentlyCreatedOwnerStacks" in inside) Object.defineProperty(inside, "recentlyCreatedOwnerStacks", { get: () => 1e4, set() {} });

// jsdom walks the whole page for the labels of each field, again after every change: seconds on a full page.
// The list is a proxy: reading its length walks all of it, so that happens once.
for (const field of [HTMLButtonElement, HTMLInputElement, HTMLMeterElement, HTMLOutputElement, HTMLProgressElement, HTMLSelectElement, HTMLTextAreaElement]) {
  Object.defineProperty(field.prototype, "labels", {
    configurable: true,
    get(this: HTMLInputElement) {
      if (this.type === "hidden") return null;
      let around = this.parentElement;
      while (around && (around.localName !== "label" || (around as HTMLLabelElement).control !== this)) around = around.parentElement;
      const { id } = this;
      if (!id || document.getElementById(id) !== this) return around ? [around] : [];
      const all = document.getElementsByTagName("label");
      return Array.from({ length: all.length }, (_, i) => all[i]).filter((label) => label === around || label.htmlFor === id);
    },
  });
}

// The same for aria-labelledby: Testing Library looks up every id of the page with a selector.
const { querySelector } = Element.prototype;
Element.prototype.querySelector = function (this: Element, selector: string) {
  const id = /^\[id="([^"\\]+)"\]$/.exec(selector)?.[1];
  const found = id && document.getElementById(id);
  return found && found !== this && this.contains(found) ? found : querySelector.call(this, selector);
};

// jsdom goes through its whole stylesheet for each element, again after every change. Without a rule or style of our own the tag alone decides these.
const { getComputedStyle } = window;
const tags = new Map<string, Map<PropertyKey, string>>();
const styled = (element: Element, words: RegExp) => words.test(element.getAttribute("style") ?? "");
window.getComputedStyle = (element, pseudo) => {
  const whole = () => getComputedStyle.call(window, element, pseudo);
  if (pseudo || element.ownerDocument.styleSheets.length || /^(dialog|embed|input|noscript|summary)$/.test(element.localName)) return whole();
  if (element.hasAttribute("popover") || styled(element, /display|position|all/)) return whole();
  for (let up: Element | null = element; up; up = up.parentElement) if (up.hasAttribute("hidden") || styled(up, /visibility|all/)) return whole();
  const tag = `${element.namespaceURI} ${element.localName}`;
  let known = tags.get(tag);
  if (!known) {
    const { display, position } = getComputedStyle.call(window, document.createElementNS(element.namespaceURI, element.localName));
    tags.set(tag, (known = new Map([["display", display], ["position", position], ["visibility", "visible"]])));
  }
  return new Proxy({} as CSSStyleDeclaration, {
    get(_, key) {
      if (known.has(key)) return known.get(key);
      if (key === "getPropertyValue") return (name: string) => known.get(name) ?? whole().getPropertyValue(name);
      const style = whole();
      const value: unknown = Reflect.get(style, key);
      return typeof value === "function" ? value.bind(style) : value;
    },
  });
};
