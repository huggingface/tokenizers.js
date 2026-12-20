import { PunctuationPreTokenizer, SplitPreTokenizer, Tokenizer } from "../src";

describe("Split", () => {
  // Expected boundaries verified with Python tokenizers 0.23.3 and 1.0.0.
  test.each([
    ["Removed", false, ["a", "b", "c"]],
    ["Isolated", false, ["a", "-", "b", "-", "-", "c", "-"]],
    ["MergedWithPrevious", false, ["a-", "b-", "-", "c-"]],
    ["MergedWithNext", false, ["a", "-b", "-", "-c", "-"]],
    ["Contiguous", false, ["a", "-", "b", "--", "c", "-"]],
    ["Removed", true, ["-", "-", "-", "-"]],
    ["Isolated", true, ["a", "-", "b", "-", "-", "c", "-"]],
    ["MergedWithPrevious", true, ["a", "-b", "-", "-c", "-"]],
    ["MergedWithNext", true, ["a-", "b-", "-", "c-"]],
    ["Contiguous", true, ["a", "-", "b", "--", "c", "-"]],
  ] as const)("%s with invert=%s", (behavior, invert, expected) => {
    const split = new SplitPreTokenizer({ type: "Split", pattern: { String: "-" }, behavior, invert });
    expect(split.pre_tokenize_text("a-b--c-")).toEqual(expected);
  });

  test.each([
    [{ Regex: "(-)" }, "Removed", "a-b--c", ["a", "b", "c"]],
    [{ String: "." }, "Removed", "a.b..c", ["a", "b", "c"]],
    [{ String: "::" }, "MergedWithNext", "a::::b::", ["a", "::", "::b", "::"]],
    [{ String: "-" }, "MergedWithNext", "---", ["-", "-", "-"]],
    [{ String: "-" }, "Contiguous", "-a---bc", ["-", "a", "---", "bc"]],
    [{ Regex: "-+" }, "MergedWithPrevious", "a--b---c", ["a--", "b---", "c"]],
    [{ Regex: "(?=b)" }, "Isolated", "abc", ["a", "bc"]],
    [{ Regex: "" }, "Isolated", "a🙂b", ["a", "🙂", "b"]],
  ] as const)("%j with %s on %j", (pattern, behavior, text, expected) => {
    const split = new SplitPreTokenizer({ type: "Split", pattern, behavior });
    expect(split.pre_tokenize_text(text)).toEqual(expected);
  });

  test.each([
    [{ String: "-" }, "abc", []],
    [{ Regex: "-*" }, "a-b--c", ["-", "--"]],
    [{ Regex: "" }, "a🙂b", []],
  ] as const)("keeps only nonempty matches of %j when removing gaps", (pattern, text, expected) => {
    const split = new SplitPreTokenizer({ type: "Split", pattern, behavior: "Removed", invert: true });
    expect(split.pre_tokenize_text(text)).toEqual(expected);
  });

  test("treats each unmatched run as one delimiter when inverted", () => {
    const split = new SplitPreTokenizer({ type: "Split", pattern: { Regex: "\\p{L}+" }, behavior: "MergedWithPrevious", invert: true });
    expect(split.pre_tokenize_text("!?café🙂 東京!!")).toEqual(["!?", "café🙂 ", "東京!!"]);
    expect(split.pre_tokenize_text("!🙂")).toEqual(["!🙂"]);
    expect(split.pre_tokenize_text("")).toEqual([]);
  });

  test("ignores an empty match immediately after a nonempty match", () => {
    const split = new SplitPreTokenizer({ type: "Split", pattern: { Regex: "\\s*" }, behavior: "MergedWithNext" });
    expect(split.pre_tokenize_text("a \r\nb")).toEqual(["a", " \r\nb"]);
  });

  test("preserves the 0.23.3 behavior for an empty literal", () => {
    // Python tokenizers 1.0.0 rejects empty literals, but JS already supports them.
    const split = new SplitPreTokenizer({ type: "Split", pattern: { String: "" }, behavior: "Isolated" });
    expect(split.pre_tokenize_text("a🙂b")).toEqual(["a", "🙂", "b"]);
  });

  test.each([
    ["MergedWithNext", [0, 3, 3]],
    ["removed", [0, 2, 2]], // Older JS configs also accept lowercase "removed".
  ] as const)("applies %s before BPE merges in a sequence", (behavior, expected) => {
    const tokenizer = new Tokenizer(
      {
        added_tokens: [],
        normalizer: null,
        pre_tokenizer: {
          type: "Sequence",
          pretokenizers: [{ type: "WhitespaceSplit" }, { type: "Split", pattern: { String: "-" }, behavior }],
        },
        post_processor: null,
        decoder: null,
        model: {
          type: "BPE",
          vocab: { a: 0, "-": 1, b: 2, "-b": 3, "a-b": 4 },
          merges: [
            ["-", "b"],
            ["a", "-b"],
          ],
        },
      },
      {},
    );
    expect(tokenizer.encode("a-b -b").ids).toEqual(expected);
  });
});

describe("Punctuation", () => {
  test.each([
    ["Removed", ["Hey", " ", "a", "b", " c"]],
    ["Isolated", ["Hey", "!", "!", " ", "(", "a", "-", "b", ")", ",", " c", "?"]],
    ["MergedWithPrevious", ["Hey!", "!", " (", "a-", "b)", ",", " c?"]],
    ["MergedWithNext", ["Hey", "!", "! ", "(a", "-b", ")", ", c", "?"]],
    ["Contiguous", ["Hey", "!!", " ", "(", "a", "-", "b", "),", " c", "?"]],
  ] as const)("%s", (behavior, expected) => {
    const punctuation = new PunctuationPreTokenizer({ type: "Punctuation", behavior });
    expect(punctuation.pre_tokenize_text("Hey!! (a-b), c?")).toEqual(expected);
  });

  test("isolates ASCII and Unicode punctuation by default and keeps other symbols together", () => {
    const punctuation = new PunctuationPreTokenizer({ type: "Punctuation" });
    expect(punctuation.pre_tokenize_text("a$€🙂—b？！")).toEqual(["a", "$", "€🙂", "—", "b", "？", "！"]);
  });
});
