import { expect, test } from "vitest";
import { isPlayerList, readPlayerList } from "./playerList.ts";

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const [A, B] = [id(1), id(2)];
const names = (answer: string) => readPlayerList(answer)?.map(({ name }) => name) ?? null;
const list = (count: number, text: string) => `There are ${count} of a max of 20 players online: ${text}`;

test.each([
  ["1.8 to 1.12.2", "There are 2/20 players online:", ""],
  ["1.8 to 1.12.2 with plugins, in two lines", "There are 2/20 players online:\n", "\n"],
  ["1.13 to 1.15.2", "There are 2 of a max 20 players online: ", ""],
  ["1.16 to 26.x", "There are 2 of a max of 20 players online: ", ""],
  ["with plugins", "There are 2 of a max of 20 players online: ", "\n"],
  ["without the colon", "There are 2 of a max of 20 players online ", ""],
])("names and ids of %s", (_, head, end) => {
  expect(readPlayerList(`${head}Alex (${A}), .Steve (${B.toUpperCase()})${end}`)).toEqual([{ uuid: A, name: "Alex" }, { uuid: B, name: ".Steve" }]);
  expect(readPlayerList(head.replace("2", "0") + end)).toEqual([]);
});

test("200 players come with all names and ids, 1000 too, and more are no answer", () => {
  const many = (count: number) => list(count, Array.from({ length: count }, (_, i) => `Player${i} (${id(i)})`).join(", "));
  expect(readPlayerList(many(200))).toEqual(Array.from({ length: 200 }, (_, i) => ({ uuid: id(i), name: `Player${i}` })));
  expect(readPlayerList(many(1000))).toHaveLength(1000);
  expect(readPlayerList(many(1001))).toBeNull();
  // It says few and lists many.
  expect(readPlayerList(many(1001).replace("1001", "3"))).toBeNull();
});

test("what is no name or has no id is left out, the others count", () => {
  for (const other of [`@a (${B})`, "Kim", "Kim ()", "Kim (1234)", `[Red] Kim (${B})`, `\u00a7cKim (${B})`, `SeventeenLetters1 (${B})`, `(${B})`, `Kim (${B}) x`, `Kim(${B})`]) expect(names(list(2, `${other}, Alex (${A})`)), other).toEqual(["Alex"]);
});

test("a count that does not fit is no answer, and never nobody", () => {
  for (const answer of [list(2, `Alex (${A})`), list(1, ""), list(3, `Alex (${A}), Kim (${B})`), list(1, `@a (${A})`), list(1, `Alex (${A}), Kim (${B})`), list(0, `Alex (${A})`)]) expect(readPlayerList(answer), answer).toBeNull();
  // The same id twice is one player.
  expect(names(list(2, `Alex (${A}), Alex (${A})`))).toEqual(["Alex"]);
});

test("another text is no answer", () => {
  for (const answer of ["", "Unknown or incomplete command, see below for errorminecraft:list uuids<--[HERE]", "There are 2 out of maximum 20 players online.", `Alex said There are 1 of a max of 20 players online: Alex (${A})`]) expect([isPlayerList(answer), readPlayerList(answer)], answer).toEqual([false, null]);
});
