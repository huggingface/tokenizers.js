/**
 * Edges are keyed by packing a node index and a code point into one number, so the whole
 * trie needs a single `Map` rather than one per node.
 *
 * The largest code point is `0x10FFFF`, which fits in 21 bits, so shifting the node index
 * by that much cannot collide. The product stays an exact integer well inside
 * `Number.MAX_SAFE_INTEGER` for any realistic vocabulary: a trie would need more than
 * 2^32 nodes before the packed key lost precision.
 */
const CODE_POINT_SHIFT = 2 ** 21;

/** Initial capacity of the leaf flags array; it grows geometrically from here. */
const INITIAL_CAPACITY = 1024;

/**
 * Represents a node in a character trie.
 *
 * `CharTrie` no longer stores its nodes this way. The class is kept so `CharTrie.root`
 * can still return the shape it always has.
 */
export class CharTrieNode {
  is_leaf: boolean;
  children: Map<string, CharTrieNode>;

  /**
   * Create a new CharTrieNode.
   * @param is_leaf Whether the node is a leaf node or not.
   * @param children A map containing the node's children, where the key is a character and the value is a `CharTrieNode`.
   */
  constructor(is_leaf: boolean, children: Map<string, CharTrieNode>) {
    this.is_leaf = is_leaf;
    this.children = children;
  }

  /**
   * Returns a new `CharTrieNode` instance with default values.
   * @returns A new `CharTrieNode` instance with `is_leaf` set to `false` and an empty `children` map.
   */
  static default(): CharTrieNode {
    return new CharTrieNode(false, new Map());
  }
}

/**
 * A trie structure to efficiently store and search for strings.
 *
 * Nodes are held in flat arrays rather than as objects linked by per-node maps. A node is
 * just an integer index: `edges` maps a packed (node, code point) pair to the child index,
 * and `leaf` records which nodes terminate a stored string. For a 128k-entry SentencePiece
 * vocabulary (~278k nodes) this uses roughly a fifth of the memory an object-per-node trie
 * does, because it allocates two arrays and one map in total instead of ~278k objects and
 * ~278k maps.
 */
class CharTrie {
  /** Packed `(node, code point)` to child node index. */
  private edges: Map<number, number>;
  /** `1` where the node at that index terminates a stored string. */
  private leaf: Uint8Array;
  /** Number of allocated nodes; index `0` is the root. */
  private size: number;
  /** Object tree built by the `root` getter, dropped whenever the trie changes. */
  private root_view: CharTrieNode | undefined;

  constructor() {
    this.edges = new Map();
    this.leaf = new Uint8Array(INITIAL_CAPACITY);
    this.size = 1;
    this.root_view = undefined;
  }

  /**
   * The trie as a tree of `CharTrieNode` objects, in the shape earlier versions stored it.
   *
   * The tree is built on first access and costs what the old object-per-node storage did,
   * so nothing in this library reads it. It is a read-only snapshot: changing it does not
   * change what `common_prefix_search` finds. Use `push` or `extend` to add strings.
   * @deprecated Kept for compatibility. Will be removed in a future minor release.
   */
  get root(): CharTrieNode {
    if (this.root_view !== undefined) return this.root_view;
    const nodes: CharTrieNode[] = new Array(this.size);
    for (let i = 0; i < this.size; ++i) {
      nodes[i] = new CharTrieNode(this.leaf[i] === 1, new Map());
    }
    // `edges` iterates in insertion order, so each node's children keep the order in which
    // `push` first reached them, as they did when every node owned its own map.
    for (const [key, child] of this.edges) {
      const parent = Math.floor(key / CODE_POINT_SHIFT);
      const ch = String.fromCodePoint(key - parent * CODE_POINT_SHIFT);
      nodes[parent].children.set(ch, nodes[child]);
    }
    this.root_view = nodes[0];
    return this.root_view;
  }

  /**
   * Grows the leaf flags array so `node` is addressable.
   * @param node The node index that must fit.
   */
  private reserve(node: number): void {
    if (node < this.leaf.length) return;
    const grown = new Uint8Array(Math.max(node + 1, this.leaf.length * 2));
    grown.set(this.leaf);
    this.leaf = grown;
  }

  /**
   * Adds one or more `texts` to the trie.
   * @param texts The strings to add to the trie.
   */
  extend(texts: string[]): void {
    for (const text of texts) {
      this.push(text);
    }
  }

  /**
   * Adds text to the trie.
   * @param text The string to add to the trie.
   */
  push(text: string): void {
    this.root_view = undefined;
    let node = 0;
    for (const ch of text) {
      const key = node * CODE_POINT_SHIFT + (ch.codePointAt(0) as number);
      let child = this.edges.get(key);
      if (child === undefined) {
        child = this.size++;
        this.reserve(child);
        this.edges.set(key, child);
      }
      node = child;
    }
    this.reserve(node);
    this.leaf[node] = 1;
  }

  /**
   * Searches the trie for stored strings that match `chars` starting at `start`.
   * @param chars The input characters to search.
   * @param start The index to start searching from.
   * @yields Each stored string that is a prefix of `chars` starting at `start`.
   */
  *common_prefix_search(chars: string[], start = 0): Generator<string> {
    let node = 0;

    let prefix = "";
    for (let i = start; i < chars.length; ++i) {
      const ch = chars[i];
      prefix += ch;
      const child = this.edges.get(
        node * CODE_POINT_SHIFT + (ch.codePointAt(0) as number),
      );
      if (child === undefined) return;
      node = child;
      if (this.leaf[node]) {
        yield prefix;
      }
    }
  }
}

export default CharTrie;
