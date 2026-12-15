import { MetaspacePreTokenizer } from "../src";

// Expected pieces come from Python `tokenizers` 0.23.3.
describe("MetaspacePreTokenizer", () => {
  test.each([
    ["false", { split: false }, ["▁Hi▁▁Hello"]],
    ["true", { split: true }, ["▁Hi", "▁", "▁Hello"]],
    ["omitted", {}, ["▁Hi", "▁", "▁Hello"]],
  ])("split: %s", (_, config, expected) => {
    const preTokenizer = new MetaspacePreTokenizer({ type: "Metaspace", ...config });
    expect(preTokenizer.pre_tokenize_text("Hi  Hello")).toEqual(expected);
  });

  test("accepts an astral replacement character", () => {
    const preTokenizer = new MetaspacePreTokenizer({ type: "Metaspace", replacement: "𐐀" });
    expect(preTokenizer.pre_tokenize_text("a b  c")).toEqual(["𐐀a", "𐐀b", "𐐀", "𐐀c"]);
  });

  test.each([
    ["an empty string", ""],
    ["two characters", "aa"],
    ["a character with a combining mark", "é"],
    ["a lone high surrogate", "\uD801"],
    ["a lone low surrogate", "\uDC00"],
  ])("rejects %s as the replacement", (_, replacement) => {
    expect(() => new MetaspacePreTokenizer({ type: "Metaspace", replacement })).toThrow("Metaspace replacement must be a single character");
  });
});
