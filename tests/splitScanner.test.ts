import { ByteLevelPreTokenizer, SplitPreTokenizer } from "../src";
import { GPT2_PATTERN, scan } from "../src/utils/split_scanner";

import type { TokenizerConfigPreTokenizerSplit } from "../src/static/tokenizer";

const CONTRACTIONS = "'s|'t|'re|'ve|'m|'ll|'d";
const DIGITS = ["\\p{N}", "\\p{N}{1,2}", "\\p{N}{1,3}", "\\p{N}+"];

const llama3 = (digits: string) => String.raw`(?i:${CONTRACTIONS})|[^\r\n\p{L}\p{N}]?\p{L}+|${digits}| ?[^\s\p{L}\p{N}]+[\r\n]*|\s*[\r\n]+|\s+(?!\S)|\s+`;
const qwen3_5 = (digits: string) => String.raw`(?i:${CONTRACTIONS})|[^\r\n\p{L}\p{N}]?[\p{L}\p{M}]+|${digits}| ?[^\s\p{L}\p{M}\p{N}]+[\r\n]*|\s*[\r\n]+|\s+(?!\S)|\s+`;
const gpt4o = (digits: string) => String.raw`[^\r\n\p{L}\p{N}]?[\p{Lu}\p{Lt}\p{Lm}\p{Lo}\p{M}]*[\p{Ll}\p{Lm}\p{Lo}\p{M}]+(?i:${CONTRACTIONS})?|[^\r\n\p{L}\p{N}]?[\p{Lu}\p{Lt}\p{Lm}\p{Lo}\p{M}]+[\p{Ll}\p{Lm}\p{Lo}\p{M}]*(?i:${CONTRACTIONS})?|${digits}| ?[^\s\p{L}\p{N}]+[\r\n/]*|\s*[\r\n]+|\s+(?!\S)|\s+`;

const PATTERNS: [string, string][] = [
  ["GPT-2", GPT2_PATTERN],
  ...DIGITS.flatMap((digits): [string, string][] => [
    [`Llama 3 with ${digits}`, llama3(digits)],
    [`Qwen 3.5 with ${digits}`, qwen3_5(digits)],
    [`GPT-4o with ${digits}`, gpt4o(digits)],
  ]),
];

const create_split = (Regex: string, behavior: TokenizerConfigPreTokenizerSplit["behavior"] = "Isolated", invert = false) => new SplitPreTokenizer({ type: "Split", pattern: { Regex }, behavior, invert });

let seed = 1;
const random = (n: number) => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return Math.floor((seed / 2 ** 32) * n);
};
// Letters of each category, marks, numbers, whitespace, punctuation, lone surrogates and contractions.
const PIECES = [..."aZéÉǅʰ中𝐀𐐨\u0301ा1٣½𝟙 \n\r\t\u0085\u00A0\u2028\uFEFF.'/_🙂", "\uD83D", "\uDE42", "'s", "'LL", "'Re", "'ve", "'ſ"];
const random_text = (max_length: number) => Array.from({ length: random(max_length + 1) }, () => PIECES[random(PIECES.length)]).join("");

/** Compares with the regex. Reports only the first difference, as comparing long arrays in full is slow. */
const expect_matches = (split: SplitPreTokenizer, text: string) => {
  const expected = text.match(split.pattern!) ?? [];
  const actual = split.pre_tokenize_text(text);
  const index = expected.findIndex((token, i) => token !== actual[i]);
  if (index >= 0) expect(actual.slice(index, index + 3)).toEqual(expected.slice(index, index + 3));
  expect(actual).toHaveLength(expected.length);
};

describe("Split scanner", () => {
  describe.each(PATTERNS)("%s", (_, regex) => {
    const split = create_split(regex);

    it("handles the pattern", () => {
      expect(scan("a b", split.pattern!)).toEqual(["a", " b"]);
    });

    it("returns the same tokens as the regex", () => {
      expect_matches(split, "");
      for (const a of PIECES) {
        for (const b of PIECES) {
          expect_matches(split, a + b);
          expect_matches(split, `${a}${a}${b}${b}${a}`);
        }
      }
      for (let i = 0; i < 3000; ++i) expect_matches(split, random_text(30));
    });
  });

  it.each([
    ["GPT-2", GPT2_PATTERN],
    ["Qwen 3.5", qwen3_5("\\p{N}")],
    ["GPT-4o", gpt4o("\\p{N}{1,3}")],
  ])("gives every character the same classes as the regex of %s", (_, regex) => {
    const split = create_split(regex);
    // The planes with assigned characters, except for a few rare ideographs.
    for (const start of [0, 0x10000, 0x20000, 0xe0000]) {
      const text = Array.from({ length: 0x10000 }, (_, i) => `a${String.fromCodePoint(start + i)}B`).join(" ");
      expect_matches(split, text);
    }
  });

  it("applies every behavior like the regex", () => {
    for (const [, regex] of PATTERNS) {
      for (const behavior of ["Isolated", "Removed", "MergedWithNext", "MergedWithPrevious", "Contiguous", undefined] as const) {
        for (const invert of [false, true]) {
          const split = create_split(regex, behavior, invert);
          // The same pattern, but not in a form that has a scanner.
          const reference = create_split(`(?:${regex})`, behavior, invert);
          expect(scan("a", reference.pattern!)).toBeUndefined();
          for (let i = 0; i < 20; ++i) {
            const text = random_text(20);
            expect(split.pre_tokenize_text(text)).toEqual(reference.pre_tokenize_text(text));
          }
        }
      }
    }
  });

  it("leaves similar patterns to the regex", () => {
    for (const regex of ["", "\\p{N}{1,3}", llama3("\\p{N}{1,4}"), llama3(""), `${llama3("\\p{N}")}|a`, GPT2_PATTERN.replace("'s|", "")]) {
      expect(scan("a", create_split(regex).pattern!)).toBeUndefined();
    }
  });

  it("stops being used when the pattern is replaced", () => {
    const split = create_split(llama3("\\p{N}"));
    expect(split.pre_tokenize_text("ab cd")).toEqual(["ab", " cd"]);
    split.pattern = /b/gu;
    expect(split.pre_tokenize_text("ab cd")).toEqual(["a", "b", " cd"]);

    const byte_level = new ByteLevelPreTokenizer({ type: "ByteLevel", add_prefix_space: false, trim_offsets: true, use_regex: true });
    expect(byte_level.pre_tokenize_text("ab cd")).toEqual(["ab", "Ġcd"]);
    byte_level.pattern = /[a-d]/gu;
    expect(byte_level.pre_tokenize_text("ab cd")).toEqual(["a", "b", "c", "d"]);
  });

  it("splits the text of a byte-level pre-tokenizer", () => {
    const byte_level = new ByteLevelPreTokenizer({ type: "ByteLevel", add_prefix_space: false, trim_offsets: true, use_regex: true });
    expect(scan("a", byte_level.pattern)).toEqual(["a"]);
    const split = create_split(GPT2_PATTERN);
    const encoder = new TextEncoder();
    const to_bytes = (token: string) => Array.from(encoder.encode(token), (byte) => byte_level.byte_encoder[byte]).join("");
    for (let i = 0; i < 500; ++i) {
      const text = random_text(30);
      expect(byte_level.pre_tokenize_text(text)).toEqual((text.match(split.pattern!) ?? []).map(to_bytes));
    }
  });
});
