import { AddedToken } from "../src";
import DictionarySplitter from "../src/utils/data-structures/DictionarySplitter";

const token = (content: string, id = 0) => new AddedToken({ id, content, special: true });
const pieces = (splitter: DictionarySplitter, text: string) => splitter.split(text).map((piece) => (typeof piece === "string" ? piece : [piece.text]));

// Try every spelling at every position.
function split_slowly(words: string[], text: string) {
  const result: (string | string[])[] = [];
  let start = 0;
  for (let i = 0; i < text.length; ) {
    const match = words.filter((word) => text.startsWith(word, i)).sort((a, b) => b.length - a.length)[0];
    if (!match) {
      ++i;
      continue;
    }
    if (i > start) result.push(text.slice(start, i));
    result.push([match]);
    start = i += match.length;
  }
  if (start < text.length) result.push(text.slice(start));
  return result;
}

test("finds the longest match for any set of first characters", () => {
  // Include regex syntax, and emoji that share their first code unit.
  const alphabet = ["a", "b", "<", "[", "]", "^", "-", "\\", " ", "\n", "é", "😀", "😁"];
  let seed = 1;
  const random = (limit: number) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return Math.floor((seed / 2 ** 32) * limit);
  };
  const random_text = (length: number) => Array.from({ length }, () => alphabet[random(alphabet.length)]).join("");
  for (let round = 0; round < 200; ++round) {
    const words = Array.from({ length: 1 + random(6) }, () => random_text(1 + random(3)));
    const text = random_text(60);
    const splitter = new DictionarySplitter();
    words.forEach((word, id) => splitter.add(word, token(word, id)));
    expect(pieces(splitter, text)).toEqual(split_slowly(words, text));
  }
});

test("finds spellings added after a split", () => {
  const splitter = new DictionarySplitter();
  splitter.add("<a>", token("<a>"));
  expect(pieces(splitter, "x[b]<a>y")).toEqual(["x[b]", ["<a>"], "y"]);
  splitter.add("[b]", token("[b]", 1));
  expect(pieces(splitter, "x[b]<a>y")).toEqual(["x", ["[b]"], ["<a>"], "y"]);
});
