import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";

afterEach(cleanup);

// testPage.ts answers some of jsdom's questions itself.
test("what is hidden is not found, however it is hidden", () => {
  render(
    <main>
      <button>seen</button>
      <button hidden>1</button>
      <div hidden><p><button>2</button></p></div>
      <div style={{ display: "none" }}><p><button>3</button></p></div>
      <div style={{ visibility: "hidden" }}><p><button>4</button></p></div>
      <div popover="auto"><button>5</button></div>
      <dialog><button>6</button></dialog>
      <template><button>7</button></template>
      <button className="gone">8</button>
      <button>named <span style={{ display: "none" }}>9</span></button>
    </main>,
  );
  const names = () => screen.getAllByRole("button").map((button) => button.textContent);
  screen.getByRole("button", { name: "named" });
  expect(names()).toEqual(["seen", "8", "named 9"]);
  const rules = document.head.appendChild(document.createElement("style"));
  rules.textContent = ".gone { display: none }";
  expect(names()).toEqual(["seen", "named 9"]);
  rules.remove();
  screen.getByText("seen").parentElement!.style.visibility = "hidden";
  expect(screen.queryByRole("button")).toBeNull();
});

test("a field has the labels that point at it, and no others", () => {
  render(
    <main>
      <label>around <input /></label>
      <label htmlFor="a">for a</label>
      <label>around a <input id="a" /></label>
      <label htmlFor="b">around, but for b <input id="c" /></label>
      <input id="b" />
      <input id="b" />
      <input type="hidden" />
      <h2 id="title">by title</h2>
      <input aria-labelledby="title" />
      <input aria-labelledby="nothing" />
    </main>,
  );
  const labels = [...document.querySelectorAll("input")].map((field) => field.labels && [...field.labels].map((label) => label.textContent.trim()));
  expect(labels).toEqual([["around"], ["for a", "around a"], [], ["around, but for b"], [], null, [], []]);
  const [named] = screen.getAllByLabelText("by title");
  expect(screen.getByRole("textbox", { name: "by title" })).toBe(named);
  expect(named.getAttribute("aria-labelledby")).toBe("title");
});

test("what is hidden is what jsdom itself calls hidden", () => {
  const frame = document.body.appendChild(document.createElement("iframe"));
  const page = document.body.appendChild(document.createElement("main"));
  // The page of a frame still has jsdom's own answer.
  const own = frame.contentWindow!.getComputedStyle;
  expect(own).not.toBe(window.getComputedStyle);
  const compare = () => {
    for (const element of page.querySelectorAll("*")) {
      const [ours, theirs] = [window.getComputedStyle(element), own.call(frame.contentWindow!, element)].map((style) => ({
        at: element.outerHTML,
        display: [style.display, style.getPropertyValue("display")],
        visibility: [style.visibility, style.getPropertyValue("visibility")],
        position: style.position,
        contentVisibility: style.getPropertyValue("content-visibility"),
      }));
      expect(ours).toEqual(theirs);
    }
    return page.querySelectorAll("*").length;
  };
  const inner = `<p>text <button>press</button></p>`;
  for (const attribute of ["", "hidden", 'hidden="until-found"', "popover", 'popover="manual"', "open", 'class="gone"', 'class="unseen"', ...["display: none", "DISPLAY: NONE", "display: contents", "all: unset", "visibility: hidden", "visibility: collapse", "position: fixed", "content-visibility: hidden"].map((style) => `style="${style}"`)]) {
    for (const tag of ["div", "section", "dialog", "details", "span", "button", "ul", "template", "noscript"]) page.innerHTML += `<${tag} ${attribute}>${inner}</${tag}>`;
    page.innerHTML += `<details ${attribute}><summary ${attribute}>more</summary>${inner}</details><table ${attribute}><tbody ${attribute}><tr ${attribute}><td ${attribute}>${inner}</td></tr></tbody></table><svg ${attribute}><title>name</title><g ${attribute}><path /></g></svg><input ${attribute}><input type="hidden" ${attribute}>`;
  }
  page.innerHTML += `<div style="visibility: hidden"><p style="visibility: visible">${inner}</p></div>`;
  expect(compare()).toBeGreaterThan(600);
  const rules = page.appendChild(document.createElement("style"));
  rules.textContent = ".gone { display: none } .unseen { visibility: hidden } p { position: sticky }";
  compare();
  rules.remove();
  compare();
  frame.remove();
  page.remove();
});
