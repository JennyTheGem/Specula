import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createMemoryRouter, RouterProvider } from "react-router";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import "../i18n";
import SaveBar from "./SaveBar";

const scrolled = vi.fn<(this: Element, options: ScrollIntoViewOptions) => void>();

beforeEach(() => {
  Element.prototype.scrollIntoView = scrolled as never;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  scrolled.mockReset();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
});

const place = (one: Element, top: number, bottom: number) => {
  one.getBoundingClientRect = () => ({ top, bottom }) as DOMRect;
};

const real = Element.prototype.getBoundingClientRect;
/** Two fields and the bar, which is at 800 to 900. */
function show() {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    return this.classList.contains("saveBar") ? ({ top: 800, bottom: 900 } as DOMRect) : real.call(this);
  });
  const page = (changed: boolean) => {
    const router = createMemoryRouter([{ path: "*", element: <SaveBar changed={changed} busy={false} base="/" onDiscard={() => {}} holds={() => true} /> }]);
    return (
      <>
        <button>A switch</button>
        <button>
          <i>Plus</i>
        </button>
        <RouterProvider router={router} />
      </>
    );
  };
  const { rerender } = render(page(false));
  return { change: () => rerender(page(true)), field: screen.getByRole("button", { name: "A switch" }), plus: screen.getByRole("button", { name: "Plus" }) };
}

test("what has the focus is moved out from under the bar once it comes", () => {
  const { change, field } = show();
  place(field, 850, 890);
  field.focus();
  expect(scrolled).not.toHaveBeenCalled();
  change();
  expect(scrolled.mock.contexts).toEqual([field]);
  expect(scrolled).toHaveBeenCalledWith({ block: "nearest" });
});

test("a button that was pressed without getting the focus counts, not the field that has it", () => {
  const { change, field, plus } = show();
  place(field, -2000, -1960);
  place(plus, 850, 890);
  field.focus();
  fireEvent.pointerDown(screen.getByText("Plus"));
  change();
  expect(scrolled.mock.contexts).toEqual([plus]);
});

test("the finger that brought the bar up does not press its buttons, the next one does", () => {
  const { change, plus } = show();
  const save = (detail = 1) => fireEvent.click(screen.getByRole("button", { name: "Save" }), { detail });
  fireEvent.pointerDown(plus);
  change();
  fireEvent.pointerUp(plus);
  // False: it was stopped.
  expect(save()).toBe(false);
  expect(save()).toBe(true);
  cleanup();

  const again = show();
  fireEvent.pointerDown(again.plus);
  fireEvent.pointerUp(again.plus);
  again.change();
  expect(save()).toBe(true);
  cleanup();

  // Enter in a field, which presses Save by itself.
  const held = show();
  fireEvent.pointerDown(held.plus);
  held.change();
  expect(save(0)).toBe(true);
});

test("the page stays where it is when nothing is under the bar", () => {
  for (const [top, bottom] of [[-2000, -1960], [700, 800], [900, 940]]) {
    const { change, field } = show();
    place(field, top, bottom);
    field.focus();
    change();
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
    cleanup();
  }
  show().change();
  expect(scrolled).not.toHaveBeenCalled();
});
