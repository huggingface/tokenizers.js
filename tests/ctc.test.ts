import { CTCDecoder, SequenceDecoder, Tokenizer } from "../src";
import type { TokenizerJSON } from "../src/static/tokenizer";

describe("CTCDecoder", () => {
  const decoder = new CTCDecoder({ type: "CTC" });

  test("uses the Rust CTC defaults", () => {
    expect(decoder.pad_token).toBe("<pad>");
    expect(decoder.word_delimiter_token).toBe("|");
    expect(decoder.cleanup).toBe(true);
    expect(decoder.decode(["<pad>", "a", "|", "b ."])).toBe("a b.");
  });

  test("matches Rust's handmade_with_delimiter_sample", () => {
    const tokens = "<pad> <pad> h e e l l <pad> l o o o <pad> <pad> | <pad> w o o o r <pad> <pad> l l d <pad> <pad> <pad> <pad>".split(" ");
    expect(decoder.decode_chain(tokens)).toEqual([..."hello world"]);
  });

  test.each([
    [{ pad_token: "_" }, ["_", "a", "|", "b ."], "a b."],
    [{ word_delimiter_token: "/" }, ["<pad>", "a", "/", "b ."], "a b."],
    [{ cleanup: false }, ["<pad>", "a", "|", "b ."], "a|b ."],
  ] as const)("overrides just %j", (options, tokens, expected) => {
    const custom = new CTCDecoder({ type: "CTC", ...options });
    expect(custom.decode([...tokens])).toBe(expected);
  });

  test.each([
    [["|", "a", "|"], " a "],
    [[" ", "a", " "], " a "],
    [["\ufeff", "a", "\ufeff"], "\ufeffa\ufeff"],
    [["\u0085", "a", "\u0085"], "\u0085a\u0085"],
    [["a", "|", "b"], "a b"],
    [["a", "|", "."], "a ."],
    [["a|."], "a ."],
    [["a", " ", "."], "a ."],
    [["a ."], "a."],
    [["a", " do not"], "a don't"],
    [["a", "a", "<pad>", "a", "a"], "aa"],
    [["a", "<pad>a", "a"], "aaa"],
    [["<pad>a<pad>", "<pad>", "b<pad>"], "ab"],
    [[], ""],
  ] as const)("decodes %j", (tokens, expected) => {
    expect(decoder.decode([...tokens])).toBe(expected);
    expect(decoder.convert_tokens_to_string([...tokens])).toBe(expected);
  });

  test("an empty delimiter matches Unicode character boundaries", () => {
    const custom = new CTCDecoder({ type: "CTC", word_delimiter_token: "" });
    expect(custom.decode(["🙂a"])).toBe(" 🙂 a ");
  });

  test("keeps custom token conversion callable", () => {
    class CustomCTC extends CTCDecoder {
      override convert_tokens_to_string(tokens: string[]) {
        return super.convert_tokens_to_string(tokens).toUpperCase();
      }
    }
    const custom = new CustomCTC({ type: "CTC", pad_token: "_", cleanup: false });
    expect(custom.decode(["a", "a", "_", "b"])).toBe("AB");
  });

  test("respects a converter installed on the CTC prototype", () => {
    const convert = import.meta.jest.spyOn(CTCDecoder.prototype, "convert_tokens_to_string").mockReturnValue("custom");
    try {
      expect(decoder.decode(["a", "b"])).toBe("custom");
    } finally {
      convert.mockRestore();
    }
  });

  test("keeps delimiters and punctuation when cleanup is disabled", () => {
    const raw = new CTCDecoder({ type: "CTC", pad_token: "_", word_delimiter_token: "|", cleanup: false });
    expect(raw.decode_chain(["a", "a", "_", "a", "|", "b ."])).toEqual(["a", "a", "|", "b ."]);
  });

  test("preserves token boundaries for the next decoder in a sequence", () => {
    const sequence = new SequenceDecoder({
      type: "Sequence",
      decoders: [
        { type: "CTC", pad_token: "_", cleanup: false },
        { type: "WordPiece", prefix: "##" },
      ],
    });
    expect(sequence.decode(["a", "_", "b", "##c"])).toBe("a bc");
  });
});

describe("CTC tokenizer output", () => {
  const json: TokenizerJSON = {
    model: { type: "Legacy", vocab: { "|": 0, a: 1, "\u0085": 2, "\ufeff": 3 } },
    decoder: { type: "CTC", pad_token: "<pad>", word_delimiter_token: "|", cleanup: true },
    added_tokens: [],
    normalizer: null,
    pre_tokenizer: null,
    post_processor: null,
  };

  test("preserves outer spaces for a standalone CTC tokenizer", () => {
    const tokenizer = new Tokenizer(json, {});
    expect(tokenizer.decode([0, 1, 0])).toBe(" a ");
  });

  test.each(["Wav2Vec2CTCTokenizer", "Wav2Vec2Tokenizer"])("%s strips the final string independently of punctuation cleanup", (tokenizer_class) => {
    const tokenizer = new Tokenizer(json, { tokenizer_class, clean_up_tokenization_spaces: false });
    expect(tokenizer.decoder!.decode(["|", "a", "|"])).toBe(" a ");
    expect(tokenizer.decode([0, 1, 0])).toBe("a");
    expect(tokenizer.decode([2, 1, 2])).toBe("a");
    expect(tokenizer.decode([3, 1, 3])).toBe("\ufeffa\ufeff");
  });
});
