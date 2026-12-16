import { Unigram } from "../src";
import CharTrie, { CharTrieNode } from "../src/utils/data-structures/CharTrie";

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

describe("Unigram", () => {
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
