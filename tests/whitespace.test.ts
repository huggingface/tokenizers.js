import { BertPreTokenizer, ByteLevelPreTokenizer, WhitespaceSplitPreTokenizer } from "../src";

// Python tokenizers 0.23.3 and 1.0.0 agree. Run without a normalizer since
// BertNormalizer removes both U+0085 and U+FEFF before pre-tokenization.
describe.each([
  ["WhitespaceSplit", new WhitespaceSplitPreTokenizer(), ["a!", "b"]],
  ["BertPreTokenizer", new BertPreTokenizer(), ["a", "!", "b"]],
] as const)("%s", (_, preTokenizer, punctuation) => {
  test.each([
    ["a\ufeffb\u0085c d", ["a\ufeffb", "c", "d"]],
    ["x \u0085y", ["x", "y"]],
    ["\ufeffab", ["\ufeffab"]],
    ["ab\ufeff", ["ab\ufeff"]],
    ["x \ufeffy", ["x", "\ufeffy"]],
    ["a!\u0085b", punctuation],
    ["\u0085\u0085", []],
  ] as const)("splits %j", (text, expected) => {
    expect(preTokenizer.pre_tokenize_text(text)).toEqual(expected);
  });

  test("recognizes all Unicode White_Space characters", () => {
    const spaces = "\t\n\v\f\r \u0085\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000";
    expect(preTokenizer.pre_tokenize_text("a" + spaces + "b")).toEqual(["a", "b"]);
  });

  test("keeps control separators and zero-width characters", () => {
    const text = "a\u001c\u001d\u001e\u001f\u200b\u2060\ufeffb";
    expect(preTokenizer.pre_tokenize_text(text)).toEqual([text]);
  });
});

describe("ByteLevel whitespace", () => {
  const byteLevel = new ByteLevelPreTokenizer({ type: "ByteLevel", add_prefix_space: false });
  const space = "Ġ";
  const nel = "Âħ";
  const bom = "ï»¿";

  test.each([
    ["a\ufeffb\u0085c d", ["a", bom, "b", nel, "c", space + "d"]],
    ["\ufeffab", [bom, "ab"]],
    // A whitespace run before text gives up its last character. At EOF it stays intact.
    ["x \u0085y", ["x", space, nel, "y"]],
    ["x \u0085", ["x", space + nel]],
    ["x \ufeffy", ["x", space + bom, "y"]],
  ] as const)("splits %j", (text, expected) => {
    expect(byteLevel.pre_tokenize_text(text)).toEqual(expected);
  });

  test("keeps the entire input together with use_regex disabled", () => {
    const unsplit = new ByteLevelPreTokenizer({ type: "ByteLevel", add_prefix_space: false, use_regex: false });
    expect(unsplit.pre_tokenize_text("x \u0085y")).toEqual(["x" + space + nel + "y"]);
  });
});
