import { BPE, Tokenizer } from "../src";
import type { TokenizerConfigBPEModel } from "../src/static/tokenizer";

interface TokenizerOptions {
  split?: boolean;
  added_tokens?: { id: number; content: string }[];
}

function tokenizer(model: Partial<TokenizerConfigBPEModel> = {}, { split = false, added_tokens = [] }: TokenizerOptions = {}) {
  return new Tokenizer(
    {
      version: "1.0",
      added_tokens,
      normalizer: null,
      pre_tokenizer: split ? { type: "WhitespaceSplit" } : null,
      post_processor: null,
      decoder: null,
      model: {
        type: "BPE",
        vocab: { "<unk>": 0, "<0x61>": 1, "<0x61><unk>": 2 },
        merges: [["<0x61>", "<unk>"]],
        unk_token: "<unk>",
        byte_fallback: true,
        ...model,
      },
    },
    {},
  );
}

// The examples in #46 use WhitespaceSplit and no byte fallback.
describe.each([true, false])("BPE unknown tokens (fuse_unk: %s)", (fuse_unk) => {
  const vocab = ["<unk>", "a", "b", "c", "ab", "bc"];
  const bpe = tokenizer(
    {
      vocab: Object.fromEntries(vocab.map((token, id) => [token, id])),
      merges: [
        ["a", "b"],
        ["b", "c"],
      ],
      byte_fallback: false,
      fuse_unk,
    },
    { split: true },
  );

  it.each<[string, number[]]>([
    ["a ☃ ☃ b", [1, 0, 0, 2]],
    ["☃ ☃", [0, 0]],
    ["☃☃", fuse_unk ? [0] : [0, 0]],
    ["a☃☃b ☃", fuse_unk ? [1, 0, 2, 0] : [1, 0, 0, 2, 0]],
    ["☃  ☃\t☃", [0, 0, 0]],
    ["x y z", [0, 0, 0]],
    ["abc xy ab", fuse_unk ? [4, 3, 0, 4] : [4, 3, 0, 0, 4]],
    ["ab éé é c", fuse_unk ? [4, 0, 0, 3] : [4, 0, 0, 0, 3]],
  ])("respects pre-token boundaries in %j", (text, ids) => {
    expect(bpe.encode(text, { add_special_tokens: false })).toMatchObject({ ids, tokens: ids.map((id) => vocab[id]) });
  });
});

describe("BPE initial symbols", () => {
  // tokenizers 1.0 requires complete byte coverage. The partial vocabularies
  // below also exercise the 0.23 behavior for missing bytes.
  it("merges the UTF-8 bytes of a multibyte character with a complete byte vocabulary", () => {
    const vocab = Object.fromEntries(Array.from({ length: 256 }, (_, i) => [`<0x${i.toString(16).toUpperCase().padStart(2, "0")}>`, i]));
    const bpe = tokenizer({
      vocab: { ...vocab, "<0xC3><0xA9>": 256 },
      merges: [["<0xC3>", "<0xA9>"]],
      unk_token: null,
    });
    expect(bpe.encode("éa").ids).toEqual([256, 97]);
  });

  it("emits fallback bytes before flushing a pending unknown (#74)", () => {
    expect(tokenizer().encode("?a").ids).toEqual([2]);
    expect(tokenizer({ merges: [] }).encode("?a").ids).toEqual([1, 0]);
  });

  it("ranks byte and ordinary merges together", () => {
    const bpe = tokenizer({
      vocab: { "<0x61>": 0, b: 1, c: 2, "<0x61>b": 3, bc: 4, d: 5, cd: 6 },
      merges: [
        ["<0x61>", "b"],
        ["b", "c"],
        ["c", "d"],
      ],
    });
    expect(bpe.encode("abc").ids).toEqual([3, 2]);
    expect(bpe.encode("bcd").ids).toEqual([4, 5]);
  });

  it("keeps merges and unknown fusion within each pre-token", () => {
    const bpe = tokenizer({ fuse_unk: true }, { split: true });
    expect(bpe.encode("a ? ?").ids).toEqual([1, 0, 0]);
  });

  it("fuses pending unknowns before merging only when requested", () => {
    expect(tokenizer({ fuse_unk: true }).encode("?a?").ids).toEqual([2]);
    expect(tokenizer({ fuse_unk: false }).encode("?a?").ids).toEqual([2, 0]);
  });

  it("respects changes to byte fallback and unknown fusion on repeated inputs", () => {
    const bpe = tokenizer({ byte_fallback: false });
    const model = bpe.model as BPE;
    expect(bpe.encode("?a?").ids).toEqual([0, 0, 0]);
    model.byte_fallback = true;
    expect(bpe.encode("?a?").ids).toEqual([2, 0]);
    model.fuse_unk = true;
    expect(bpe.encode("?a?").ids).toEqual([2]);
  });

  it("still resolves pieces returned by a custom bpe method", () => {
    class CustomBPE extends BPE {
      override bpe(token: string) {
        return Array.from(token);
      }
    }
    const model = new CustomBPE({ type: "BPE", vocab: { "<unk>": 0, "<0x61>": 1 }, merges: [], unk_token: "<unk>", byte_fallback: true, ignore_merges: false });
    expect(model(["a?"])).toEqual(["<0x61>", "<unk>"]);
  });

  it("requires all bytes of a character before using fallback", () => {
    const bpe = tokenizer({
      vocab: { "<unk>": 0, "<0xC3>": 1, "<0xA9>": 2 },
      merges: [],
    });
    expect(bpe.encode("é").ids).toEqual([1, 2]);
    expect(bpe.encode("è").ids).toEqual([0]);
  });

  it("matches an added byte token literally without using it for fallback", () => {
    const bpe = tokenizer(
      {
        vocab: { "<unk>": 0, b: 1, "<unk>b": 2 },
        merges: [["<unk>", "b"]],
      },
      { added_tokens: [{ id: 3, content: "<0x61>" }] },
    );
    expect(bpe.encode("ab").ids).toEqual([2]);
    expect(bpe.encode("<0x61>").ids).toEqual([3]);
  });

  it("merges unknowns with known symbols when fallback is disabled", () => {
    const bpe = tokenizer({
      byte_fallback: false,
      vocab: { "<unk>": 0, "<0x61>": 1, b: 2, "<unk>b": 3 },
      merges: [["<unk>", "b"]],
    });
    expect(bpe.encode("ab").ids).toEqual([3]);
  });

  it("prefers a whole vocabulary match with ignore_merges", () => {
    const bpe = tokenizer({
      ignore_merges: true,
      vocab: { "<unk>": 0, "<0x61>": 1, "<0x61><unk>": 2, "?a": 3 },
    });
    expect(bpe.encode("?a").ids).toEqual([3]);
    expect(bpe.encode("a?").ids).toEqual([2]);
  });
});
