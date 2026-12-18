import fetchConfigById from "./utils/fetchConfigById";
import { BPE, BertProcessingPostProcessor, ByteLevelDecoder, Model, PostProcessor, SequencePostProcessor, StripNormalizer, Tokenizer, Unigram, WordPieceDecoder } from "../src";
import { create_pattern } from "../src/utils/core";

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

describe("Post-processing", () => {
  const model: TokenizerJSON["model"] = { type: "BPE", vocab: { a: 0, b: 1 }, merges: [], ignore_merges: false };

  it.each<TokenizerJSON["post_processor"]>([null, { type: "ByteLevel" }, { type: "Sequence", processors: [] }])("returns default type IDs only when requested with %j", (post_processor) => {
    const tokenizer = create_tokenizer({ model, post_processor });
    const options = { return_token_type_ids: true } as const;
    expect(tokenizer.encode("", options).token_type_ids).toEqual([]);
    expect(tokenizer.encode("ab", options).token_type_ids).toEqual([0, 0]);
    expect(tokenizer.encode("a", { ...options, text_pair: "" }).token_type_ids).toEqual([0]);
    expect(tokenizer.encode("", { ...options, text_pair: "b" }).token_type_ids).toEqual([1]);
    expect(tokenizer.encode("ab", { ...options, text_pair: "ba", truncation: true, max_length: 3 })).toMatchObject({ ids: [0, 1, 0], token_type_ids: [0, 1, 1] });
    expect(tokenizer.encode("a", { text_pair: "b" })).not.toHaveProperty("token_type_ids");
    expect(tokenizer.encode("a", { return_token_type_ids: false })).not.toHaveProperty("token_type_ids");
  });

  it("defaults omitted template type IDs to zero and preserves explicit values", () => {
    const tokenizer = create_tokenizer({
      model,
      post_processor: {
        type: "TemplateProcessing",
        single: [{ Sequence: { id: "A" } }],
        pair: [{ Sequence: { id: "A", type_id: 3 } }, { SpecialToken: { id: "a" } }, { Sequence: { id: "B" } }],
      },
    });
    expect(tokenizer.encode("a", { text_pair: "b", return_token_type_ids: true }).token_type_ids).toEqual([3, 0, 0]);
  });

  it("keeps RoBERTa type IDs zero when truncation leaves only the pair separators and CLS", () => {
    const tokenizer = create_tokenizer({
      model,
      post_processor: { type: "RobertaProcessing", cls: ["<s>", 2], sep: ["</s>", 3] },
    });
    const encoded = tokenizer.encode("a", { text_pair: "b", truncation: true, max_length: 4, return_token_type_ids: true });
    expect(encoded.ids).toEqual([2, 3, 3, 3]);
    expect(encoded.token_type_ids).toEqual([0, 0, 0, 0]);
  });

  it("uses the current template and special-token definitions when reserving space", () => {
    const prefix = { id: "prefix", tokens: ["<s>"], ids: [2] };
    const tokenizer = create_tokenizer({
      model,
      post_processor: {
        type: "TemplateProcessing",
        single: [{ SpecialToken: { id: "prefix", type_id: 2 } }, { Sequence: { id: "A", type_id: 0 } }],
        pair: [],
        special_tokens: { prefix },
      },
    });
    const options = { truncation: true, max_length: 3, return_token_type_ids: true } as const;
    expect(tokenizer.encode("aba", options).ids).toEqual([2, 0, 1]);
    prefix.tokens.push("<extra>");
    prefix.ids.push(3);
    expect(tokenizer.encode("aba", options)).toMatchObject({ tokens: ["<s>", "<extra>", "a"], ids: [2, 3, 0], token_type_ids: [2, 2, 0] });
  });

  it("resolves a special token only when emitting it, even with truncation", () => {
    const tokenizer = create_tokenizer({
      model,
      post_processor: {
        type: "TemplateProcessing",
        single: [{ Sequence: { id: "A", type_id: 0 } }, { SpecialToken: { id: "b", type_id: 0 } }],
        pair: [],
      },
    });
    const vocab = tokenizer.model.tokens_to_ids;
    const lookup = vocab.get.bind(vocab);
    let lookups = 0;
    vocab.get = (token) => {
      if (token === "b") ++lookups;
      return lookup(token);
    };
    expect(tokenizer.encode("aaa", { truncation: true, max_length: 2 }).ids).toEqual([0, 1]);
    expect(lookups).toBe(1);
  });

  it("counts repeated special tokens after a nested processor merges an empty pair", () => {
    const a = { Sequence: { id: "A", type_id: 0 } };
    const tokenizer = create_tokenizer({
      model,
      post_processor: {
        type: "Sequence",
        processors: [
          { type: "Sequence", processors: [{ type: "ByteLevel" }, { type: "BertProcessing", cls: ["[CLS]", 2], sep: ["[SEP]", 3] }] },
          { type: "TemplateProcessing", single: [a, a], pair: [] },
        ],
      },
    });
    const outer = tokenizer.post_processor as SequencePostProcessor;
    const inner = outer.processors[0] as SequencePostProcessor;
    const bert = inner.processors[1] as BertProcessingPostProcessor;
    bert.cls = ["<s>", 4];
    bert.sep = ["</s>", 5];
    const options = { text_pair: "", truncation: true, max_length: 6 };
    expect(tokenizer.encode("ab", options)).toMatchObject({
      tokens: ["<s>", "</s>", "</s>", "<s>", "</s>", "</s>"],
      ids: [4, 5, 5, 4, 5, 5],
    });
    expect(tokenizer.tokenize("a", { text_pair: "", add_special_tokens: true })).toEqual(["<s>", "a", "</s>", "</s>", "<s>", "a", "</s>", "</s>"]);
  });

  it("reserves space for a custom stage added to a configured sequence", () => {
    class Append extends PostProcessor {
      post_process(tokens: string[]) {
        return { tokens: tokens.concat("b") };
      }
    }
    const tokenizer = create_tokenizer({ model, post_processor: { type: "Sequence", processors: [{ type: "ByteLevel" }] } });
    const sequence = tokenizer.post_processor as SequencePostProcessor;
    const options = { truncation: true, max_length: 2 };
    expect(tokenizer.encode("aaa", options).ids).toEqual([0, 0]);
    sequence.processors.push(new Append({ type: "ByteLevel" }));
    expect(tokenizer.encode("aaa", options).ids).toEqual([0, 1]);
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
    model.tokens_to_ids = new Map([["<unk>", 0], ["a", 1]]);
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
    model.text_encoder = new class extends TextEncoder {
      override encode() { return Uint8Array.of(0x62); }
    }();
    expect(model(["a"])).toEqual(["<0x62>"]);
  });

  it("preserves inherited fusing when a concrete model overrides encode", () => {
    class CustomBPE extends BPE {
      override encode(tokens: string[]) { return tokens; }
    }
    class CustomUnigram extends Unigram {
      override encode(tokens: string[]) { return tokens; }
    }
    const tokens = ["?", "!", "a", "<unk>", "?"];
    for (const model of [
      new CustomBPE({ type: "BPE", vocab: { "<unk>": 0, a: 1 }, merges: [], ignore_merges: false, unk_token: "<unk>", fuse_unk: true }),
      new CustomUnigram({ type: "Unigram", vocab: [["<unk>", 0], ["a", -1]], unk_id: 0 }, "</s>"),
    ]) {
      expect(model(tokens)).toEqual(["?!", "a", "<unk>"]);
      model.fuse_unk = false;
      expect(model(tokens)).toEqual(tokens);
    }
  });

  it("fuses custom Unigram tokenize output only within each pre-token", () => {
    class CustomUnigram extends Unigram {
      override tokenize(text: string) { return Array.from(text); }
    }
    const model = new CustomUnigram({ type: "Unigram", vocab: [["<unk>", 0]], unk_id: 0 }, "</s>");
    expect(model(["?!", "?"])).toEqual(["?!", "?"]);
    model.fuse_unk = false;
    expect(model(["?!", "?"])).toEqual(["?", "!", "?"]);
  });

  it("keeps inherited callable fusing for encode overrides that delegate", () => {
    class DelegatingBPE extends BPE {
      override encode(tokens: string[]) { return super.encode(tokens); }
    }
    class DelegatingUnigram extends Unigram {
      override encode(tokens: string[]) { return super.encode(tokens); }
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
    const tokenizer = new InheritedTokenizer(
      { ...smallTokenizer, decoder: { type: "Fuse" } },
      noCleanup,
    );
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

    const withBlank = new Tokenizer(
      { ...smallTokenizer, decoder, model: { type: "WordPiece", vocab: { a: 0, b: 1, "[PAD]": 2 } } },
      noCleanup,
    );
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
    // Count token visits, not comparisons inside .some(). With a fixed added
    // vocabulary, this verifies that ByteLevel does not replay past tokens.
    const added = decoder.added_tokens;
    decoder.added_tokens = added.slice();
    let processed = 0;
    decoder.added_tokens.some = (...args) => {
      ++processed;
      return added.some(...args);
    };
    try {
      let text = stream.step(ids[0]);
      expect(text).toBe(english ? "The" : "�");
      for (const id of ids.slice(1)) text += stream.step(id);
      expect(text + stream.finish()).toBe(expected);
      expect(processed).toBe(ids.length);
    } finally {
      decoder.added_tokens = added;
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
    const trimEnd = String.prototype.trimEnd;
    let inspected = 0;
    let joined: string;
    try {
      String.prototype.trimEnd = function () {
        inspected += this.length;
        return trimEnd.call(this);
      };
      joined = spaced.map((id) => spacedStream.step(id)).join("") + spacedStream.finish();
    } finally {
      String.prototype.trimEnd = trimEnd;
    }
    expect(joined).toBe(expected);
    expect(inspected).toBeLessThanOrEqual(raw.length);
  });
});
