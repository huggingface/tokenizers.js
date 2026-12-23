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

describe("BPE merges", () => {
  const config: TokenizerConfigBPEModel = {
    type: "BPE",
    vocab: { a: 0, b: 1, c: 2, ab: 3, bc: 4, abc: 5 },
    merges: [
      ["a", "b"],
      ["ab", "c"],
    ],
    ignore_merges: false,
  };

  it("infers BPE from merges when the model type is missing", () => {
    const bpe = tokenizer({ ...config, type: undefined, byte_fallback: false });
    expect(bpe.model).toBeInstanceOf(BPE);
    expect(bpe.model.config).not.toHaveProperty("merges");
    expect(bpe.encode("cab").ids).toEqual([2, 3]);
  });

  it.each([
    { format: "pairs", merges: config.merges },
    { format: "strings", merges: ["a b", "ab c"] },
  ])("reads $format without modifying or relying on the input arrays", ({ merges }) => {
    const input = structuredClone({ ...config, merges });
    const model = new BPE(input);
    expect(input).toEqual({ ...config, merges });
    if (Array.isArray(input.merges[0])) input.merges[0][0] = "changed";
    input.merges.length = 0;
    expect(model.encode(["abc", "cab"])).toEqual(["abc", "c", "ab"]);
    model.bpe_ranks.clear();
    expect(model.merges).toEqual(config.merges);
  });

  it.each(["a", "a b c"])("rejects malformed string merge %j", (merge) => {
    expect(() => new BPE({ ...config, merges: [merge] })).toThrow(/Invalid BPE merge/);
  });

  it("keeps the same writable pair list after first access", () => {
    const model = new BPE(config);
    expect(Object.keys(model)).toContain("merges");
    const pairs = model.merges;
    expect(model.merges).toBe(pairs);
    pairs.pop();
    expect(model.merges).toEqual([["a", "b"]]);
    model.merges = [];
    expect(model.merges).toEqual([]);
    expect(model.encode(["abc"])).toEqual(["abc"]);
  });

  it("keeps the same writable rank map after first access, without encoding from it", () => {
    const model = new BPE(config);
    expect(Object.keys(model)).toContain("bpe_ranks");
    const ranks = model.bpe_ranks;
    ranks.clear();
    expect(model.bpe_ranks).toBe(ranks);
    expect(model.encode(["abc"])).toEqual(["abc"]);
    model.bpe_ranks = new Map([['["b","c"]', 0]]);
    expect(model.bpe_ranks.size).toBe(1);
    expect(model.encode(["cabc"])).toEqual(["c", "abc"]);
  });

  it("allows reading the pairs on a frozen model", () => {
    const model = new BPE(config);
    Object.freeze(model);
    expect(model.merges).toEqual(config.merges);
    expect(() => {
      model.merges = [];
    }).toThrow(TypeError);
  });

  it("preserves duplicate rules in source order and applies the last rank", () => {
    const model = new BPE({ ...config, merges: ["a b", "b c", "a b"] });
    expect(model.merges).toEqual([
      ["a", "b"],
      ["b", "c"],
      ["a", "b"],
    ]);
    expect([...model.bpe_ranks]).toEqual([
      ['["a","b"]', 2],
      ['["b","c"]', 1],
    ]);
    expect(model.encode(["abc"])).toEqual(["a", "bc"]);
    const rebuilt = new BPE({ ...model.config, vocab: Object.fromEntries(model.tokens_to_ids), merges: model.merges });
    expect(rebuilt.encode(["abc"])).toEqual(["a", "bc"]);
  });

  it("distinguishes merge pairs containing spaces", () => {
    const vocab = { a: 0, b: 1, " ": 2, "a ": 3, " b": 4, "a b": 5 };
    const merges: [string, string][] = [
      ["a", " "],
      ["a ", "b"],
      ["a", " b"],
    ];
    const model = new BPE({ ...config, vocab, merges });
    expect(model.merges).toEqual(merges);
    expect(model.bpe_ranks.size).toBe(3);
    expect(model.encode(["a b", " b"])).toEqual(["a b", " ", "b"]);
  });
});

describe("BPE merges match a simple reference", () => {
  const letters = ["a", "b", "c", "é", "😀"];

  // Merge the leftmost pair with the lowest rank until none is left.
  function merge_slowly(word: string[], merges: [string, string][]) {
    const ranks = new Map(merges.map((pair, rank) => [JSON.stringify(pair), rank]));
    while (true) {
      const pairs = word.slice(1).map((right, i) => ranks.get(JSON.stringify([word[i], right])) ?? Infinity);
      const best = Math.min(...pairs);
      if (best === Infinity) return word;
      const left = pairs.indexOf(best);
      word = [...word.slice(0, left), word[left] + word[left + 1], ...word.slice(left + 2)];
    }
  }

  it.each<{ name: string; create_vocab: (symbols: string[]) => [string, number][]; suffix?: string }>([
    { name: "every symbol in the vocabulary", create_vocab: (symbols) => symbols.map((symbol, id) => [symbol, id]) },
    { name: "gaps between IDs", create_vocab: (symbols) => symbols.map((symbol, id) => [symbol, id * 20_000_000]) },
    { name: "tokens sharing an ID", create_vocab: (symbols) => symbols.map((symbol, id) => [symbol, id >> 1]) },
    { name: "merged symbols missing from the vocabulary", create_vocab: () => letters.map((symbol, id) => [symbol, id]) },
    { name: "every symbol missing from the vocabulary", create_vocab: () => [["unused", 0]], suffix: "@@" },
  ])("with $name", ({ create_vocab, suffix }) => {
    let seed = 1;
    const random = (limit: number) => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return Math.floor((seed / 2 ** 32) * limit);
    };
    for (let round = 0; round < 30; ++round) {
      // Insert each rule anywhere, so that a merged symbol can rank above its parts, and repeat some.
      const symbols = [...letters];
      const merges: [string, string][] = [];
      for (let i = 0; i < 40; ++i) {
        const pair: [string, string] = [symbols[random(symbols.length)], symbols[random(symbols.length)]];
        merges.splice(random(merges.length + 1), 0, pair);
        symbols.push(pair.join(""));
      }
      merges.push(...merges.slice(0, 5));

      const vocab = Object.fromEntries(create_vocab([...new Set(symbols)]));
      const model = new BPE({ type: "BPE", vocab, merges, ignore_merges: false, continuing_subword_suffix: suffix });
      expect(model.merges).toEqual(merges);
      // Words of more than 20 symbols are merged with a priority queue.
      for (const length of [1, 2, 3, 8, 20, 21, 22, 100]) {
        const word = Array.from({ length }, () => letters[random(letters.length)]);
        // With a suffix, characters outside the rules are kept as they are.
        if (suffix) word[random(length)] = "?";
        const expected = merge_slowly(word, merges);
        expect(model.bpe(word.join(""))).toEqual(expected.map((symbol, i) => (suffix && i < expected.length - 1 ? symbol + suffix : symbol)));
      }
    }
  });

  it("after an added token takes the ID of a merged symbol", () => {
    const bpe = tokenizer({ vocab: { a: 0, b: 1, c: 2, ab: 3, abc: 4 }, merges: ["a b", "ab c"], byte_fallback: false }, { added_tokens: [{ id: 3, content: "<x>" }] });
    expect(bpe.encode("abcab<x>").tokens).toEqual(["abc", "ab", "<x>"]);
    expect((bpe.model as BPE).merges).toEqual([
      ["a", "b"],
      ["ab", "c"],
    ]);
  });
});

// Expected IDs match Python `tokenizers` 0.23.3 and 1.0.0.
describe.each([true, false])("BPE unknown token fusion (fuse_unk: %s)", (fuse_unk) => {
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

  const two_unknowns = fuse_unk ? [0] : [0, 0];
  it.each<[string, number[]]>([
    ["a ☃ ☃ b", [1, 0, 0, 2]],
    ["☃ ☃", [0, 0]],
    ["☃☃", two_unknowns],
    ["a☃☃b ☃", [1, ...two_unknowns, 2, 0]],
    ["☃  ☃\t☃", [0, 0, 0]],
    ["x y z", [0, 0, 0]],
    ["abc xy ab", [4, 3, ...two_unknowns, 4]],
    ["ab éé é c", [4, ...two_unknowns, 0, 3]],
  ])("respects pre-token boundaries with WhitespaceSplit: %j", (text, ids) => {
    expect(bpe.encode(text)).toMatchObject({ ids, tokens: ids.map((id) => vocab[id]) });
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
