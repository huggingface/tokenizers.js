import fetchConfigById from "./utils/fetchConfigById";
import { AddedToken, BPE, ByteLevelDecoder, DigitsPreTokenizer, Model, NFKCNormalizer, StripAccentsNormalizer, StripNormalizer, Tokenizer, Unigram, WordPieceDecoder } from "../src";
import { UNICODE_TO_BYTES } from "../src/static/constants";
import { create_pattern, len } from "../src/utils/core";

import type { DecodeStream } from "../src";
import type Decoder from "../src/core/Decoder";
import type { TokenizerJSON } from "../src/static/tokenizer";

/** Creates a tokenizer with only the given components. */
const create_tokenizer = (components: TokenizerJSON) =>
  new Tokenizer(
    {
      version: "1.0",
      added_tokens: [],
      normalizer: null,
      pre_tokenizer: null,
      post_processor: null,
      decoder: null,
      ...components,
    },
    // Like Python, do not clean up tokenization spaces when decoding.
    { clean_up_tokenization_spaces: false },
  );

const compile_regex = (source: string): RegExp => {
  const pattern = create_pattern({ Regex: source });
  if (pattern === null) throw new Error("Expected a compiled regex");
  return pattern;
};

const expect_syntax_error = (source: string, message: RegExp): void => {
  let error: unknown;
  try {
    compile_regex(source);
  } catch (caught) {
    error = caught;
  }
  expect(error).toBeInstanceOf(SyntaxError);
  expect((error as SyntaxError).message).toMatch(message);
};

describe("len", () => {
  it.each([
    ["", 0],
    ["a\u0000中", 3],
    ["é", 1],
    ["e\u0301", 2],
    ["a🙂𐐀b", 4],
    ["\u{10000}\u{10FFFF}", 2],
    ["👩🏽‍💻", 4],
    ["\uD800", 1],
    ["\uDC00a\uD800", 3],
    ["\uD800🙂\uDC00", 3],
  ] as const)("counts code points like Python for %j", (text, expected) => {
    expect(len(text)).toBe(expected);
  });
});

describe("Edge cases", () => {
  it("preserves inherited unknown fusing for custom models", () => {
    class CustomModel extends Model {
      encode(tokens: string[]) {
        return tokens;
      }
    }
    const model = new CustomModel({ type: "Legacy", vocab: {} });
    model.tokens_to_ids = new Map([
      ["<unk>", 0],
      ["a", 1],
    ]);
    model.unk_token_id = 0;
    const tokens = ["?", "!", "a", "<unk>", "?"];
    expect(model(tokens)).toEqual(tokens);
    model.fuse_unk = true;
    expect(model(tokens)).toEqual(["?!", "a", "<unk>"]);
  });

  it.each([true, false])("excludes added BPE bytes from fallback (enabled at construction: %s)", (enabled) => {
    const tokenizer = create_tokenizer({
      model: { type: "BPE", unk_token: "<unk>", byte_fallback: enabled, ignore_merges: false, vocab: { "<unk>": 0, "<0x62>": 1 }, merges: [] },
      added_tokens: [{ id: 2, content: "<0x61>", single_word: false, lstrip: false, rstrip: false, normalized: false, special: false }],
    });
    const model = tokenizer.model as BPE;
    model.byte_fallback = true;
    expect(tokenizer.encode("b").ids).toEqual([1]);
    expect(tokenizer.encode("a").ids).toEqual([0]);
    expect(tokenizer.encode("<0x61>").ids).toEqual([2]);
  });

  it("uses the writable instance encoder for BPE byte fallback", () => {
    const model = new BPE({ type: "BPE", vocab: { "<unk>": 0, "<0x62>": 1 }, merges: [], ignore_merges: false, unk_token: "<unk>", byte_fallback: true });
    expect(model.text_encoder).toBeInstanceOf(TextEncoder);
    model.text_encoder = new (class extends TextEncoder {
      override encode() {
        return Uint8Array.of(0x62);
      }
    })();
    expect(model(["a"])).toEqual(["<0x62>"]);
  });

  it("preserves inherited fusing when a concrete model overrides encode", () => {
    class CustomBPE extends BPE {
      override encode(tokens: string[]) {
        return tokens;
      }
    }
    class CustomUnigram extends Unigram {
      override encode(tokens: string[]) {
        return tokens;
      }
    }
    const tokens = ["?", "!", "a", "<unk>", "?"];
    for (const model of [
      new CustomBPE({ type: "BPE", vocab: { "<unk>": 0, a: 1 }, merges: [], ignore_merges: false, unk_token: "<unk>", fuse_unk: true }),
      new CustomUnigram(
        {
          type: "Unigram",
          vocab: [
            ["<unk>", 0],
            ["a", -1],
          ],
          unk_id: 0,
        },
        "</s>",
      ),
    ]) {
      expect(model(tokens)).toEqual(["?!", "a", "<unk>"]);
      model.fuse_unk = false;
      expect(model(tokens)).toEqual(tokens);
    }
  });

  it("fuses custom Unigram tokenize output only within each pre-token", () => {
    class CustomUnigram extends Unigram {
      override tokenize(text: string) {
        return Array.from(text);
      }
    }
    const model = new CustomUnigram({ type: "Unigram", vocab: [["<unk>", 0]], unk_id: 0 }, "</s>");
    expect(model(["?!", "?"])).toEqual(["?!", "?"]);
    model.fuse_unk = false;
    expect(model(["?!", "?"])).toEqual(["?", "!", "?"]);
  });

  it("keeps inherited callable fusing for encode overrides that delegate", () => {
    class DelegatingBPE extends BPE {
      override encode(tokens: string[]) {
        return super.encode(tokens);
      }
    }
    class DelegatingUnigram extends Unigram {
      override encode(tokens: string[]) {
        return super.encode(tokens);
      }
    }
    const bpe = new DelegatingBPE({ type: "BPE", vocab: { "<unk>": 0 }, merges: [], ignore_merges: false, unk_token: "<unk>", fuse_unk: true });
    const unigram = new DelegatingUnigram({ type: "Unigram", vocab: [["<unk>", 0]], unk_id: 0 }, "</s>");
    expect(bpe(["?", "!"])).toEqual(["<unk>"]);
    expect(unigram(["?", "!"])).toEqual(["?!"]);
  });

  it("should not take too long", async () => {
    const modelId = "Xenova/all-MiniLM-L6-v2";
    const { tokenizerJson, tokenizerConfig } = await fetchConfigById(modelId);
    const tokenizer = new Tokenizer(tokenizerJson, tokenizerConfig);

    let text = String.prototype.repeat.call("a", 50000);
    let { ids } = tokenizer.encode(text);
    expect(ids).toEqual([101, 100, 102]);
  }, 5000); // NOTE: 5 seconds

  it("Special/added tokens with earlier partial matches", async () => {
    const modelId = "Xenova/gemini-nano";
    const { tokenizerJson, tokenizerConfig } = await fetchConfigById(modelId);
    const tokenizer = new Tokenizer(tokenizerJson, tokenizerConfig);
    {
      let { ids } = tokenizer.encode("\n", { add_special_tokens: false });
      expect(ids).toEqual([108]);
    }
    {
      let { ids } = tokenizer.encode("\n\n", { add_special_tokens: false });
      expect(ids).toEqual([109]); // Should not be [108, 108]
    }
  }, 60_000);

  it("many added tokens", async () => {
    const modelId = "onnx-community/orpheus-3b-0.1-ft-ONNX";
    const { tokenizerJson, tokenizerConfig } = await fetchConfigById(modelId);
    const tokenizer = new Tokenizer(tokenizerJson, tokenizerConfig);

    let text = "hello world!";
    let { ids } = tokenizer.encode(text);
    expect(ids).toEqual([128000, 15339, 1917, 0]);
  }, 5000); // NOTE: 5 seconds

  it("only matches unnormalized added tokens in the original text", () => {
    const tokenizer = new Tokenizer(
      {
        added_tokens: [
          { id: 2, content: "▁▁", normalized: false },
          { id: 3, content: "A B", normalized: true },
        ],
        normalizer: {
          type: "Replace",
          pattern: { String: " " },
          content: "▁",
        },
        pre_tokenizer: null,
        post_processor: null,
        decoder: null,
        model: {
          type: "BPE",
          vocab: { "[UNK]": 0, "▁": 1 },
          merges: [],
          unk_token: "[UNK]",
        },
      },
      {},
    );

    expect(tokenizer.encode("▁▁").ids).toEqual([2]);
    expect(tokenizer.encode("A▁B").ids).toEqual([3]);
    expect(tokenizer.encode("  ").ids).toEqual([1, 1]);
  });

  it("can be imported without a global TextEncoder", async () => {
    // Some runtimes (e.g., older React Native/Hermes) have no TextEncoder, so it
    // must only be needed once a tokenizer actually uses byte fallback.
    const { TextEncoder } = globalThis;
    Reflect.deleteProperty(globalThis, "TextEncoder");
    try {
      import.meta.jest.resetModules();
      await expect(import("../src")).resolves.toHaveProperty("Tokenizer");
    } finally {
      globalThis.TextEncoder = TextEncoder;
    }
  });

  // Expected values were generated with Python `tokenizers` 0.23.3 and 1.0.0-rc.5, which agree.
  it.each([
    ["€£ £€", [0, 0]],
    ["a €£ a", [1, 0, 1]],
  ])("fuses unknown BPE tokens only within a pre-token: %j", (text, expected) => {
    const tokenizer = create_tokenizer({
      pre_tokenizer: { type: "WhitespaceSplit" },
      model: { type: "BPE", dropout: null, unk_token: "<unk>", end_of_word_suffix: null, fuse_unk: true, byte_fallback: false, ignore_merges: false, vocab: { "<unk>": 0, a: 1 }, merges: [] },
    });
    expect(tokenizer.encode(text).ids).toEqual(expected);
  });

  it.each([
    [true, [1, 0]],
    [false, [1, 0, 0]],
  ] as const)("emits available BPE bytes before pending unknowns (fuse_unk: %s)", (fuse_unk, expected) => {
    const tokenizer = create_tokenizer({
      model: { type: "BPE", dropout: null, unk_token: "<unk>", end_of_word_suffix: null, fuse_unk, byte_fallback: true, ignore_merges: false, vocab: { "<unk>": 0, "<0x61>": 1, b: 2 }, merges: [] },
    });
    expect(tokenizer.encode("?a?").ids).toEqual(expected);
    expect(tokenizer.encode("?ab?").ids).toEqual([1, 0, 2, 0]);
  });

  it.each([
    [["<0x78>", "<0xAG>", "<0x78>"], "x<0xAG>x"],
    [["<0x78>", "<0x+1>", "<0x78>"], "x\u0001x"],
    // Like Rust, emit one U+FFFD per byte token when a byte run is not valid UTF-8.
    [["<0x78>", "<0x78>", "<0xE2>"], "���"],
    [["<0xE2>", "<0x82>", "x"], "��x"],
    [["<0xE2>", "<0x82>", "<0xAC>"], "€"],
    // Like Rust, keep a leading byte order mark.
    [["<0xEF>", "<0xBB>", "<0xBF>", "x"], "﻿x"],
  ])("decodes byte tokens %j with the ByteFallback decoder", (tokens, expected) => {
    const tokenizer = create_tokenizer({
      decoder: { type: "ByteFallback" },
      model: {
        type: "Unigram",
        unk_id: 0,
        byte_fallback: true,
        vocab: [
          ["<unk>", 0],
          ["x", -1],
          ["<0x78>", -10],
          ["<0xE2>", -10],
          ["<0x82>", -10],
          ["<0xAC>", -10],
          ["<0xEF>", -10],
          ["<0xBB>", -10],
          ["<0xBF>", -10],
          ["<0xAG>", -10],
          ["<0x+1>", -10],
        ],
      },
    });
    const ids = tokens.map((token) => tokenizer.model.tokens_to_ids.get(token));
    expect(tokenizer.decode(ids)).toEqual(expected);
  });

  it("does not prepend to text that normalizes to an empty string", async () => {
    // Normalizer: Sequence[Replace, Precompiled, Prepend("▁"), Replace]. The precompiled
    // charsmap deletes control characters, so Prepend receives an empty string and, like
    // Rust tokenizers, must leave it empty. Expected values are from Python tokenizers.
    const modelId = "ibm-granite/granite-speech-5.0-470m-turboctc-nc";
    const { tokenizerJson, tokenizerConfig } = await fetchConfigById(modelId);
    const tokenizer = new Tokenizer(tokenizerJson, tokenizerConfig);

    expect(tokenizer.tokenize("\u0001")).toEqual([]);
    expect(tokenizer.encode("\u0001").ids).toEqual([]);
    expect(tokenizer.tokenize("a\u0001")).toEqual(["▁a"]);
    expect(tokenizer.encode("a\u0001").ids).toEqual([513]);
  }, 60_000);

  it.each([
    ["*", []],
    ["a", [1, 2]],
  ])("does not prepend to text that normalizes to an empty string: %j", (text, expected) => {
    const tokenizer = create_tokenizer({
      normalizer: {
        type: "Sequence",
        normalizers: [
          { type: "Replace", pattern: { Regex: "[^a ]" }, content: "" },
          { type: "Prepend", prepend: "▁" },
        ],
      },
      model: {
        type: "Unigram",
        unk_id: 0,
        vocab: [
          ["<unk>", 0],
          ["▁", -1],
          ["a", -1],
        ],
      },
    });
    expect(tokenizer.encode(text).ids).toEqual(expected);
  });

  it("normalizes Python-oriented regex for JS", () => {
    const quotePattern = compile_regex("['\\\\\"]");
    expect(quotePattern.test('"')).toBe(true);
    quotePattern.lastIndex = 0;
    expect(quotePattern.test("'")).toBe(true);
    quotePattern.lastIndex = 0;
    expect(quotePattern.test("\\")).toBe(true);

    const wordPattern = compile_regex("\\w+");
    expect(wordPattern.test("abc")).toBe(true);
    wordPattern.lastIndex = 0;
    expect(wordPattern.test("שלום")).toBe(true);
  });

  it("retries short script properties independently of engine error wording", () => {
    const NativeRegExp = globalThis.RegExp;
    class AlternatePropertyErrorRegExp extends NativeRegExp {
      constructor(pattern?: string | RegExp, flags?: string) {
        try {
          super(pattern, flags);
        } catch (error) {
          if (error instanceof SyntaxError && /invalid property name/i.test(error.message)) {
            throw new SyntaxError("Invalid regular expression: invalid property expression");
          }
          throw error;
        }
      }
    }

    globalThis.RegExp = AlternatePropertyErrorRegExp as RegExpConstructor;
    try {
      const inlineCaseFold = compile_regex("(?i:[A-Z&&[^\\p{Han}]])+");
      expect("abc ABC 汉𠀀".match(inlineCaseFold)).toEqual(["abc", "ABC"]);
      expect_syntax_error("\\p{Han}(", /invalid property expression/i);
    } finally {
      globalThis.RegExp = NativeRegExp;
    }
  });

  it("does not rewrite escaped property-like literals during script fallback", () => {
    const pattern = compile_regex(String.raw`\p{Han}[\\p{Han}]`);
    const propertyAfterLiteralBackslash = compile_regex(String.raw`\\\p{Han}`);

    const matches = (input: string) => {
      pattern.lastIndex = 0;
      return pattern.test(input);
    };
    expect(matches("汉p")).toBe(true);
    expect(matches("汉\\")).toBe(true);
    expect(matches("汉S")).toBe(false);
    expect(matches("汉字")).toBe(false);
    expect("\\汉".match(propertyAfterLiteralBackslash)).toEqual(["\\汉"]);
    expect("汉".match(propertyAfterLiteralBackslash)).toBeNull();
  });

  it("rewrites \\W inside positive character classes with Unicode semantics", () => {
    const pattern = compile_regex("[\\W]");
    expect(pattern.test("!")).toBe(true);
    pattern.lastIndex = 0;
    expect(pattern.test("ש")).toBe(false);

    const mixed = compile_regex("[\\W_]");
    expect(mixed.test("_")).toBe(true);
    mixed.lastIndex = 0;
    expect(mixed.test("ש")).toBe(false);
  });

  it("tracks character classes across escaped brackets", () => {
    const escapedOpen = compile_regex("\\[\\w+");
    expect(escapedOpen.test("[שלום")).toBe(true);

    const escapedCloseInClass = compile_regex("[\\]\\w]");
    expect(escapedCloseInClass.test("]")).toBe(true);
    escapedCloseInClass.lastIndex = 0;
    expect(escapedCloseInClass.test("ש")).toBe(true);
  });

  it("preserves escaped quantifier literals", () => {
    expect("++".match(compile_regex("\\++"))).toEqual(["++"]);
  });

  it("treats astral literals as single atoms during stacked quantifier rewriting", () => {
    for (const source of ["😀{2}+", "\\😀{2}+"]) {
      const pattern = compile_regex(source);
      for (const input of ["😀😀", "😀😀😀😀"]) {
        pattern.lastIndex = 0;
        expect(input.match(pattern)).toEqual([input]);
      }
      for (const input of ["😀", "😀😀😀"]) {
        pattern.lastIndex = 0;
        expect(input.match(pattern)).not.toEqual([input]);
      }
    }
  });

  it("translates Kimi-shaped character-class intersections", () => {
    const pattern = compile_regex("[\\p{L}\\p{M}&&[^\\p{Han}]]+");
    expect("Aé\u0301汉B字 שלום".match(pattern)).toEqual(["Aé\u0301", "B", "שלום"]);
  });

  it("restores ASCII case-folding state after a scoped group", () => {
    const pattern = compile_regex("^(?i:a)b$");
    expect(pattern.test("Ab")).toBe(true);
    pattern.lastIndex = 0;
    expect(pattern.test("AB")).toBe(false);
  });

  it.each([
    {
      name: "adjacent ordinary classes outside the quantified atom",
      source: "[a-z&&[def]]+[0-9]+[A-Z]",
      input: "def12Z abc12Z",
      expected: ["def12Z"],
    },
    {
      name: "an unbracketed right-hand union",
      source: "[a-z&&def]+",
      input: "abc def xyz",
      expected: ["def"],
    },
    {
      name: "outer negation of the completed intersection",
      source: "[^a-z&&[^m-p]]+",
      input: "ABC abc mnop 123",
      expected: ["ABC ", " mnop 123"],
    },
    {
      name: "a direct Unicode-property complement",
      source: "[^\\P{Alphabetic}&&[!]]+",
      input: "a!1 ש",
      expected: ["a", "1 ש"],
    },
    {
      name: "a lifted shorthand complement in a nested class",
      source: "[^!&&[\\W]]+",
      input: "a!1 ש",
      expected: ["a", "1 ש"],
    },
    {
      name: "recursive intersections",
      source: "[a-z&&[d-z&&[^x]]]+",
      input: "abc def xyz",
      expected: ["def", "yz"],
    },
  ])("composes intersections with $name", ({ source, input, expected }) => {
    expect(input.match(compile_regex(source))).toEqual(expected);
  });

  it.each([
    {
      name: "escaped brackets",
      source: "[\\[\\]a-z&&[^\\[\\]]]+",
      input: "[abc][]",
      expected: ["abc"],
    },
    {
      name: "an escaped syntax character as a range start",
      source: "[\\[-a]+",
      input: "Z[\\]^_`ab",
      expected: ["[\\]^_`a"],
    },
    {
      name: "raw literal ampersands",
      source: "[a&]+",
      input: "a&&b",
      expected: ["a&&"],
    },
    {
      name: "escaped literal ampersands",
      source: "[\\&\\&]+",
      input: "a&&b",
      expected: ["&&"],
    },
    {
      name: "negated POSIX operands",
      source: "[[:^alpha:]&&[^!]]+",
      input: "a 1!?ש",
      expected: [" 1", "?"],
    },
    {
      name: "terminal hyphens",
      source: "[[:alpha:]-&&[-def]]+",
      input: "-defx A-",
      expected: ["-def", "-"],
    },
    {
      name: "initial closing brackets",
      source: "[]a-z&&[]a]]+",
      input: "]abc",
      expected: ["]a"],
    },
    {
      name: "POSIX-like ordinary nested class syntax",
      source: "[[:a-b:]]+",
      input: "a:b-c",
      expected: ["a:b"],
    },
    {
      name: "an escaped astral range endpoint",
      source: "[😀-\\😁-\\p{Nd}]+",
      input: "😀😁-5😂!",
      expected: ["😀😁-5"],
    },
  ])("matches Oniguruma semantics for $name", ({ source, input, expected }) => {
    expect(input.match(compile_regex(source))).toEqual(expected);
  });

  it.each([
    {
      shorthand: "\\W",
      source: "[\\W&&[^!]]+",
      input: "!? ש_a",
      expected: ["? "],
    },
    {
      shorthand: "\\H",
      source: "[\\H&&[^z]]+",
      input: "g-z Z!",
      expected: ["g-", " Z!"],
    },
  ])("retains lifted $shorthand inside intersections", ({ source, input, expected }) => {
    expect(input.match(compile_regex(source))).toEqual(expected);
  });

  it.each([
    {
      name: "an empty right-hand intersection operand",
      source: "[a-z&&]",
      message: /intersection/i,
    },
    {
      name: "an empty left-hand intersection operand",
      source: "[&&[a-z]]",
      message: /intersection/i,
    },
    {
      name: "an unterminated outer character class",
      source: "[a-z&&[def]",
      message: /character class|intersection/i,
    },
    {
      name: "a POSIX collating expression",
      source: "[[.a.]&&[a]]",
      message: /POSIX|intersection/i,
    },
    {
      name: "a nested class as a range start",
      source: "[a-z&&[d-f]-x]",
      message: /range|intersection/i,
    },
    {
      name: "a POSIX class as a range start",
      source: "[[:alpha:]-z]",
      message: /range/i,
    },
    {
      name: "a Unicode property as a range endpoint",
      source: "[a-z&&[x-\\p{L}]]+",
      message: /range|intersection/i,
    },
    {
      name: "a nested class as a range endpoint",
      source: "[a-z&&[x-[def]]]+",
      message: /range|intersection/i,
    },
    {
      name: "a descending range under case folding",
      source: "(?i:[_-A]+)",
      message: /range/i,
    },
    {
      name: "a negated POSIX lowercase class under case folding",
      source: "(?i:[[:^lower:]]+)",
      message: /POSIX|case-insensitive/i,
    },
    {
      name: "outer negation over a nested property complement",
      source: "[^[^\\p{L}]&&[a]]",
      message: /outer-negated/i,
    },
    {
      name: "outer negation over a nested POSIX complement",
      source: "[^[^[:alpha:]]&&[a]]",
      message: /outer-negated/i,
    },
    {
      name: "outer negation over a nested shorthand complement",
      source: "[^[^\\W]&&[a]]",
      message: /outer-negated/i,
    },
    {
      name: "an inherited-object POSIX name",
      source: "[a-z&&[[:constructor:]]]",
      message: /POSIX/i,
    },
    {
      name: "a wrongly cased POSIX name",
      source: "[a-z&&[[:Alpha:]]]",
      message: /POSIX/i,
    },
    {
      name: "a missing negated POSIX name",
      source: "[a-z&&[[:^:]]]",
      message: /POSIX/i,
    },
  ])("rejects $name", ({ source, message }) => {
    expect_syntax_error(source, message);
  });

  it("enforces the character-class nesting limit", () => {
    const supportedNesting = `${"[".repeat(256)}a${"]".repeat(256)}`;
    expect(compile_regex(supportedNesting).test("a")).toBe(true);

    const excessiveNesting = `${"[".repeat(257)}a${"]".repeat(257)}`;
    expect_syntax_error(excessiveNesting, /maximum character-class nesting depth of 256/i);
  });

  it.each([
    [{}, ["play", "##ing", "!"], "playing!"],
    [{ cleanup: false }, ["play", "##ing", "!"], "playing !"],
    [{ prefix: "" }, ["play", "ing"], "playing"],
  ] as const)("uses WordPiece defaults only for omitted options in %j", (options, tokens, expected) => {
    const decoder = new WordPieceDecoder({ type: "WordPiece", ...options });
    expect(decoder.decode([...tokens])).toBe(expected);
  });

  it("applies WordPiece cleanup within each token and keeps global cleanup independent", () => {
    const tokenizer = create_tokenizer({
      model: { type: "WordPiece", vocab: { I: 0, "do not": 1, do: 2, not: 3 } },
      decoder: { type: "WordPiece", prefix: "##", cleanup: true },
    });
    expect(tokenizer.decode([0, 1])).toBe("I don't");
    expect(tokenizer.decode([0, 2, 3], { clean_up_tokenization_spaces: true })).toBe("I do not");
    const stream = tokenizer.decode_stream()!;
    expect(stream.step(0) + stream.step(1) + stream.finish()).toBe("I don't");
  });

  it("applies native NFKC to modifier letters like tokenizers 1.0", () => {
    const nfkc = new NFKCNormalizer({ type: "NFKC" });
    expect(nfkc.normalize("\ua7f2\ua7f3")).toBe("CF");
  });

  it("uses Unicode 9 combining marks for StripAccents", () => {
    const strip = new StripAccentsNormalizer({ type: "StripAccents" });
    expect(strip.normalize("a\u0897\u07fd\u{1e4ec}b")).toBe("a\u0897\u07fd\u{1e4ec}b");
    expect(strip.normalize("a\u1cf2\u1cf3b")).toBe("ab");
    expect(strip.normalize("café\u0301\u093e\u20dd\u{1d165}")).toBe("café");
  });

  it("strips Unicode White_Space like Rust tokenizers in the Strip normalizer", async () => {
    // Normalizer: Sequence[Strip(both), Precompiled, Replace]. Rust strips U+0085 (NEXT LINE)
    // and keeps U+FEFF (BOM), which `String.prototype.trim()` does the other way around.
    // Expected values are from Python tokenizers.
    const modelId = "mixedbread-ai/mxbai-rerank-xsmall-v1";
    const { tokenizerJson, tokenizerConfig } = await fetchConfigById(modelId);
    const tokenizer = new Tokenizer(tokenizerJson, tokenizerConfig);

    expect(tokenizer.tokenize("\u0085hello\u0085")).toEqual(["▁hello"]);
    expect(tokenizer.encode("\u0085hello\u0085").ids).toEqual([1, 12018, 2]);
    expect(tokenizer.tokenize("\ufeffhello\ufeff")).toEqual(["▁hello", "▁"]);
    expect(tokenizer.encode("\ufeffhello\ufeff").ids).toEqual([1, 12018, 507, 2]);
    expect(tokenizer.tokenize("\u3000hello\u2003")).toEqual(["▁hello"]);
  }, 60_000);

  it.each([
    [true, false, "\u0085 a\ufeff \u0085", "a\ufeff \u0085"],
    [false, true, "\u0085 a\ufeff \u0085", "\u0085 a\ufeff"],
    [true, true, "\u0085 a\ufeff \u0085", "a\ufeff"],
    [true, true, "\ufeff a \ufeff", "\ufeff a \ufeff"],
  ])("Strip(strip_left=%s, strip_right=%s) matches Python tokenizers for %j", (strip_left, strip_right, text, expected) => {
    const normalizer = new StripNormalizer({ type: "Strip", strip_left, strip_right } as any);
    expect(normalizer.normalize(text)).toEqual(expected);
  });
});

// Expected splits match Python `tokenizers` 0.23.3 and 1.0.0.
describe("DigitsPreTokenizer", () => {
  const cases: [text: string, grouped: string[], individual: string[]][] = [
    ["١٢٣", ["١٢٣"], ["١", "٢", "٣"]],
    ["a²b①", ["a", "²", "b", "①"], ["a", "²", "b", "①"]],
    ["½¼", ["½¼"], ["½", "¼"]],
    ["Ⅷ VIII", ["Ⅷ", " VIII"], ["Ⅷ", " VIII"]],
    ["١٢ 12", ["١٢", " ", "12"], ["١", "٢", " ", "1", "2"]],
    ["a1٢Ⅷ½b", ["a", "1٢Ⅷ½", "b"], ["a", "1", "٢", "Ⅷ", "½", "b"]],
    ["𝟏𝟐", ["𝟏𝟐"], ["𝟏", "𝟐"]],
    // These ideographs have numeric values but belong to the Letter category.
    ["a一二b", ["a一二b"], ["a一二b"]],
    ["a ²", ["a ", "²"], ["a ", "²"]],
    ["", [], []],
  ];

  describe.each([false, true])("individual_digits: %s", (individual_digits) => {
    const digits = new DigitsPreTokenizer({ type: "Digits", individual_digits });
    it.each(cases)("splits %j", (text, grouped, individual) => {
      expect(digits.pre_tokenize_text(text)).toEqual(individual_digits ? individual : grouped);
    });
  });

  it("groups consecutive numbers by default", () => {
    const digits = new DigitsPreTokenizer({ type: "Digits" });
    expect(digits.pre_tokenize_text("a1٢Ⅷ½b")).toEqual(["a", "1٢Ⅷ½", "b"]);
  });
});

describe("decode_stream", () => {
  async function load(model: string) {
    const { tokenizerJson, tokenizerConfig } = await fetchConfigById(model);
    return new Tokenizer(tokenizerJson, tokenizerConfig);
  }

  let gpt2: Tokenizer;
  let bert: Tokenizer;
  beforeAll(async () => {
    [gpt2, bert] = await Promise.all([load("openai-community/gpt2"), load("google-bert/bert-base-cased")]);
  });

  const cleanup = { clean_up_tokenization_spaces: true };
  const noCleanup = { clean_up_tokenization_spaces: false };
  const smallTokenizer: TokenizerJSON = {
    model: { type: "WordPiece", vocab: { a: 0, b: 1 } },
    decoder: null,
    added_tokens: [],
    normalizer: null,
    pre_tokenizer: null,
    post_processor: null,
  };

  test("declines a tokenizer subclass that overrides decode", () => {
    class UppercaseTokenizer extends Tokenizer {
      override decode(...args: Parameters<Tokenizer["decode"]>) {
        return super.decode(...args).toUpperCase();
      }
    }
    const tokenizer = new UppercaseTokenizer(smallTokenizer, noCleanup);
    expect(tokenizer.decode([0])).toBe("A");
    expect(tokenizer.decode_stream()).toBeNull();
  });

  test("declines a tokenizer instance that overrides decode", () => {
    const tokenizer = new Tokenizer(smallTokenizer, noCleanup);
    const decode = tokenizer.decode.bind(tokenizer);
    tokenizer.decode = (...args) => decode(...args).toUpperCase();
    expect(tokenizer.decode([0])).toBe("A");
    expect(tokenizer.decode_stream()).toBeNull();
  });

  test("streams when a tokenizer subclass inherits decode", () => {
    class InheritedTokenizer extends Tokenizer {}
    const tokenizer = new InheritedTokenizer({ ...smallTokenizer, decoder: { type: "Fuse" } }, noCleanup);
    const stream = tokenizer.decode_stream()!;
    expect(stream.step(0) + stream.finish()).toBe("a");
  });

  test("drops missing IDs when joining tokens without a decoder", () => {
    const tokenizer = new Tokenizer(smallTokenizer, noCleanup);
    expect(tokenizer.decode([0, 99, 1])).toBe("a b");
    const stream = tokenizer.decode_stream()!;
    expect(stream.step(0)).toBe("a");
    expect(stream.step(99)).toBe("");
    expect(stream.step(1) + stream.finish()).toBe(" b");
  });

  test("CTC drops missing IDs before grouping, while a real blank separates repeats", () => {
    const decoder = { type: "CTC", pad_token: "[PAD]", cleanup: false };
    const tokenizer = new Tokenizer({ ...smallTokenizer, decoder }, noCleanup);
    expect(tokenizer.decode([0, 99, 0])).toBe("a");
    expect(tokenizer.decode_stream()).toBeNull();

    const withBlank = new Tokenizer({ ...smallTokenizer, decoder, model: { type: "WordPiece", vocab: { a: 0, b: 1, "[PAD]": 2 } } }, noCleanup);
    expect(withBlank.decode([0, 2, 0])).toBe("aa");
  });

  test("cleanup keeps a pending space across a skipped special token", () => {
    const tokenizer = new Tokenizer(
      {
        ...smallTokenizer,
        model: { type: "WordPiece", vocab: { a: 0, " ": 1, ".": 2 } },
        decoder: { type: "Fuse" },
        added_tokens: [{ id: 3, content: "[PAD]", special: true }],
      },
      {},
    );
    const options = { ...cleanup, skip_special_tokens: true };
    const stream = tokenizer.decode_stream(options)!;
    expect(stream.step(0)).toBe("a");
    expect(stream.step(1)).toBe("");
    expect(stream.step(3)).toBe("");
    expect(stream.finish()).toBe(" ");

    const punctuated = tokenizer.decode_stream(options)!;
    expect(punctuated.step(0)).toBe("a");
    expect(punctuated.step(1)).toBe("");
    expect(punctuated.step(3)).toBe("");
    expect(punctuated.step(2) + punctuated.finish()).toBe(".");
  });

  function positional_tokenizer(type: "WordPiece" | "Metaspace", unk_token?: string) {
    const vocab = { "[UNK]": 0, "##x": 1, "▁x": 2, "": 3, "▁": 4 };
    return new Tokenizer(
      {
        model: { type: "WordPiece", vocab, unk_token },
        decoder: { type, prefix: "##", replacement: "▁" },
        added_tokens: [{ id: 0, content: "[UNK]", special: true }],
        normalizer: null,
        pre_tokenizer: null,
        post_processor: null,
      },
      {},
    );
  }

  test.each(["WordPiece", "Metaspace"] as const)("%s position follows retained tokens independently in each stream", (type) => {
    const tokenizer = positional_tokenizer(type);
    const options = { skip_special_tokens: true, clean_up_tokenization_spaces: false };
    const first = tokenizer.decode_stream(options)!;
    const second = tokenizer.decode_stream(options)!;
    const wordPiece = type === "WordPiece";
    const id = wordPiece ? 1 : 2;
    const continuation = wordPiece ? "x" : " x";
    expect(first.step([0, 0])).toBe("");
    expect(second.step([0, 0])).toBe("");
    expect(first.step([id])).toBe(wordPiece ? "##x" : "x");
    // A retained token can advance position without contributing any text.
    expect(second.step(wordPiece ? 3 : 4)).toBe("");
    expect(first.step([id])).toBe(continuation);
    expect(second.step([id])).toBe(continuation);
    expect(first.finish()).toBe("");
    expect(second.finish()).toBe("");
  });

  test.each([
    [undefined, false, "##xx", ""],
    [undefined, true, "##xx", ""],
    ["[UNK]", false, "##x [UNK]x", "[UNK] [UNK]"],
    ["[UNK]", true, "##xx", ""],
  ] as const)("missing IDs with unknown token %s and skip_special_tokens=%s", (unknown, skip_special_tokens, mixed, allMissing) => {
    const tokenizer = positional_tokenizer("WordPiece", unknown);
    const options = { skip_special_tokens };
    for (const [ids, expected] of [
      [[1, 99, 1], mixed],
      [[98, 99], allMissing],
    ] as const) {
      const decoded = tokenizer.decode([...ids], options);
      expect(decoded).toBe(expected);
      const stream = tokenizer.decode_stream(options)!;
      expect(stream.step(ids) + stream.finish()).toBe(decoded);
    }
  });

  test("holds back a UTF-8 character until its last byte", async () => {
    // Orpheus uses the Llama 3 vocabulary from the Rust decode_stream regression.
    const tokenizer = await load("onnx-community/orpheus-3b-0.1-ft-ONNX");
    const stream = tokenizer.decode_stream({ clean_up_tokenization_spaces: false });
    expect(stream).not.toBeNull();
    expect(stream.step(80690)).toBe("");
    expect(stream.step(98)).toBe("삥");
    expect(stream.step(167)).toBe("");
    expect(stream.step(121)).toBe("");
    expect(stream.step(243)).toBe("뽕");
    expect(stream.step([102457, 113])).toBe("빵");
    expect(stream.finish()).toBe("");
  });

  test("does not commit either removable space in the GPT-2 regression", () => {
    const ids = [1544, 220, 705, 264, 783];
    const stream = gpt2.decode_stream(cleanup)!;
    let text = ids
      .slice(0, 3)
      .map((id) => stream.step(id))
      .join("");
    expect(text).toBe("He");
    text += stream.step(ids.slice(3)) + stream.finish();
    expect(text).toBe(gpt2.decode(ids, cleanup));
    expect(text).toBe("He's now");
  });

  test.each(["He  ' s now", "ca n ' t", "word ' .", "word ' ", "a  ' ve"])("ordered cleanup across every split: %s", (raw) => {
    // One ID per ASCII character so even splits inside a contraction are tested.
    const ids = [...raw].flatMap((c) => gpt2.encode(c).ids);
    for (let split = 1; split <= ids.length; ++split) {
      const prefix = ids.slice(0, split);
      const stream = gpt2.decode_stream(cleanup)!;
      let text = stream.step(prefix);
      expect(gpt2.decode(prefix, cleanup).startsWith(text)).toBe(true);
      for (const id of ids.slice(split)) text += stream.step(BigInt(id));
      expect(text + stream.finish()).toBe(gpt2.decode(ids, cleanup));
    }
  });

  test("BERT cleanup emits only stable prefixes of a contraction", () => {
    const ids = bert.encode("I don't know", { add_special_tokens: false }).ids;
    const expected = bert.decode(ids, cleanup);
    expect(expected).toBe("I don't know");
    const stream = bert.decode_stream(cleanup)!;
    let text = "";
    for (const id of ids) {
      text += stream.step(id);
      expect(expected.startsWith(text)).toBe(true);
    }
    expect(text.length).toBeGreaterThan(0);
    expect(text + stream.finish()).toBe(expected);
  });

  test("filtered PADs preserve WordPiece position", () => {
    const options = { skip_special_tokens: true };
    const ids = ["hello", ...Array(8).fill("[PAD]"), "world"].map((t) => bert.token_to_id(t)!);
    for (const batches of [ids.map((id) => [id]), [ids.slice(0, -1), ids.slice(-1)]]) {
      const stream = bert.decode_stream(options)!;
      const text = batches.map((batch) => stream.step(batch)).join("") + stream.finish();
      expect(text).toBe(bert.decode(ids, options));
      expect(text).toBe("hello world");
    }
  });

  test("split UTF-8 is flushed only when resolved or finished", () => {
    const ids = gpt2.encode("😀").ids;
    expect(ids.length).toBeGreaterThan(1);
    for (const batches of [ids.map((id) => [id]), [ids]]) {
      const stream = gpt2.decode_stream()!;
      const chunks = batches.map((batch) => stream.step(batch));
      expect(chunks.join("")).not.toContain("�");
      expect(chunks.join("") + stream.finish()).toBe(gpt2.decode(ids));
    }
    const stream = gpt2.decode_stream()!;
    expect(stream.step(ids[0])).toBe("");
    expect(stream.finish()).toBe(gpt2.decode(ids.slice(0, 1)));
    expect(() => stream.step(ids)).toThrow(/closed/);
  });

  test.each(["ordinary English", "invalid bytes"])("%s makes progress with linear decoder input", (fixture) => {
    const english = fixture === "ordinary English";
    const ids = english ? gpt2.encode("The quick brown fox jumps over the lazy dog. ".repeat(100)).ids : Array<number>(512).fill(gpt2.token_to_id("ÿ")!);
    const expected = gpt2.decode(ids);
    const stream = gpt2.decode_stream()!;
    const decoder = gpt2.decoder as ByteLevelDecoder;
    // ByteLevel maps each character it visits to a byte once. Counting them
    // verifies that it does not replay past tokens.
    const { byte_decoder } = decoder;
    let processed = 0;
    decoder.byte_decoder = new Proxy(byte_decoder, {
      get(target, char: string) {
        ++processed;
        return target[char];
      },
    });
    try {
      let text = stream.step(ids[0]);
      expect(text).toBe(english ? "The" : "�");
      for (const id of ids.slice(1)) text += stream.step(id);
      expect(text + stream.finish()).toBe(expected);
      expect(processed).toBe(ids.map((id) => gpt2.id_to_token(id)).join("").length);
    } finally {
      decoder.byte_decoder = byte_decoder;
    }
  });

  test("added tokens flush incomplete bytes only in their own stream", () => {
    const emoji = gpt2.encode("😀").ids;
    const interrupted = [emoji[0], gpt2.token_to_id("<|endoftext|>")!, ...emoji.slice(1)];
    const first = gpt2.decode_stream()!;
    const second = gpt2.decode_stream()!;
    expect(first.step(emoji[0])).toBe("");
    expect(second.step(interrupted[0])).toBe("");
    expect(second.step(interrupted.slice(1)) + second.finish()).toBe(gpt2.decode(interrupted));
    expect(first.step(emoji.slice(1)) + first.finish()).toBe(gpt2.decode(emoji));
  });

  describe("thousands of added tokens", () => {
    // With the byte alphabet as the vocabulary, the ID of a byte is its value.
    const vocab = Object.fromEntries(Object.entries(UNICODE_TO_BYTES).map(([char, byte]) => [char, Number(byte)]));
    const bytes = (text: string) => [...new TextEncoder().encode(text)];
    // "é" and "Ġ" are also in the byte alphabet, where "Ġ" is a space. They
    // survive only if the decoder treats the added token as literal text.
    const added_tokens = Array.from({ length: 3000 }, (_, i) => ({ id: 256 + i, content: `<|éĠ世${i}|>`, special: i % 3 !== 0 }));
    const tokenizer = create_tokenizer({ model: { type: "BPE", vocab, merges: [] }, decoder: { type: "ByteLevel" }, added_tokens } as unknown as TokenizerJSON);

    test.each([false, true])("decode and decode_stream with skip_special_tokens=%s", (skip_special_tokens) => {
      const emoji = bytes("😀");
      const ids: number[] = [];
      let expected = "";
      for (const { id, content, special } of added_tokens) {
        // Put each added token between whole characters, then inside one.
        ids.push(...bytes("né 世界"), id, ...emoji.slice(0, 2), id, ...emoji.slice(2));
        // A skipped token leaves the bytes around it adjacent.
        expected += skip_special_tokens && special ? "né 世界😀" : `né 世界${content}\uFFFD${content}\uFFFD\uFFFD`;
      }

      const options = { skip_special_tokens };
      expect(tokenizer.decode(ids, options)).toBe(expected);
      for (const size of [1, 7]) {
        const stream = tokenizer.decode_stream(options)!;
        let text = "";
        for (let i = 0; i < ids.length; i += size) text += stream.step(ids.slice(i, i + size));
        expect(text + stream.finish()).toBe(expected);
      }
    });
  });

  describe("ByteLevel follows changes to added_tokens", () => {
    const added = (content: string) => new AddedToken({ id: 0, content });
    const tokens = ["Ġa", "Ġb", "Ġc"];
    const vocab = Object.fromEntries(tokens.map((token, id) => [token, id]));
    // "Ġ" is a space in the byte alphabet, so only added tokens keep it.
    const create = () => {
      const tokenizer = create_tokenizer({ model: { type: "BPE", vocab, merges: [] }, decoder: { type: "ByteLevel" }, added_tokens: [] } as unknown as TokenizerJSON);
      tokenizer.decoder!.added_tokens = [added("Ġa"), added("Ġb")];
      return tokenizer;
    };
    const stream_all = (stream: DecodeStream) => tokens.map((_, id) => stream.step(id)).join("");

    const resized: [string, (decoder: Decoder) => void, string][] = [
      ["push", (decoder) => decoder.added_tokens.push(added("Ġc")), "ĠaĠbĠc"],
      ["pop", (decoder) => decoder.added_tokens.pop(), "Ġa b c"],
      ["splice", (decoder) => decoder.added_tokens.splice(0, 1), " aĠb c"],
      ["clearing the array", (decoder) => (decoder.added_tokens.length = 0), " a b c"],
      ["assigning a new array", (decoder) => (decoder.added_tokens = [added("Ġb"), added("Ġc")]), " aĠbĠc"],
    ];
    const edited: typeof resized = [
      ["delete", (decoder) => delete decoder.added_tokens[0], " aĠb c"],
      ["replacing an entry", (decoder) => (decoder.added_tokens[0] = added("Ġc")), " aĠbĠc"],
      ["editing the content of an entry", (decoder) => (decoder.added_tokens[1].content = "Ġc"), "Ġa bĠc"],
    ];

    test("push on a new decoder", () => {
      const decoder = new ByteLevelDecoder({ type: "ByteLevel" } as ConstructorParameters<typeof ByteLevelDecoder>[0]);
      decoder.added_tokens.push(added("Ġa"));
      expect(decoder(["Ġa"])).toBe("Ġa");
    });

    test.each([...resized, ...edited])("decode and a new decode_stream after %s", (_, edit, expected) => {
      const tokenizer = create();
      expect(tokenizer.decode([0, 1, 2])).toBe("ĠaĠb c");
      edit(tokenizer.decoder!);
      expect(stream_all(tokenizer.decode_stream()!)).toBe(expected);
      expect(tokenizer.decode([0, 1, 2])).toBe(expected);
    });

    test.each(resized)("an open decode_stream after %s", (_, edit, expected) => {
      const tokenizer = create();
      const stream = tokenizer.decode_stream()!;
      expect(stream_all(stream)).toBe("ĠaĠb c");
      edit(tokenizer.decoder!);
      expect(stream_all(stream)).toBe(expected);
    });
  });

  test("declines custom WordPiece decoding", async () => {
    const tokenizer = await load("google-bert/bert-base-cased");
    class CustomWordPiece extends WordPieceDecoder {
      decode(tokens: string[]) {
        return super.decode(tokens).toUpperCase() + tokens.length;
      }
    }
    tokenizer.decoder = new CustomWordPiece((tokenizer.decoder as WordPieceDecoder).config);
    expect(tokenizer.decode_stream({ skip_special_tokens: true })).toBeNull();
  });

  test.each(["subclass", "instance override"])("declines ByteLevel with a TextDecoder %s", async (kind) => {
    const tokenizer = await load("openai-community/gpt2");
    const decoder = tokenizer.decoder as ByteLevelDecoder;
    class Uppercase extends TextDecoder {
      decode(...args: Parameters<TextDecoder["decode"]>) {
        return super.decode(...args).toUpperCase();
      }
    }
    if (kind === "subclass") decoder.text_decoder = new Uppercase();
    else decoder.text_decoder.decode = Uppercase.prototype.decode;

    const id = tokenizer.token_to_id("a")!;
    const expected = tokenizer.decode([id]);
    expect(expected).toBe("A");
    expect(tokenizer.decode_stream()).toBeNull();
  });

  test("a future token can rewrite the beginning of a fused decoder sequence", async () => {
    const { tokenizerJson, tokenizerConfig } = await fetchConfigById("openai-community/gpt2");
    const tokenizer = new Tokenizer(
      {
        ...tokenizerJson,
        decoder: { type: "Sequence", decoders: [{ type: "Fuse" }, { type: "Replace", pattern: { Regex: "^a+b$" }, content: "!" }] },
      },
      tokenizerConfig,
    );
    const ids = [...Array(40).fill(tokenizer.token_to_id("a")), tokenizer.token_to_id("b")!];
    expect(tokenizer.decode(ids)).toBe("!");
    expect(tokenizer.decode_stream()).toBeNull();
  });

  test("end-of-word suffix replacement and trimming span steps", async () => {
    const { tokenizerJson, tokenizerConfig } = await fetchConfigById("openai-community/gpt2");
    const tokenizer = new Tokenizer(
      {
        ...tokenizerJson,
        model: { ...tokenizerJson.model, end_of_word_suffix: "xy" },
      },
      tokenizerConfig,
    );
    const ids = [..."xyAxyBxy"].map((c) => tokenizer.token_to_id(c)!);
    const options = { skip_special_tokens: true, clean_up_tokenization_spaces: false };
    const stream = tokenizer.decode_stream(options)!;
    const output = ids.map((id) => stream.step(id)).join("") + stream.finish();
    expect(output).toBe(tokenizer.decode(ids, options));
    expect(output).toBe("A B");

    const raw = "A" + " ".repeat(512) + "B" + " ".repeat(512);
    const spaced = [...raw].map((c) => tokenizer.token_to_id(c === " " ? "Ġ" : c)!);
    const expected = tokenizer.decode(spaced, options);
    const spacedStream = tokenizer.decode_stream(options)!;
    const joined = spaced.map((id) => spacedStream.step(id)).join("") + spacedStream.finish();
    expect(joined).toBe(expected);
  });
});
