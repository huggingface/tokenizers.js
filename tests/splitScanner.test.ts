import { ByteLevelPreTokenizer, SplitPreTokenizer } from "../src";
import { scan } from "../src/utils/split_scanner";

import type { TokenizerConfigPreTokenizerSplit } from "../src/static/tokenizer";

const CONTRACTIONS = "'s|'t|'re|'ve|'m|'ll|'d";
const gpt2 = String.raw`${CONTRACTIONS}| ?\p{L}+| ?\p{N}+| ?[^\s\p{L}\p{N}]+|\s+(?!\S)|\s+`;
const llama3 = (digits: string) => String.raw`(?i:${CONTRACTIONS})|[^\r\n\p{L}\p{N}]?\p{L}+|${digits}| ?[^\s\p{L}\p{N}]+[\r\n]*|\s*[\r\n]+|\s+(?!\S)|\s+`;
const qwen3_5 = (digits: string) => String.raw`(?i:${CONTRACTIONS})|[^\r\n\p{L}\p{N}]?[\p{L}\p{M}]+|${digits}| ?[^\s\p{L}\p{M}\p{N}]+[\r\n]*|\s*[\r\n]+|\s+(?!\S)|\s+`;
const gpt4o = (digits: string) => String.raw`[^\r\n\p{L}\p{N}]?[\p{Lu}\p{Lt}\p{Lm}\p{Lo}\p{M}]*[\p{Ll}\p{Lm}\p{Lo}\p{M}]+(?i:${CONTRACTIONS})?|[^\r\n\p{L}\p{N}]?[\p{Lu}\p{Lt}\p{Lm}\p{Lo}\p{M}]+[\p{Ll}\p{Lm}\p{Lo}\p{M}]*(?i:${CONTRACTIONS})?|${digits}| ?[^\s\p{L}\p{N}]+[\r\n/]*|\s*[\r\n]+|\s+(?!\S)|\s+`;

const create_split = (Regex: string, behavior: TokenizerConfigPreTokenizerSplit["behavior"] = "Isolated", invert = false) => new SplitPreTokenizer({ type: "Split", pattern: { Regex }, behavior, invert });
const create_byte_level = () => new ByteLevelPreTokenizer({ type: "ByteLevel", add_prefix_space: false, trim_offsets: true, use_regex: true });

// Letters of each category, marks, numbers, whitespace, punctuation, lone surrogates and contractions.
const PIECES = [..."aZéÉǅʰ中𝐀𐐨𠀀\u0301ा\u{E0100}1٣½𝟙 \n\r\t\u0085\u00A0\u2028\uFEFF.'/_🙂", "\uD83D", "\uDE42", "'s", "'LL", "'Re", "'ve", "'ſ"];
let seed = 1;
const random = (n: number) => {
  seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
  return Math.floor((seed / 2 ** 32) * n);
};
const random_text = () => Array.from({ length: random(30) }, () => PIECES[random(PIECES.length)]).join("");

describe("Split scanner", () => {
  describe.each([
    ["GPT-2", gpt2],
    ...["\\p{N}", "\\p{N}{1,3}"].flatMap((digits) => [
      [`Llama 3 with ${digits}`, llama3(digits)],
      [`Qwen 3.5 with ${digits}`, qwen3_5(digits)],
      [`GPT-4o with ${digits}`, gpt4o(digits)],
    ]),
  ])("%s", (_, regex) => {
    const split = create_split(regex);
    const expect_same = (text: string) => expect(split.pre_tokenize_text(text)).toEqual(text.match(split.pattern!) ?? []);

    it("has a scanner", () => {
      expect(scan("a b", split.pattern!)).toEqual(["a", " b"]);
    });

    it("returns the same tokens as the regex", () => {
      expect_same("");
      for (const a of PIECES) for (const b of PIECES) expect_same(a + b + b + a);
      for (let i = 0; i < 3000; ++i) expect_same(random_text());
    });

    it("gives every character the same category as the regex", () => {
      for (let start = 0; start < 0x20000; start += 0x100) {
        expect_same(Array.from({ length: 0x100 }, (_, i) => `a${String.fromCodePoint(start + i)}B`).join(" "));
      }
    });
  });

  it.each(["Isolated", "Removed", "MergedWithNext", "MergedWithPrevious", "Contiguous", undefined] as const)("applies the behavior %s like the regex", (behavior) => {
    for (const invert of [false, true]) {
      const split = create_split(llama3("\\p{N}"), behavior, invert);
      // The same pattern, but not in a form that has a scanner.
      const reference = create_split(`(?:${llama3("\\p{N}")})`, behavior, invert);
      expect(scan("a", reference.pattern!)).toBeUndefined();
      for (let i = 0; i < 100; ++i) {
        const text = random_text();
        expect(split.pre_tokenize_text(text)).toEqual(reference.pre_tokenize_text(text));
      }
    }
  });

  it("splits the text of a byte-level pre-tokenizer", () => {
    const byte_level = create_byte_level();
    expect(scan("a b", byte_level.pattern)).toEqual(["a", " b"]);
    expect(byte_level.pre_tokenize_text("I'll  say 12.")).toEqual(["I", "'ll", "Ġ", "Ġsay", "Ġ12", "."]);
  });

  it("follows a replaced pattern", () => {
    const split = create_split(llama3("\\p{N}"));
    split.pattern = /b/gu;
    expect(split.pre_tokenize_text("ab cd")).toEqual(["a", "b", " cd"]);

    const byte_level = create_byte_level();
    byte_level.pattern = new RegExp(byte_level.pattern, "giu");
    expect(byte_level.pre_tokenize_text("I'LL")).toEqual(["I", "'LL"]);
    byte_level.pattern = /[a-d]/gu;
    expect(byte_level.pre_tokenize_text("ab cd")).toEqual(["a", "b", "c", "d"]);
  });
});
