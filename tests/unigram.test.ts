import { ByteLevelPostProcessor, PostProcessor, SequencePostProcessor, Tokenizer, Unigram, type PostProcessorIds } from "../src";
import CharTrie, { CharTrieNode } from "../src/utils/data-structures/CharTrie";
import TokenLattice from "../src/utils/data-structures/TokenLattice";

import type { TokenizerConfig, TokenizerConfigUnigramModel, TokenizerJSON } from "../src/static/tokenizer";

const ALL_BYTE_TOKENS = Array.from({ length: 256 }, (_, i) => `<0x${i.toString(16).toUpperCase().padStart(2, "0")}>`);
const byte_vocab = (byte_tokens: string[] = ALL_BYTE_TOKENS) => byte_tokens.map((token): [string, number] => [token, -10]);

/** Creates a tokenizer with a Unigram model and only the given components. */
const create_unigram_tokenizer = (vocab: Array<[string, number]>, model: Partial<TokenizerConfigUnigramModel> = {}, components: Omit<TokenizerJSON, "model"> = {}, config: Partial<TokenizerConfig> = {}) =>
  new Tokenizer(
    {
      version: "1.0",
      added_tokens: [],
      normalizer: null,
      pre_tokenizer: null,
      post_processor: null,
      decoder: null,
      ...components,
      model: { type: "Unigram", unk_id: 0, vocab, ...model },
    },
    config,
  );

describe("CharTrie", () => {
  it("searches the trie from a character offset", () => {
    const trie = new CharTrie();
    trie.extend(["🙂", "🙂a", "a"]);

    const chars = Array.from("x🙂ab");
    expect([...trie.common_prefix_search(chars, 1)]).toEqual(["🙂", "🙂a"]);
    expect([...trie.common_prefix_search(chars, 0)]).toEqual([]);
    expect([...trie.common_prefix_search(chars, chars.length)]).toEqual([]);
    expect([...trie.common_prefix_search(chars, chars.length + 1)]).toEqual([]);
  });

  it("yields nothing when starting before the first character", () => {
    const trie = new CharTrie();
    trie.extend(["a", "ab"]);
    expect([...trie.common_prefix_search(["a", "b"], -1)]).toEqual([]);
    void trie.root;
    expect([...trie.common_prefix_search(["a", "b"], -1)]).toEqual([]);
  });

  it("keeps entries distinct past its initial node capacity", () => {
    // Nodes are held in a flat array that grows geometrically, so a vocabulary large
    // enough to reallocate it several times is worth exercising: a bad copy on growth
    // would lose leaf flags for everything inserted before the last resize.
    const words = Array.from({ length: 3000 }, (_, i) => `token${i}`);
    const trie = new CharTrie();
    trie.extend(words);

    for (const word of [words[0], words[1499], words[2999]]) {
      expect([...trie.common_prefix_search(Array.from(word))]).toContain(word);
    }
    expect([...trie.common_prefix_search(Array.from("token"))]).toEqual([]);
  });

  it("treats astral characters as single units, up to the maximum code point", () => {
    // Edges are keyed per code point, not per UTF-16 unit, so a surrogate pair has to
    // traverse one edge rather than two. U+10FFFF is the top of the range the key
    // packing has to accommodate.
    const max = String.fromCodePoint(0x10ffff);
    const trie = new CharTrie();
    trie.extend(["\u{1D49C}", "\u{1D49C}b", "b", `b${max}`, max]);

    expect([...trie.common_prefix_search(Array.from("\u{1D49C}b"))]).toEqual(["\u{1D49C}", "\u{1D49C}b"]);
    expect([...trie.common_prefix_search(Array.from(`b${max}`))]).toEqual(["b", `b${max}`]);
    expect([...trie.common_prefix_search(Array.from(max))]).toEqual([max]);
    // Starting mid-sequence must not match: `Array.from` splits by code point, so index
    // 1 of a single astral character is past its end.
    expect([...trie.common_prefix_search(Array.from("\u{1D49C}"), 1)]).toEqual([]);
  });

  it("matches each element of chars as one whole character", () => {
    // Edges are keyed by code point, but an element holding more than one character, or
    // none, must not match on its first code point alone: the object-per-node trie looked
    // children up by the whole string. Covered here and again once `root` is read below.
    const trie = new CharTrie();
    trie.extend(["a", "\u{1F600}"]);

    expect([...trie.common_prefix_search(["ab"])]).toEqual([]);
    expect([...trie.common_prefix_search([""])]).toEqual([]);
    expect([...trie.common_prefix_search(["\uD83D", "\uDE00"])]).toEqual([]);
    expect([...trie.common_prefix_search(["a"])]).toEqual(["a"]);
    expect([...trie.common_prefix_search(["\u{1F600}"])]).toEqual(["\u{1F600}"]);
  });

  it("keeps edges below a node apart from high code points at the root", () => {
    // Edges are keyed by node * shift + code point. A shift of 2^k below 2^21 would make
    // the root edge for U+(2^k + 0x62) the same key as the "b" edge below node 1 ("a").
    const trie = new CharTrie();
    trie.push("a");
    for (let k = 7; k <= 20; ++k) {
      trie.push(String.fromCodePoint(2 ** k + 0x62));
    }
    expect([...trie.common_prefix_search(["a", "b"])]).toEqual(["a"]);
  });

  it("treats an empty string as stored without yielding it", () => {
    const trie = new CharTrie();
    trie.extend([""]);

    expect([...trie.common_prefix_search(Array.from("abc"))]).toEqual([]);
  });

  describe("CharTrie.root", () => {
    type Shape = { is_leaf: boolean; children: [string, Shape][] };
    const shape = (node: CharTrieNode): Shape => ({
      is_leaf: node.is_leaf,
      children: [...node.children].map(([ch, child]) => [ch, shape(child)]),
    });

    // The object-per-node trie `root` used to expose, built the way `push` used to build it.
    const reference = (texts: string[]): CharTrieNode => {
      const root = CharTrieNode.default();
      for (const text of texts) {
        let node = root;
        for (const ch of text) {
          let child = node.children.get(ch);
          if (child === undefined) {
            child = CharTrieNode.default();
            node.children.set(ch, child);
          }
          node = child;
        }
        node.is_leaf = true;
      }
      return root;
    };

    it("has the same shape and child order as the object-per-node trie", () => {
      const texts = ["\u2581the", "\u2581t", "a", "", "ab", "😀x", "😀", "\u{10FFFF}", "café", "cafe\u0301", "abc", "b"];
      const trie = new CharTrie();
      trie.extend(texts);
      expect(trie.root).toBeInstanceOf(CharTrieNode);
      expect(shape(trie.root)).toEqual(shape(reference(texts)));
    });

    it("has root, and only root, as an own enumerable property", () => {
      const trie = new CharTrie();
      expect(Object.keys(trie)).toEqual(["root"]);
      void trie.root;
      expect(Object.keys(trie)).toEqual(["root"]);
    });

    it("copies root with a spread before root is first read", () => {
      const trie = new CharTrie();
      trie.extend(["a", "ab"]);
      const copy = { ...trie };

      expect(Object.keys(copy)).toEqual(["root"]);
      expect(copy.root.children.has("a")).toBe(true);
      expect(shape(copy.root)).toEqual(shape(reference(["a", "ab"])));
      // The copy shares the tree, as a copy of the old field did.
      expect(copy.root).toBe(trie.root);
      trie.push("b");
      expect(copy.root.children.has("b")).toBe(true);
    });

    it("keeps a saved root up to date with later pushes", () => {
      const trie = new CharTrie();
      trie.push("ab");
      const saved = trie.root;
      expect(trie.root).toBe(saved);
      trie.extend(["ac", "\u{1F600}"]);
      expect(trie.root).toBe(saved);
      expect(shape(saved)).toEqual(shape(reference(["ab", "ac", "\u{1F600}"])));
      expect([...trie.common_prefix_search(Array.from("ac"))]).toEqual(["ac"]);
    });

    it("finds what is edited through root", () => {
      const trie = new CharTrie();
      trie.extend(["ab"]);
      const a = trie.root.children.get("a") as CharTrieNode;
      a.is_leaf = true;
      a.children.set("z", new CharTrieNode(true, new Map()));
      a.children.delete("b");

      expect([...trie.common_prefix_search(Array.from("az"))]).toEqual(["a", "az"]);
      expect([...trie.common_prefix_search(Array.from("ab"))]).toEqual(["a"]);
    });

    it("searches and extends a root assigned to it", () => {
      const trie = new CharTrie();
      trie.extend(["ab"]);
      const replacement = reference(["x"]);
      trie.root = replacement;

      expect(trie.root).toBe(replacement);
      expect([...trie.common_prefix_search(Array.from("ab"))]).toEqual([]);
      trie.push("xy");
      expect([...trie.common_prefix_search(Array.from("xy"))]).toEqual(["x", "xy"]);
      expect(shape(replacement)).toEqual(shape(reference(["x", "xy"])));
    });

    it("keeps a search that is under way when root is read", () => {
      const trie = new CharTrie();
      trie.extend(["a", "ab"]);
      const search = trie.common_prefix_search(["a", "b"]);
      expect(search.next().value).toBe("a");
      void trie.root;
      expect(search.next().value).toBe("ab");
      expect(search.next().done).toBe(true);
    });

    it("lets a search under way see what is pushed after root is read", () => {
      // On the object tree a paused search holds the node it reached, so a push through
      // that node is visible when the search resumes.
      const trie = new CharTrie();
      trie.extend(["a"]);
      const search = trie.common_prefix_search(["a", "b"]);
      expect(search.next().value).toBe("a");
      void trie.root;
      trie.push("ab");
      expect(search.next().value).toBe("ab");
      expect(search.next().done).toBe(true);
    });

    it("keeps a search under way on the strings it started with when root is replaced", () => {
      const trie = new CharTrie();
      trie.extend(["a", "ab"]);
      const search = trie.common_prefix_search(["a", "b"]);
      expect(search.next().value).toBe("a");
      trie.root = reference(["x"]);
      expect(search.next().value).toBe("ab");
      expect([...trie.common_prefix_search(["a", "b"])]).toEqual([]);
    });

    it("keeps working on a frozen trie", () => {
      const trie = new CharTrie();
      trie.extend(["a", "ab"]);
      Object.freeze(trie);

      expect(trie.root.children.has("a")).toBe(true);
      expect(trie.root.children.has("a")).toBe(true);
      expect([...trie.common_prefix_search(["a", "b"])]).toEqual(["a", "ab"]);
      trie.push("b");
      expect([...trie.common_prefix_search(["b"])]).toEqual(["b"]);
      expect(() => {
        trie.root = CharTrieNode.default();
      }).toThrow(TypeError);
      expect([...trie.common_prefix_search(["a", "b"])]).toEqual(["a", "ab"]);
    });

    it("keeps working on a sealed or non-extensible trie", () => {
      for (const lock of [Object.seal, Object.preventExtensions]) {
        const trie = new CharTrie();
        trie.extend(["a", "ab"]);
        lock(trie);

        expect(trie.root.children.has("a")).toBe(true);
        trie.push("b");
        expect([...trie.common_prefix_search(["b"])]).toEqual(["b"]);
        const replacement = CharTrieNode.default();
        trie.root = replacement;
        replacement.children.set("z", new CharTrieNode(true, new Map()));
        expect([...trie.common_prefix_search(["z"])]).toEqual(["z"]);
      }
    });

    it("keeps a search whose input reads root while it is read", () => {
      const trie = new CharTrie();
      trie.extend(["a", "ab"]);
      let reads = 0;
      const chars = Object.defineProperty(["a", "b"], 0, {
        get() {
          ++reads;
          void trie.root;
          return "a";
        },
      });
      expect([...trie.common_prefix_search(chars)]).toEqual(["a", "ab"]);
      expect(reads).toBe(1);
    });

    it("searches a copy that keeps the prototype", () => {
      const trie = new CharTrie();
      trie.extend(["a", "ab"]);
      const copy: CharTrie = Object.assign(Object.create(Object.getPrototypeOf(trie)), trie);

      expect([...copy.common_prefix_search(["a", "b"])]).toEqual(["a", "ab"]);
      copy.push("b");
      expect([...copy.common_prefix_search(["b"])]).toEqual(["b"]);
      // The copy shares the tree, as a copy of the old field did.
      expect([...trie.common_prefix_search(["b"])]).toEqual(["b"]);
    });

    it("still matches each element of chars as one whole character", () => {
      const trie = new CharTrie();
      trie.extend(["a", "\u{1F600}"]);
      void trie.root;

      expect([...trie.common_prefix_search(["ab"])]).toEqual([]);
      expect([...trie.common_prefix_search([""])]).toEqual([]);
      expect([...trie.common_prefix_search(["\uD83D", "\uDE00"])]).toEqual([]);
      expect([...trie.common_prefix_search(["a"])]).toEqual(["a"]);
      expect([...trie.common_prefix_search(["\u{1F600}"])]).toEqual(["\u{1F600}"]);
    });
  });
});

describe("TokenLattice", () => {
  it("returns the pieces and IDs of the winning path in order", () => {
    const lattice = new TokenLattice("🙂ab");
    lattice.insert(0, 1, -2, 1);
    lattice.insert(0, 2, -1, 2);
    lattice.insert(1, 1, -2, 3);
    lattice.insert(2, 1, -1, 4);

    expect(lattice.tokens()).toEqual(["🙂a", "b"]);
    expect(lattice.token_ids()).toEqual([2, 4]);
  });
});

describe("Unigram", () => {
  it.each([
    [-2, [3]],
    [-2.0000000000000004, [1, 2]],
    [-2.000000000000001, [1, 2]],
  ] as const)("chooses the best prefix before adding the next score (ab = %s)", (score, ids) => {
    // Adding -4 to both prefix scores can round a near tie into an exact tie.
    const tokenizer = create_unigram_tokenizer([
      ["<unk>", 0],
      ["a", -1],
      ["b", -1],
      ["ab", score],
      ["c", -4],
    ]);
    expect(tokenizer.encode("ab").ids).toEqual(ids);
    expect(tokenizer.encode("abc").ids).toEqual([...ids, 4]);

    const lattice = new TokenLattice("abc");
    (tokenizer.model as Unigram).populate_nodes(lattice);
    expect(lattice.token_ids()).toEqual([...ids, 4]);
  });

  it("matches Rust's JSON score rounding for Japanese DeBERTa", () => {
    const tokenizer = create_unigram_tokenizer([
      ["<unk>", 0],
      ["▁", -4.791779518127441],
      ["A", -9.009247779846191],
      [".", -9.649291038513184],
      ["ge", -10.470720291137695],
      ["ell", -10.785684585571289],
      ["ah", -11.531778335571289],
      ["...", -11.674910545349121],
    ]);
    expect(tokenizer.encode(".....").ids).toEqual([3, 3, 7]);
    expect(tokenizer.encode("▁ellah.....").ids).toEqual([1, 5, 6, 7, 3, 3]);
    expect(tokenizer.encode("▁ellah.....Age").ids).toEqual([1, 5, 6, 7, 3, 3, 2, 4]);
  });

  it("keeps the winning split of repeated digits in multilingual E5", () => {
    const tokenizer = create_unigram_tokenizer([
      ["<unk>", 0],
      ["▁w", -7.80467700958252],
      ["99", -10.894209861755373],
      ["999", -12.999338150024414],
      ["a", -5.5477118492126465],
    ]);
    expect(tokenizer.encode("▁w99999").ids).toEqual([1, 3, 2]);
    expect(tokenizer.encode("▁w99999a").ids).toEqual([1, 3, 2, 4]);
  });

  it("rounds vocabulary scores only at load time and preserves direct edits", () => {
    // This DeBERTa score rounds up by one ULP when read from JSON.
    const raw = -10.785684585571289;
    const vocab: TokenizerConfigUnigramModel["vocab"] = [
      ["<unk>", 0],
      ["a", raw],
      ["b", 0],
      ["ab", raw],
    ];
    const model = new Unigram({ type: "Unigram", unk_id: 0, vocab }, "");
    expect(vocab[3][1]).toBe(raw);
    expect(model.scores[3]).toBe(-10.785684585571287);
    expect(model.tokenize("ab")).toEqual(["ab"]);

    // Lowering just the whole token's score breaks the tie in favor of "a", "b".
    model.scores[3] = raw;
    expect(model.tokenize("ab")).toEqual(["a", "b"]);
  });

  it.each([
    // Rust divides or multiplies by the rounded f64 value of 10^23.
    [-1e-23, -1.0000000000000001e-23],
    [-1.2e24, -1.1999999999999999e24],
    [-2.4e-28, -2.4e-28],
    [-Number.MIN_VALUE, -Number.MIN_VALUE],
    // A plain integer too large for Rust's u64 significand.
    [-100_000_000_100_000_000_000, -100_000_000_099_999_990_000],
  ])("matches Rust's score rounding for %s", (score, expected) => {
    const model = new Unigram({ type: "Unigram", vocab: [["a", score]] }, "");
    expect(model.scores[0]).toBe(expected);
  });

  it.each(["instance", "prototype"])("honors custom lattice candidates on the %s", (target) => {
    const model = create_unigram_tokenizer([
      ["<unk>", 0],
      ["a", -1],
      ["b", -1],
      ["ab", -2],
    ]).model as Unigram;
    expect(model.tokenize("ab")).toEqual(["ab"]);

    const populate = model.populate_nodes.bind(model);
    const owner = target === "prototype" ? Unigram.prototype : model;
    const override = import.meta.jest.spyOn(owner, "populate_nodes").mockImplementation((lattice) => {
      populate(lattice);
      lattice.insert(0, 1, 0, 1);
    });
    try {
      expect(model.tokenize("ab")).toEqual(["a", "b"]);
    } finally {
      override.mockRestore();
    }
  });

  it("advances by code points in both Unigram paths", () => {
    const tokenizer = create_unigram_tokenizer([
      ["<unk>", 0],
      ["👩🏽‍💻", -1],
      ["e\u0301", -1],
      ["x", -1],
    ]);
    const text = "👩🏽‍💻e\u0301x";
    expect(tokenizer.encode(text).ids).toEqual([1, 2, 3]);

    const lattice = new TokenLattice(text);
    (tokenizer.model as Unigram).populate_nodes(lattice);
    expect(lattice.token_ids()).toEqual([1, 2, 3]);
  });

  it("selects the best-scoring path with overlapping Unicode tokens", () => {
    const unigram = new Unigram(
      {
        type: "Unigram",
        unk_id: 0,
        vocab: [
          ["<unk>", -10],
          ["🙂", -1],
          ["🙂a", -0.05],
          ["a", -1],
          ["ab", -0.3],
          ["abc", -0.2],
          ["b", -1],
          ["bc", -0.4],
          ["c", -1],
        ],
      },
      "</s>",
    );

    expect(unigram.encode(["🙂abc🙂a"])).toEqual(["🙂a", "bc", "🙂a"]);
    expect(unigram.encode(["x"])).toEqual(["x"]);
  });

  it("accepts any object with CharTrie's public members as its trie", () => {
    // Type-checked by ts-jest: `trie` is typed by CharTrie's public members, not the class.
    class Wrapper {
      private readonly inner = new CharTrie();
      get root(): CharTrieNode {
        return this.inner.root;
      }
      set root(node: CharTrieNode) {
        this.inner.root = node;
      }
      extend(texts: string[]): void {
        this.inner.extend(texts);
      }
      push(text: string): void {
        this.inner.push(text);
      }
      common_prefix_search(chars: string[], start = 0): Generator<string> {
        return this.inner.common_prefix_search(chars, start);
      }
    }

    const unigram = new Unigram(
      {
        type: "Unigram",
        unk_id: 0,
        vocab: [
          ["<unk>", -10],
          ["a", -1],
          ["ab", -0.3],
        ],
      },
      "</s>",
    );
    const wrapper = new Wrapper();
    wrapper.extend(unigram.vocab);
    unigram.trie = wrapper;

    expect(unigram.encode(["ab"])).toEqual(["ab"]);
  });

  it("works through a Proxy around its trie", () => {
    const unigram = new Unigram(
      {
        type: "Unigram",
        unk_id: 0,
        vocab: [
          ["<unk>", -10],
          ["a", -1],
          ["ab", -0.3],
          ["b", -1],
        ],
      },
      "</s>",
    );
    unigram.trie = new Proxy(unigram.trie, {});

    expect(unigram.encode(["ab"])).toEqual(["ab"]);
    unigram.trie.push("ba");
    expect([...unigram.trie.common_prefix_search(["b", "a"])]).toEqual(["b", "ba"]);
    expect(unigram.trie.root.children.has("b")).toBe(true);
    expect(unigram.encode(["ab"])).toEqual(["ab"]);
  });

  it("tokenizes long inputs without quadratic suffix materialization", () => {
    const vocab: Array<[string, number]> = [["<unk>", -10]];
    for (const c of "abcdefghij") {
      vocab.push([c, -1]);
    }
    for (const c1 of "abcdefghij") {
      for (const c2 of "abcdefghij") {
        vocab.push([`${c1}${c2}`, -0.5]);
      }
    }
    const unigram = new Unigram({ type: "Unigram", unk_id: 0, vocab }, "</s>");

    const text = "abcdefghij".repeat(5000); // 50,000 characters
    expect(unigram.encode([text])).toHaveLength(25000);
  }, 5000); // NOTE: 5 seconds
});

describe("Unigram search matches a simple reference", () => {
  type Vocab = TokenizerConfigUnigramModel["vocab"];

  /** Tries every piece at every position. Keeps the first of equal paths. */
  const reference = (vocab: Vocab, unk_score: number, text: string): string[] => {
    const scores = new Map(vocab);
    const chars = Array.from(text);
    const best: { score: number; path: string[] }[] = [{ score: 0, path: [] }];
    for (let start = 0; start < chars.length; ++start) {
      for (let end = start + 1; end <= chars.length; ++end) {
        const piece = chars.slice(start, end).join("");
        if (!scores.has(piece) && end > start + 1) continue;
        const score = best[start].score + (scores.get(piece) ?? unk_score);
        if (!best[end] || score > best[end].score) {
          best[end] = { score, path: [...best[start].path, piece] };
        }
      }
    }
    return best[chars.length].path;
  };

  let seed = 1;
  const random = (n: number) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    return Math.floor((seed / 2 ** 32) * n);
  };
  // The two emoji share their first UTF-16 unit, which also appears on its own.
  const ALPHABET = ["a", "b", "c", "é", "寿", "🙂", "🙃", "\uD83D", "\uDE42"];
  const random_text = (max_length: number) => Array.from({ length: random(max_length + 1) }, () => ALPHABET[random(ALPHABET.length)]).join("");
  // Few distinct scores, so that many paths tie. Some entries are repeated or empty.
  const random_vocab = (size: number): Vocab => [["<unk>", 0], ...Array.from({ length: size }, (): [string, number] => [random_text(4), -random(8) / 2])];

  const create_model = (vocab: Vocab) => {
    const model = new Unigram({ type: "Unigram", unk_id: 0, vocab }, "</s>");
    model.fuse_unk = false; // Keep unknown characters apart, to compare the whole path.
    return model;
  };

  it.each([5, 40, 400, 3000])("for random vocabularies with %d entries", (size) => {
    for (let i = 0; i < 10; ++i) {
      const vocab = random_vocab(size);
      const model = create_model(vocab);
      for (let j = 0; j < 40; ++j) {
        const text = random_text(30);
        const expected = reference(vocab, model.unk_score, text);
        expect(model.tokenize(text)).toEqual(expected);

        const lattice = new TokenLattice(text);
        model.populate_nodes(lattice);
        expect(lattice.tokens()).toEqual(expected);
      }
    }
  });

  it("after scores are edited", () => {
    const vocab = random_vocab(200);
    const model = create_model(vocab);
    // A repeated token uses the score of its last entry.
    for (let i = 1; i < vocab.length; ++i) model.scores[i] = vocab[i][1] = -random(8) / 2;
    model.unk_score = -1;
    for (let j = 0; j < 100; ++j) {
      const text = random_text(30);
      expect(model.tokenize(text)).toEqual(reference(vocab, -1, text));
    }
  });

  describe("after the trie is changed", () => {
    const vocab: Vocab = [
      ["<unk>", 0],
      ["a", -1],
      ["b", -1],
      ["🙂", -1],
      ["ab", -1],
      ["b🙂", -1.5],
      ["ab🙂", -4],
    ];
    const without = (...tokens: string[]) => vocab.filter(([token]) => !tokens.includes(token));
    const expect_reference = (model: Unigram, expected_vocab: Vocab) => {
      for (const text of ["", "ab", "ab🙂", "b🙂ab", "xab🙂🙂x", "aab🙂b"]) {
        expect(model.tokenize(text)).toEqual(reference(expected_vocab, model.unk_score, text));
      }
    };

    it("by storing a token again", () => {
      const model = create_model(vocab);
      model.trie.push("ab");
      expect_reference(model, vocab);
      model.trie.extend(["a", "b🙂"]);
      expect_reference(model, vocab);
    });

    it("by reading or editing its root", () => {
      const model = create_model(vocab);
      const { root } = model.trie;
      expect_reference(model, vocab);
      root.children.get("a")!.children.delete("b");
      expect_reference(model, without("ab", "ab🙂"));
    });

    it("by assigning one with fewer tokens", () => {
      const model = create_model(vocab);
      model.trie = new CharTrie();
      model.trie.extend(["a", "b", "🙂", "b🙂"]);
      expect_reference(model, without("ab", "ab🙂"));
    });

    it("by assigning the trie of a model with other IDs", () => {
      const model = create_model(vocab);
      // There, "b🙂" has the ID that this model gives to "ab🙂", which has a much lower score.
      model.trie = create_model([...without("ab", "b🙂", "ab🙂"), ["c", 0], ["d", 0], ["b🙂", 0]]).trie;
      expect_reference(model, without("ab", "ab🙂"));
    });

    it.each(["instance", "prototype"])("by overriding its search on the %s", (target) => {
      const model = create_model(vocab);
      const owner = target === "prototype" ? CharTrie.prototype : model.trie;
      const search = CharTrie.prototype.common_prefix_search;
      const override = import.meta.jest.spyOn(owner, "common_prefix_search").mockImplementation(function* (this: CharTrie, chars: string[], start?: number) {
        for (const token of search.call(this, chars, start)) {
          if (!token.startsWith("ab")) yield token;
        }
      });
      try {
        expect_reference(model, without("ab", "ab🙂"));
      } finally {
        override.mockRestore();
      }
      expect_reference(model, vocab);
    });
  });

  it("when an added token takes over the text of a vocabulary entry", () => {
    const tokenizer = create_unigram_tokenizer(
      [
        ["<unk>", 0],
        ["a", -1],
        ["b", -1],
        ["ab", -1],
      ],
      {},
      { normalizer: { type: "Lowercase" }, added_tokens: [{ id: 9, content: "ab", single_word: false, lstrip: false, rstrip: false, normalized: false, special: true }] },
    );
    // The added token matches "ab" only. The model still finds its own entry in "AB".
    expect(tokenizer.encode("ab").ids).toEqual([9]);
    expect(tokenizer.encode("AB").ids).toEqual([3]);
    expect(tokenizer.encode("aABab").ids).toEqual([1, 3, 9]);
  });
});

// Expected values were generated with Python `tokenizers` 0.23.3.
describe("Unigram byte fallback", () => {
  const create_tokenizer = (byte_fallback?: boolean, byte_tokens: string[] = ALL_BYTE_TOKENS) => {
    const tokenizerJson: TokenizerJSON = {
      version: "1.0",
      added_tokens: [
        {
          id: 0,
          content: "<unk>",
          single_word: false,
          lstrip: false,
          rstrip: false,
          normalized: false,
          special: true,
        },
      ],
      normalizer: null,
      pre_tokenizer: { type: "Metaspace", replacement: "▁", prepend_scheme: "always" },
      post_processor: null,
      decoder: {
        type: "Sequence",
        decoders: [{ type: "Metaspace", replacement: "▁", prepend_scheme: "always" }, { type: "ByteFallback" }, { type: "Fuse" }],
      },
      model: {
        type: "Unigram",
        unk_id: 0,
        byte_fallback,
        vocab: [
          ["<unk>", 0],
          ["▁", -2],
          ["a", -2],
          ["b", -2],
          ["ab", -1.5],
          ["▁ab", -1],
          // Byte token ids start at 6
          ...byte_vocab(byte_tokens),
        ],
      },
    };
    return new Tokenizer(tokenizerJson, { unk_token: "<unk>" });
  };

  it.each([true, false, undefined])("leaves known text unchanged (byte_fallback: %s)", (byte_fallback) => {
    const tokenizer = create_tokenizer(byte_fallback);
    const { ids, tokens } = tokenizer.encode("ab a b");
    expect(tokens).toEqual(["▁ab", "▁", "a", "▁", "b"]);
    expect(ids).toEqual([5, 1, 2, 1, 3]);
    expect(tokenizer.decode(ids)).toEqual("ab a b");
  });

  describe("enabled", () => {
    const tokenizer = create_tokenizer(true);

    it("checks fused pieces without materializing the flat trie", () => {
      const tokenizer = create_unigram_tokenizer([["x", 0], ...byte_vocab(["<0x61>", "<0x78>"])], { byte_fallback: true });
      const model = tokenizer.model as Unigram;
      model.trie = new Proxy(model.trie, {
        get(target, key, receiver) {
          if (key === "root") throw new Error("Byte fallback read trie.root");
          return Reflect.get(target, key, receiver);
        },
      });
      expect(tokenizer.encode("aa").ids).toEqual([1, 1]);
      expect(tokenizer.encode("x").ids).toEqual([0]);
    });

    it.each([false, true])("declines streaming when incomplete UTF-8 can invalidate an entire byte run (in a sequence: %s)", (sequence) => {
      const bytes = { type: "ByteFallback" } as const;
      const tokenizer = create_unigram_tokenizer([["<unk>", 0], ...byte_vocab(["<0x61>", "<0x20>", "<0x62>", "<0xE2>", "<0x82>", "<0xAC>"])], { byte_fallback: true }, { decoder: sequence ? { type: "Sequence", decoders: [bytes, { type: "Fuse" }] } : bytes });
      const { ids } = tokenizer.encode("a b€");
      expect(ids).toEqual([1, 2, 3, 4, 5, 6]);
      expect(tokenizer.decode(ids.slice(0, 3))).toBe("a b");
      expect(tokenizer.decode(ids.slice(0, 4))).toBe("����");
      expect(tokenizer.decode(ids)).toBe("a b€");
      expect(tokenizer.decode_stream()).toBeNull();
    });

    it("emits UTF-8 byte tokens for an unknown piece", () => {
      const { ids, tokens } = tokenizer.encode("a€b");
      expect(tokens).toEqual(["▁", "a", "<0xE2>", "<0x82>", "<0xAC>", "b"]);
      expect(ids).toEqual([1, 2, 232, 136, 178, 3]);
      expect(tokenizer.decode(ids)).toEqual("a€b");
    });

    it("emits byte tokens for each out-of-vocabulary piece", () => {
      const text = "€ £ ° + = # @";
      const { ids, tokens } = tokenizer.encode(text);
      expect(tokens).toEqual(["▁", "<0xE2>", "<0x82>", "<0xAC>", "▁", "<0xC2>", "<0xA3>", "▁", "<0xC2>", "<0xB0>", "▁", "<0x2B>", "▁", "<0x3D>", "▁", "<0x23>", "▁", "<0x40>"]);
      expect(ids).toEqual([1, 232, 136, 178, 1, 200, 169, 1, 200, 182, 1, 49, 1, 67, 1, 41, 1, 70]);
      expect(tokenizer.decode(ids)).toEqual(text);
    });

    it("handles consecutive unknown pieces and characters outside the BMP", () => {
      const text = "ab €£ 🍣ab";
      const { ids, tokens } = tokenizer.encode(text);
      expect(tokens).toEqual(["▁ab", "▁", "<0xE2>", "<0x82>", "<0xAC>", "<0xC2>", "<0xA3>", "▁", "<0xF0>", "<0x9F>", "<0x8D>", "<0xA3>", "ab"]);
      expect(ids).toEqual([5, 1, 232, 136, 178, 200, 169, 1, 246, 165, 147, 169, 4]);
      expect(tokenizer.decode(ids)).toEqual(text);
    });

    it.each(["naïve café", "寿司🍣が好き", "👩‍👩‍👧‍👦 ✨", "ab ₹8 ab", "x\u0301 \u{10FFFF}"])("round-trips %j without unknown tokens", (text) => {
      const { ids } = tokenizer.encode(text);
      expect(ids).not.toContain(0);
      expect(tokenizer.decode(ids)).toEqual(text);
    });

    it("encodes a lone surrogate as the bytes of U+FFFD", () => {
      // TextEncoder replaces unpaired surrogates with U+FFFD during UTF-8 conversion.
      const { ids, tokens } = tokenizer.encode("a\uD83C");
      expect(tokens).toEqual(["▁", "a", "<0xEF>", "<0xBF>", "<0xBD>"]);
      expect(ids).toEqual([1, 2, 245, 197, 195]);
      expect(tokenizer.decode(ids)).toEqual("a\uFFFD");
    });

    it("handles a long run of unknown characters", () => {
      const text = "寿".repeat(50000); // A single fused piece of 150,000 byte tokens
      const { ids } = tokenizer.encode(text);
      expect(ids).toHaveLength(1 + 150000);
      expect(ids.slice(0, 7)).toEqual([1, 235, 181, 197, 235, 181, 197]);
      expect(tokenizer.decode(ids)).toEqual(text);
    }, 5000); // NOTE: 5 seconds

    it("exposes the byte tokens through the model", () => {
      const model = tokenizer.model as Unigram;
      expect(model.byte_fallback).toBe(true);
      expect(model.encode(["a€b", "ab"])).toEqual(["a", "<0xE2>", "<0x82>", "<0xAC>", "b", "ab"]);
    });

    it("keeps a literal unknown token, unless it is fused with unknown pieces", () => {
      const model = tokenizer.model as Unigram;
      expect(model.encode(["a<unk>b"])).toEqual(["a", "<unk>", "b"]);
      expect(model.encode(["€<unk>"])).toEqual(["<0xE2>", "<0x82>", "<0xAC>", "<0x3C>", "<0x75>", "<0x6E>", "<0x6B>", "<0x3E>"]);
    });

    it("keeps a known fused piece when two unknown-id nodes win", () => {
      const tokenizer = create_unigram_tokenizer(
        [
          ["x", 0],
          ["xx", -1],
          ["<0x78>", -10],
        ],
        { byte_fallback: true },
      );
      expect(tokenizer.model.fuse_unk).toBe(true);
      expect(tokenizer.encode("xx").ids).toEqual([1]);
    });
  });

  describe("enabled with missing byte tokens", () => {
    // Only the bytes of "€" are in the vocabulary (ids 6, 7 and 8)
    const tokenizer = create_tokenizer(true, ["<0xE2>", "<0x82>", "<0xAC>"]);

    it("falls back to bytes only when every byte token exists", () => {
      expect(tokenizer.encode("€").ids).toEqual([1, 6, 7, 8]);
      expect(tokenizer.encode("£").ids).toEqual([1, 0]);
    });

    it.each([true, false])("excludes added Unigram bytes from fallback (enabled at construction: %s)", (enabled) => {
      const tokenizer = create_unigram_tokenizer([["<unk>", 0], ...byte_vocab(["<0xE2>", "<0x82>", "<0x61>"])], { byte_fallback: enabled }, { added_tokens: [{ id: 4, content: "<0xAC>", single_word: false, lstrip: false, rstrip: false, normalized: false, special: false }] });
      const model = tokenizer.model as Unigram;
      model.byte_fallback = true;
      expect(tokenizer.encode("a").ids).toEqual([3]);
      expect(tokenizer.encode("<0xAC>").ids).toEqual([4]);
      expect(tokenizer.encode("€").ids).toEqual([0]);
    });

    it("maps a fused unknown piece to a single unknown token", () => {
      const { ids, tokens } = tokenizer.encode("a€£b x€");
      expect(tokens).toEqual(["▁", "a", "€£", "b", "▁", "x€"]);
      expect(ids).toEqual([1, 2, 0, 3, 1, 0]);
    });
  });

  describe.each([
    ["disabled", false],
    ["omitted", undefined],
  ])("%s", (_, byte_fallback) => {
    // The byte tokens are in the vocabulary, but must not be used.
    const tokenizer = create_tokenizer(byte_fallback);

    it("maps unknown pieces to the unknown token", () => {
      const { ids, tokens } = tokenizer.encode("ab €£ 🍣ab");
      expect(tokens).toEqual(["▁ab", "▁", "€£", "▁", "🍣", "ab"]);
      expect(ids).toEqual([5, 1, 0, 1, 0, 4]);
      expect(tokenizer.decode(ids)).toEqual("ab <unk> <unk>ab");

      expect(tokenizer.encode("€ £ ° + = # @").ids).toEqual([1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0]);
    });

    it("does not fall back to bytes in the model", () => {
      const model = tokenizer.model as Unigram;
      expect(model.byte_fallback).toBe(false);
      expect(model.encode(["a€b"])).toEqual(["a", "€", "b"]);
    });
  });

  // Expected values agree between Python `tokenizers` 0.23.3 and 1.0.0-rc.5.
  it("falls back to bytes for unknown text that matches an added token", () => {
    // "zz" is an added token (id 259) but not in the model vocab, so it is unknown to the model.
    const tokenizer = create_unigram_tokenizer([["<unk>", 0], ["a", -2], ["b", -2], ...byte_vocab()], { byte_fallback: true }, { normalizer: { type: "Lowercase" }, added_tokens: [{ id: 259, content: "zz", single_word: false, lstrip: false, rstrip: false, normalized: false, special: false }] });
    expect(tokenizer.encode("ZZ").ids).toEqual([125, 125]);
    expect(tokenizer.encode("zz").ids).toEqual([259]);
    expect(tokenizer.encode("aZZb").ids).toEqual([1, 125, 125, 2]);
    expect(tokenizer.encode("a€b").ids).toEqual([1, 229, 133, 175, 2]);
  });

  it("scores a literal unknown token with its own vocab score", () => {
    // Like Rust, the matched "<unk>" entry keeps its vocab score (0.0), so it beats "<un" + "k>" (-6.0).
    const tokenizer = create_unigram_tokenizer([["<unk>", 0], ["<un", -3], ["k>", -3], ["a", -2], ...byte_vocab()], { byte_fallback: true });
    expect(tokenizer.encode("<unk>").ids).toEqual([0]);
    expect(tokenizer.encode("€<unk>").ids).toEqual([230, 134, 176, 64, 121, 114, 111, 66]); // Bytes of "€<unk>"
  });
});

describe("Unigram added-token identity", () => {
  const flags = { single_word: false, lstrip: false, rstrip: false, special: false };
  const normalizer = { type: "Lowercase" } as const;
  const added_byte = { ...flags, id: 2, content: "<0X61>", normalized: true };
  const create_byte_tokenizer = (components: Omit<TokenizerJSON, "model"> = {}, config: Partial<TokenizerConfig> = {}) =>
    create_unigram_tokenizer(
      [
        ["<unk>", 0],
        ["<0x61>", -10],
      ],
      { byte_fallback: true },
      {
        normalizer,
        added_tokens: [added_byte],
        ...components,
      },
      config,
    );

  it.each([
    ["a", [1]],
    ["<0X61>", [2]],
    ["<0x61>", [2]],
    ["a<0X61>a", [1, 2, 1]],
  ])("keeps the IDs of generated and matched bytes for %j", (text, ids) => {
    const tokenizer = create_byte_tokenizer();
    expect(tokenizer.encode(text).ids).toEqual(ids);
  });

  it("retains the original ID when added-token registration overwrites a model entry", () => {
    const tokenizer = create_byte_tokenizer({
      added_tokens: [{ ...added_byte, content: "<0x61>", normalized: false, special: true }],
    });
    expect(tokenizer.encode("a<0x61>a").ids).toEqual([1, 2, 1]);
    expect(tokenizer.encode("<0X61>").ids).toEqual([1]);
    expect(tokenizer.token_to_id("<0x61>")).toBe(2);
  });

  it.each([
    [[], "<unk> <0x61>"],
    [["<0x61>", "<unk>"], "<0x61>"],
  ])("filters registered specials by ID with additional specials %j", (additional_special_tokens, expected) => {
    const tokenizer = create_byte_tokenizer({ added_tokens: [{ ...added_byte, content: "<0x61>", normalized: false, special: true }] }, { additional_special_tokens });
    expect(tokenizer.token_to_id("<0x61>")).toBe(2);
    expect(tokenizer.decode([1, 2], { skip_special_tokens: true })).toBe("<0x61>");
    expect(tokenizer.decode([1, 2], { skip_special_tokens: false })).toBe("<0x61> <0x61>");
    expect(tokenizer.decode([0, 1, 2], { skip_special_tokens: true })).toBe(expected);
    expect(tokenizer.decode([0, 1, 2], { skip_special_tokens: false })).toBe("<unk> <0x61> <0x61>");
    const stream = tokenizer.decode_stream({ skip_special_tokens: true })!;
    expect(stream.step(99n) + stream.step([1n, 2n]) + stream.finish()).toBe(expected);
  });

  it("truncates ByteLevel pairs without conflating generated and matched byte IDs", () => {
    const tokenizer = create_byte_tokenizer({ post_processor: { type: "ByteLevel" } });
    expect(tokenizer.encode("a<0X61>", { text_pair: "<0X61>a", truncation: true, max_length: 3, return_token_type_ids: true })).toEqual({
      tokens: ["<0x61>", "<0x61>", "<0x61>"],
      ids: [1, 2, 1],
      token_type_ids: [0, 1, 1],
      attention_mask: [1, 1, 1],
    });
  });

  it.each([false, true])("keeps IDs aligned through a pair template (in a processor sequence: %s)", (sequence) => {
    const template: TokenizerJSON["post_processor"] = {
      type: "TemplateProcessing",
      single: [{ Sequence: { id: "A", type_id: 0 } }],
      pair: [{ Sequence: { id: "B", type_id: 1 } }, { SpecialToken: { id: "[SEP]", ids: [3], tokens: ["[SEP]"], type_id: 1 } }, { Sequence: { id: "A", type_id: 0 } }],
    };
    const tokenizer = create_byte_tokenizer({
      added_tokens: [added_byte, { ...flags, id: 3, content: "[SEP]", normalized: false, special: true }],
      post_processor: sequence ? { type: "Sequence", processors: [{ type: "ByteLevel" }, template] } : template,
    });
    const options = { text_pair: "<0X61>", return_token_type_ids: true } as const;
    const expected = {
      tokens: ["<0x61>", "[SEP]", "<0x61>"],
      ids: [2, 3, 1],
      token_type_ids: [1, 1, 0],
      attention_mask: [1, 1, 1],
    };
    expect(tokenizer.encode("a", options)).toEqual(expected);
    expect(tokenizer.encode("a<0X61>", { ...options, truncation: "only_first", max_length: 3 })).toEqual(expected);
    expect(tokenizer.encode("a", { ...options, add_special_tokens: false })).toEqual({
      tokens: ["<0x61>", "<0x61>"],
      ids: [2, 1],
      token_type_ids: [1, 0],
      attention_mask: [1, 1],
    });
  });

  it("allows a custom processor to reorder strings and carry their resolved IDs", () => {
    class ReverseProcessor extends PostProcessor {
      accepts_token_ids = true;

      post_process(tokens: string[], tokens_pair: string[] | null, add_special_tokens: boolean, context?: PostProcessorIds) {
        expect(tokens_pair).toBeNull();
        expect(add_special_tokens).toBe(false);
        expect(tokens.every((token) => typeof token === "string")).toBe(true);
        return { tokens: tokens.reverse(), ids: context?.ids.slice().reverse() };
      }
    }

    const tokenizer = create_byte_tokenizer();
    tokenizer.post_processor = new ReverseProcessor({ type: "ByteLevel" });
    expect(tokenizer.tokenize("a<0X61>")).toEqual(["<0x61>", "<0x61>"]);
    expect(tokenizer.encode("a<0X61>", { add_special_tokens: false }).ids).toEqual([2, 1]);
  });

  it("preserves template type IDs through a trailing ByteLevel and an empty sequence", () => {
    const processor = new SequencePostProcessor({
      type: "Sequence",
      processors: [
        {
          type: "TemplateProcessing",
          single: [{ Sequence: { id: "A", type_id: 3 } }],
          pair: [{ Sequence: { id: "B", type_id: 4 } }, { Sequence: { id: "A", type_id: 5 } }, { Sequence: { id: "B", type_id: 6 } }],
        },
        { type: "ByteLevel" },
        { type: "Sequence", processors: [] },
      ],
    });
    const tokenizer = create_byte_tokenizer();
    tokenizer.post_processor = processor;
    const options = { text_pair: "<0X61>", return_token_type_ids: true } as const;
    expect(tokenizer.encode("a", options)).toEqual({
      tokens: ["<0x61>", "<0x61>", "<0x61>"],
      ids: [2, 1, 2],
      token_type_ids: [4, 5, 6],
      attention_mask: [1, 1, 1],
    });
    expect(processor(["a"], ["b"])).toMatchObject({ tokens: ["b", "a", "b"], token_type_ids: [4, 5, 6] });
    expect(processor.post_process(["a"])).toMatchObject({ tokens: ["a"], token_type_ids: [3] });
  });

  it("preserves the receiver and arguments of a proxied ByteLevel for tokenize and encode", () => {
    const tokenizer = create_byte_tokenizer({ post_processor: { type: "ByteLevel" } });
    const calls: number[] = [];
    tokenizer.post_processor = new Proxy(tokenizer.post_processor, {
      apply(target, receiver, args) {
        calls.push(args.length);
        expect(receiver).toBe(args.length === 3 ? tokenizer : undefined);
        return Reflect.apply(target, receiver, args);
      },
    });
    expect(tokenizer.tokenize("a<0X61>")).toEqual(["<0x61>", "<0x61>"]);
    expect(tokenizer.encode("a<0X61>").ids).toEqual([1, 2]);
    expect(calls).toEqual([3, 4]);
  });

  it.each([
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ])("preserves getter-backed processor output (ID-aware: %s, in a sequence: %s)", (id_aware, nested) => {
    class GetterOutput {
      constructor(
        private readonly first: string[],
        private readonly second: string[],
        public readonly ids?: number[],
        public readonly ids_pair?: number[],
      ) {}

      get tokens() {
        return this.first;
      }

      get tokens_pair() {
        return this.second;
      }
    }

    class GetterProcessor extends PostProcessor {
      accepts_token_ids = id_aware;

      post_process(tokens: string[], tokens_pair: string[], add_special_tokens: boolean, context?: PostProcessorIds) {
        expect(add_special_tokens).toBe(true);
        expect(context !== undefined).toBe(id_aware);
        return new GetterOutput(tokens, tokens_pair, context?.ids, context?.ids_pair);
      }
    }

    const tokenizer = create_unigram_tokenizer([
      ["<unk>", 0],
      ["a", -1],
      ["b", -1],
    ]);
    const processor = new GetterProcessor({ type: "ByteLevel" });
    if (!nested) {
      tokenizer.post_processor = processor;
      expect(tokenizer.encode("a")).toEqual({ tokens: ["a"], ids: [1], attention_mask: [1] });
      return;
    }

    const sequence = new SequencePostProcessor({
      type: "Sequence",
      processors: [
        {
          type: "TemplateProcessing",
          single: [{ Sequence: { id: "A", type_id: 0 } }],
          pair: [{ Sequence: { id: "B", type_id: 1 } }, { Sequence: { id: "A", type_id: 0 } }],
        },
      ],
    });
    sequence.processors.unshift(processor);
    tokenizer.post_processor = sequence;
    expect(tokenizer.encode("a", { text_pair: "b", return_token_type_ids: true })).toEqual({
      tokens: ["b", "a"],
      ids: [2, 1],
      token_type_ids: [1, 0],
      attention_mask: [1, 1],
    });
  });

  it.each([
    ["identity", false],
    ["identity", true],
    ["slice", false],
    ["slice", true],
    ["structuredClone", false],
    ["structuredClone", true],
  ])("preserves IDs through a legacy %s processor (in a sequence: %s)", (mode, nested) => {
    const copy = (tokens: string[]) => {
      if (mode === "slice") return tokens.slice();
      if (mode === "structuredClone") return structuredClone(tokens);
      return tokens;
    };

    class CopyProcessor extends PostProcessor {
      post_process(tokens: string[], tokens_pair: string[]) {
        expect(arguments).toHaveLength(3);
        return { tokens: copy(tokens), tokens_pair: tokens_pair == null ? tokens_pair : copy(tokens_pair) };
      }
    }

    const tokenizer = create_byte_tokenizer();
    const processor = new CopyProcessor({ type: "ByteLevel" });
    const sequence = new SequencePostProcessor({
      type: "Sequence",
      processors: [
        {
          type: "TemplateProcessing",
          single: [{ Sequence: { id: "A", type_id: 0 } }],
          pair: [{ Sequence: { id: "B", type_id: 1 } }, { Sequence: { id: "A", type_id: 0 } }],
        },
      ],
    });
    sequence.processors.unshift(processor);
    tokenizer.post_processor = nested ? sequence : processor;
    expect(tokenizer.tokenize("a<0X61>a")).toEqual(["<0x61>", "<0x61>", "<0x61>"]);
    expect(tokenizer.encode("a<0X61>a")).toEqual({
      tokens: ["<0x61>", "<0x61>", "<0x61>"],
      ids: [1, 2, 1],
      attention_mask: [1, 1, 1],
    });
    if (nested) {
      expect(tokenizer.encode("a", { text_pair: "<0X61>", return_token_type_ids: true })).toEqual({
        tokens: ["<0x61>", "<0x61>"],
        ids: [2, 1],
        token_type_ids: [1, 0],
        attention_mask: [1, 1],
      });
    }
  });

  it("retains IDs from the original arrays when a legacy processor swaps the pair", () => {
    class SwapProcessor extends PostProcessor {
      post_process(tokens: string[], tokens_pair: string[]) {
        return { tokens: tokens_pair, tokens_pair: tokens };
      }
    }

    const tokenizer = create_byte_tokenizer();
    const swap = new SwapProcessor({ type: "ByteLevel" });
    tokenizer.post_processor = swap;
    expect(tokenizer.encode("a", { text_pair: "<0X61>" }).ids).toEqual([2, 1]);

    const sequence = new SequencePostProcessor({
      type: "Sequence",
      processors: [
        {
          type: "TemplateProcessing",
          single: [],
          pair: [{ Sequence: { id: "B", type_id: 1 } }, { Sequence: { id: "A", type_id: 0 } }],
        },
      ],
    });
    sequence.processors.unshift(swap);
    tokenizer.post_processor = sequence;
    expect(tokenizer.encode("a", { text_pair: "<0X61>", return_token_type_ids: true })).toEqual({
      tokens: ["<0x61>", "<0x61>"],
      ids: [1, 2],
      token_type_ids: [1, 0],
      attention_mask: [1, 1],
    });
  });

  it.each([
    [(tokens: string[]) => tokens.slice().reverse(), ["b", "a"], [2, 1]],
    [(tokens: string[]) => tokens.slice(1), ["b"], [2]],
    [(tokens: string[]) => tokens.reverse(), ["b", "a"], [2, 1]],
  ])("resolves edited legacy processor output in its new order (%#)", (edit, tokens, ids) => {
    class LegacyProcessor extends ByteLevelPostProcessor {
      override post_process(...args: Parameters<ByteLevelPostProcessor["post_process"]>) {
        const result = super.post_process(...args);
        result.tokens = edit(result.tokens);
        return result;
      }
    }

    const tokenizer = create_unigram_tokenizer([
      ["<unk>", 0],
      ["a", -1],
      ["b", -1],
    ]);
    tokenizer.post_processor = new LegacyProcessor({ type: "ByteLevel" });
    expect(tokenizer.encode("ab")).toEqual({ tokens, ids, attention_mask: ids.map(() => 1) });
  });

  it.each([false, true])("rejects misaligned processor metadata (in a sequence: %s)", (nested) => {
    class InvalidMetadata extends PostProcessor {
      accepts_token_ids = true;

      post_process(tokens: string[], pair: string[]) {
        return { tokens, tokens_pair: pair, ids: [9, 9], ids_pair: [9, 9], token_type_ids: [9, 9] };
      }
    }

    const tokenizer = create_unigram_tokenizer([
      ["<unk>", 0],
      ["a", -1],
      ["b", -1],
    ]);
    const invalid = new InvalidMetadata({ type: "ByteLevel" });
    const sequence = new SequencePostProcessor({
      type: "Sequence",
      processors: [
        {
          type: "TemplateProcessing",
          single: [],
          pair: [{ Sequence: { id: "B", type_id: 1 } }, { Sequence: { id: "A", type_id: 0 } }],
        },
      ],
    });
    sequence.processors.unshift(invalid);
    tokenizer.post_processor = nested ? sequence : invalid;
    expect(tokenizer.encode("a", { text_pair: "b", return_token_type_ids: true })).toEqual(nested ? { tokens: ["b", "a"], ids: [2, 1], token_type_ids: [1, 0], attention_mask: [1, 1] } : { tokens: ["a", "b"], ids: [1, 2], token_type_ids: [0, 1], attention_mask: [1, 1] });
  });

  it.each([false, true])("keeps explicit template IDs and reserves space for each token (inline: %s)", (inline) => {
    const special = { id: "prefix", ids: [1, 0], tokens: ["<0x61>", "<unk>"] };
    const tokenizer = create_byte_tokenizer({
      post_processor: {
        type: "TemplateProcessing",
        single: [{ SpecialToken: { ...(inline ? special : { id: special.id }), type_id: 1 } }, { Sequence: { id: "A", type_id: 0 } }],
        pair: [],
        special_tokens: inline ? undefined : { prefix: special },
      },
    });
    const text = "<0X61>a";
    expect(tokenizer.tokenize(text, { add_special_tokens: true })).toEqual(["<0x61>", "<unk>", "<0x61>", "<0x61>"]);
    expect(tokenizer.encode(text, { truncation: true, max_length: 3, return_token_type_ids: true })).toEqual({
      tokens: ["<0x61>", "<unk>", "<0x61>"],
      ids: [1, 0, 2],
      token_type_ids: [1, 1, 0],
      attention_mask: [1, 1, 1],
    });
    expect(tokenizer.encode(text, { add_special_tokens: false }).ids).toEqual([2, 1]);
  });

  it.each(["BertProcessing", "RobertaProcessing"] as const)("uses configured special-token IDs in %s", (type) => {
    const tokenizer = create_byte_tokenizer({
      added_tokens: [added_byte, { ...flags, id: 3, content: "[SEP]", normalized: false, special: true }],
      post_processor: { type, cls: ["<0x61>", 1], sep: ["[SEP]", 3] },
    });
    expect(tokenizer.encode("a").ids).toEqual([1, 1, 3]);
    expect(tokenizer.encode("a", { add_special_tokens: false }).ids).toEqual([1]);
    const paired = tokenizer.encode("a", { text_pair: "<0X61>", return_token_type_ids: true });
    expect(paired.ids).toEqual(type === "BertProcessing" ? [1, 1, 3, 2, 3] : [1, 1, 3, 3, 2, 3]);
    expect(paired.token_type_ids).toEqual(type === "BertProcessing" ? [0, 0, 0, 1, 1] : [0, 0, 0, 0, 0, 0]);
    expect(paired.attention_mask).toEqual(paired.ids.map(() => 1));
    expect(tokenizer.encode("a", { text_pair: "<0X61>", return_token_type_ids: true, add_special_tokens: false })).toEqual({
      tokens: ["<0x61>", "<0x61>"],
      ids: [1, 2],
      token_type_ids: type === "BertProcessing" ? [0, 1] : [0, 0],
      attention_mask: [1, 1],
    });

    const zero = create_byte_tokenizer({ post_processor: { type, cls: ["<0x61>", 0], sep: ["<unk>", 0] } });
    expect(zero.encode("a").ids).toEqual([0, 1, 0]);
  });

  it("applies whitespace flags only to a match in the token's own phase", () => {
    const tokenizer = create_unigram_tokenizer(
      [["<unk>", 0], ...byte_vocab()],
      { byte_fallback: true },
      {
        normalizer,
        added_tokens: [
          { ...flags, id: 257, content: "zz", normalized: false, lstrip: true, rstrip: true },
          { ...flags, id: 258, content: " ", normalized: true },
        ],
      },
    );
    expect(tokenizer.encode(" ZZ ").ids).toEqual([258, 123, 123, 258]);
    expect(tokenizer.encode(" zz ").ids).toEqual([257]);
  });
});

describe("Added-token whitespace", () => {
  const added_tokens = [
    { id: 1, content: "X", normalized: false, rstrip: true },
    { id: 2, content: " ", normalized: false },
    { id: 3, content: " Y", normalized: false },
    { id: 4, content: "Y", normalized: false },
    { id: 5, content: "Z", normalized: false, lstrip: true },
  ];
  const tokenizer = create_unigram_tokenizer([["<unk>", 0]], {}, { added_tokens });

  // Python tokenizers 1.0.0 consumes trailing whitespace before the next
  // match. Version 0.23.3 could also emit tokens overlapping that whitespace.
  it.each([
    ["X ", ["X"], [1]],
    ["X   ", ["X"], [1]],
    ["X Y", ["X", "Y"], [1, 4]],
    ["X   Y", ["X", "Y"], [1, 4]],
    [" Y", [" Y"], [3]],
    ["XY", ["X", "Y"], [1, 4]],
    ["X  X", ["X", "X"], [1, 1]],
    [" Z", [" ", "Z"], [2, 5]],
    ["   Z", [" ", " ", " ", "Z"], [2, 2, 2, 5]],
    ["\tZ", ["Z"], [5]],
    ["X Z", ["X", "Z"], [1, 5]],
    ["X\t Y", ["X", "Y"], [1, 4]],
    ["X\nY", ["X", "Y"], [1, 4]],
    ["X \t Y", ["X", "Y"], [1, 4]],
  ] as const)("matches %j from left to right", (text, tokens, ids) => {
    expect(tokenizer.encode(text)).toMatchObject({ tokens, ids });
  });

  it("applies rstrip only after choosing the longest complete match", () => {
    const tokenizer = create_unigram_tokenizer([["<unk>", 0]], {}, { added_tokens: [...added_tokens, { id: 6, content: "X Y", normalized: false }] });
    expect(tokenizer.encode("X Y").ids).toEqual([6]);
    expect(tokenizer.encode("X Z").ids).toEqual([1, 5]);
  });

  it("checks single_word on the original boundaries before stripping either side", () => {
    const token = { id: 3, content: "X", normalized: false, single_word: true, lstrip: true, rstrip: true };
    const tokenizer = create_unigram_tokenizer(
      [
        ["<unk>", 0],
        ["a", -1],
        [" ", -1],
      ],
      {},
      { added_tokens: [token] },
    );
    expect(tokenizer.encode("a X a").ids).toEqual([1, 3, 1]);
    expect(tokenizer.encode("aX a").ids).toEqual([1, 0, 2, 1]);
    expect(tokenizer.encode("a Xa").ids).toEqual([1, 2, 0, 1]);
    // Deseret letters occupy two UTF-16 code units. Emoji are not word characters.
    expect(tokenizer.encode("𐐀X a").ids).toEqual([0, 2, 1]);
    expect(tokenizer.encode("a X𐐀").ids).toEqual([1, 2, 0]);
    expect(tokenizer.encode("🙂X a").ids).toEqual([0, 3, 1]);
    expect(tokenizer.encode("a X🙂").ids).toEqual([1, 3, 0]);
    expect(tokenizer.encode("𐐀 X 𐐀").ids).toEqual([0, 3, 0]);
    expect(tokenizer.encode("X").ids).toEqual([3]);
    expect(tokenizer.encode("a X\u0301").ids).toEqual([1, 2, 0]);
  });

  it("allows matches next to letters on either side when single_word is false", () => {
    const token = { id: 3, content: "X", normalized: false, single_word: false, lstrip: true, rstrip: true };
    const tokenizer = create_unigram_tokenizer(
      [
        ["<unk>", 0],
        ["a", -1],
        [" ", -1],
      ],
      {},
      { added_tokens: [token] },
    );
    expect(tokenizer.encode("𐐀X a").ids).toEqual([0, 3, 1]);
    expect(tokenizer.encode("a X𐐀").ids).toEqual([1, 3, 0]);
    expect(tokenizer.encode("🙂X a").ids).toEqual([0, 3, 1]);
    expect(tokenizer.encode("aX a").ids).toEqual([1, 3, 1]);
  });

  it("can find a token with rstrip inside a rejected single_word match", () => {
    const tokenizer = create_unigram_tokenizer(
      [
        ["<unk>", 0],
        ["a", -1],
        [" ", -1],
      ],
      {},
      {
        added_tokens: [
          { id: 3, content: "XY", normalized: false, single_word: true, rstrip: true },
          { id: 4, content: "Y", normalized: false, rstrip: true },
        ],
      },
    );
    expect(tokenizer.encode("XY a").ids).toEqual([3, 1]);
    expect(tokenizer.encode("aXY a").ids).toEqual([1, 0, 4, 1]);
  });

  it.each([
    ["x", "X", [1, 4]],
    ["X", "x", [1, 3, 4]],
  ] as const)("uses the lower ID and its rstrip flag when %j and %j normalize identically", (first, second, ids) => {
    const vocab: Array<[string, number]> = [
      ["<unk>", 0],
      [first, -1],
      [second, -1],
      [" ", -1],
      ["a", -1],
    ];
    const tokens = [first, second].map((content, i) => ({ id: i + 1, content, normalized: true, rstrip: content === "x" }));
    for (const added_tokens of [tokens, tokens.slice().reverse()]) {
      const tokenizer = create_unigram_tokenizer(vocab, {}, { normalizer: { type: "Lowercase" }, added_tokens });
      expect(tokenizer.encode("X a").ids).toEqual(ids);
      expect(tokenizer.encode("x a").ids).toEqual(ids);
    }
  });

  it("resolves the same ID for a normalized match and a template lookup by spelling", () => {
    const tokenizer = create_unigram_tokenizer(
      [
        ["<unk>", 0],
        ["X", -1],
        ["x", -1],
        [" ", -1],
      ],
      {},
      {
        normalizer: { type: "Lowercase" },
        added_tokens: [
          { id: 1, content: "X", normalized: true, rstrip: true },
          { id: 2, content: "x", normalized: true },
        ],
        post_processor: {
          type: "TemplateProcessing",
          single: [{ Sequence: { id: "A", type_id: 0 } }, { SpecialToken: { id: "x", type_id: 0 } }],
          pair: [],
        },
      },
    );
    expect(tokenizer.encode("X ")).toMatchObject({ tokens: ["x", "x"], ids: [1, 1] });
  });

  describe.each([false, true])("preserves normalized template aliases (reverse=%s)", (reverse) => {
    it.each([
      { normalized: true, spelling: "_x", expectedId: 1 },
      { normalized: false, spelling: "_x", expectedId: 2 },
      { normalized: true, spelling: "x", expectedId: 1 },
    ])("appends $spelling with ID $expectedId", ({ normalized, spelling, expectedId }) => {
      const added_tokens = [
        { id: 1, content: "x", normalized: true },
        { id: 2, content: "_x", normalized },
      ];
      const tokenizer = create_unigram_tokenizer(
        [
          ["<unk>", 0],
          ["x", -1],
          ["_x", -1],
        ],
        {},
        {
          normalizer: { type: "Prepend", prepend: "_" },
          added_tokens: reverse ? added_tokens.reverse() : added_tokens,
          post_processor: {
            type: "TemplateProcessing",
            single: [{ Sequence: { id: "A", type_id: 0 } }, { SpecialToken: { id: spelling, type_id: 0 } }],
            pair: [],
          },
        },
      );
      expect(tokenizer.encode("x")).toMatchObject({ tokens: ["_x", spelling], ids: [1, expectedId] });
    });
  });

  it("resumes matching after the normalized spelling and its trailing whitespace", () => {
    const tokenizer = create_unigram_tokenizer(
      [["<unk>", 0]],
      {},
      {
        normalizer: { type: "Lowercase" },
        added_tokens: [
          { id: 1, content: "İ", normalized: true, rstrip: true },
          { id: 2, content: " Y", normalized: true },
          { id: 3, content: "Y", normalized: true },
          { id: 4, content: "YZ", normalized: true },
        ],
      },
    );
    // Lowercasing İ expands it to two code points.
    expect(tokenizer.encode("İ YZ")).toMatchObject({ tokens: ["i\u0307", "yz"], ids: [1, 4] });
    expect(tokenizer.encode("i\u0307 YZ").ids).toEqual([1, 4]);
    expect(tokenizer.tokenize("İ YZ")).toEqual(["i\u0307", "yz"]);
  });

  it("passes unmatched text after rstrip to the model for byte fallback", () => {
    const tokenizer = create_unigram_tokenizer(
      [
        ["<unk>", 0],
        ["<0x61>", -10],
      ],
      { byte_fallback: true },
      {
        added_tokens: [
          { id: 2, content: "X", normalized: false, rstrip: true },
          { id: 3, content: " a", normalized: false },
        ],
      },
    );
    expect(tokenizer.encode(" a")).toMatchObject({ tokens: [" a"], ids: [3] });
    expect(tokenizer.encode("X a")).toMatchObject({ tokens: ["X", "<0x61>"], ids: [2, 1] });
  });

  it.each([
    [false, [1], [1]],
    [true, [1, 2], [1, 2, 2]],
  ] as const)("gives raw matches priority without a normalizer when X.normalized is %j", (normalized, one, two) => {
    const tokenizer = create_unigram_tokenizer(
      [["<unk>", 0]],
      {},
      {
        added_tokens: [
          { id: 1, content: "X", normalized, rstrip: true },
          { id: 2, content: " ", normalized: !normalized },
        ],
      },
    );
    expect(tokenizer.encode("X ").ids).toEqual(one);
    expect(tokenizer.encode("X  ").ids).toEqual(two);
  });

  it("does not prepend a Metaspace after a normalized token consumes whitespace", () => {
    const tokenizer = create_unigram_tokenizer(
      [
        ["<unk>", 0],
        ["a", -1],
        ["▁a", -1],
      ],
      {},
      {
        added_tokens: [{ id: 3, content: "X", normalized: true, rstrip: true }],
        pre_tokenizer: { type: "Metaspace", replacement: "▁", prepend_scheme: "first" },
      },
    );
    expect(tokenizer.encode("a").ids).toEqual([2]);
    expect(tokenizer.encode("X a").ids).toEqual([3, 1]);
  });

  it("protects added tokens from legacy whitespace cleanup without a normalizer", () => {
    const token = { id: 2, content: " X", normalized: true, rstrip: true };
    const tokenizer = create_unigram_tokenizer(
      [
        ["<unk>", 0],
        ["a", -1],
      ],
      {},
      { added_tokens: [token] },
      { remove_space: true, do_lowercase_and_remove_accent: true },
    );
    expect(tokenizer.encode(" X   A ").ids).toEqual([2, 1]);
  });

  it("uses Unicode White_Space for both strip flags", () => {
    expect(tokenizer.encode("X\u0085Y").ids).toEqual([1, 4]);
    expect(tokenizer.encode("\u0085Z").ids).toEqual([5]);
    expect(tokenizer.encode("X\uFEFFZ").ids).toEqual([1, 0, 5]);
  });
});

// Expected token strings follow Python `tokenizers` 0.23.3.
describe("Unigram unknown tokens", () => {
  const VOCAB: Array<[string, number]> = [
    ["<unk>", 0],
    ["a", -1],
  ];
  const SPLIT_CHARS: TokenizerJSON["pre_tokenizer"] = { type: "Split", pattern: { Regex: "." }, behavior: "Isolated", invert: false };

  describe("are fused only within a pre-token", () => {
    it.each([
      ["£¥", [0, 0]],
      ["a££a", [1, 0, 0, 1]],
    ])("with a per-character Split: %j", (text, expected) => {
      const tokenizer = create_unigram_tokenizer(VOCAB, {}, { pre_tokenizer: SPLIT_CHARS });
      expect(tokenizer.encode(text).ids).toEqual(expected);
    });

    const whitespace_tokenizer = create_unigram_tokenizer([...VOCAB, ["b", -1], ["c", -1], ["ab", -0.5], ["bc", -0.5]], {}, { pre_tokenizer: { type: "WhitespaceSplit" } });

    // Unigram keeps the text of each unknown run even though they all share ID 0.
    it.each<[string, string[], number[]]>([
      ["€£ £€", ["€£", "£€"], [0, 0]],
      ["a €£ a", ["a", "€£", "a"], [1, 0, 1]],
      ["a ☃ ☃ b", ["a", "☃", "☃", "b"], [1, 0, 0, 2]],
      ["☃ ☃", ["☃", "☃"], [0, 0]],
      ["☃☃", ["☃☃"], [0]],
      ["a☃☃b ☃", ["a", "☃☃", "b", "☃"], [1, 0, 2, 0]],
      ["☃  ☃\t☃", ["☃", "☃", "☃"], [0, 0, 0]],
      ["x y z", ["x", "y", "z"], [0, 0, 0]],
      ["abc xy ab", ["a", "bc", "xy", "ab"], [1, 5, 0, 4]],
      ["ab éé é c", ["ab", "éé", "é", "c"], [4, 0, 0, 3]],
    ])("with WhitespaceSplit: %j", (text, tokens, ids) => {
      expect(whitespace_tokenizer.encode(text)).toMatchObject({ tokens, ids });
    });

    it("with byte fallback and missing byte tokens", () => {
      // Only the bytes of "€" are in the vocab (ids 2, 3 and 4).
      const tokenizer = create_unigram_tokenizer([...VOCAB, ...byte_vocab(["<0xE2>", "<0x82>", "<0xAC>"])], { byte_fallback: true }, { pre_tokenizer: SPLIT_CHARS });
      expect(tokenizer.encode("€,£").ids).toEqual([2, 3, 4, 0, 0]);
    });
  });

  describe("without an unk_id", () => {
    // No unknown token and no byte tokens, so "€" cannot be encoded.
    const tokenizer = create_unigram_tokenizer(
      [
        ["a", -1],
        ["b", -1],
      ],
      { unk_id: null, byte_fallback: true },
    );

    it("throws for text that cannot be encoded", () => {
      expect(() => tokenizer.encode("a€b")).toThrow("Encountered an unknown token but `unk_id` is missing");
    });

    it("encodes text that is in the vocab", () => {
      expect(tokenizer.encode("ab").ids).toEqual([0, 1]);
    });

    it("allows a known multi-character path without single-character entries", () => {
      // Python 0.23.3 rejects this during path construction; JS only needs
      // unk_id when the selected path actually contains an unknown piece.
      const tokenizer = create_unigram_tokenizer(
        [
          ["ab", 0],
          ["cd", -1],
        ],
        { unk_id: null },
      );
      expect(tokenizer.encode("abcd").ids).toEqual([0, 1]);
      expect(() => tokenizer.encode("abc")).toThrow("`unk_id` is missing");
    });
  });
});
