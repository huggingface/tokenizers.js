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
 * `CharTrie` only builds these when its `root` is read or assigned; until then it keeps its
 * nodes in flat storage.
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
 * Returns the code point of `ch` if it is exactly one character, or `undefined` otherwise.
 *
 * The object tree looked children up by the whole string, so an element of `chars` that holds
 * more or less than one code point never matched. The flat storage keys edges by code point,
 * so it has to rule those out explicitly.
 * @param ch One element of the `chars` passed to `common_prefix_search`.
 * @returns The code point, or `undefined` if `ch` is empty or longer than one code point.
 */
const single_code_point = (ch: string): number | undefined => {
  const code_point = ch.codePointAt(0);
  if (code_point === undefined) return undefined;
  return ch.length === (code_point > 0xffff ? 2 : 1) ? code_point : undefined;
};

/**
 * A trie structure to efficiently store and search for strings.
 *
 * Nodes are held in flat arrays rather than as objects linked by per-node maps. A node is
 * just an integer index: `edges` maps a packed (node, code point) pair to the child index,
 * and `leaf` records which nodes terminate a stored string. For a 128k-entry SentencePiece
 * vocabulary (~278k nodes) this uses roughly a fifth of the memory an object-per-node trie
 * does, because it allocates two arrays and one map in total instead of ~278k objects and
 * ~278k maps.
 *
 * Reading or assigning `root` switches that instance to a tree of `CharTrieNode` objects for
 * good, so callers that use `root` keep the behaviour it always had.
 */
class CharTrie {
  /** Packed `(node, code point)` to child node index. */
  private edges: Map<number, number>;
  /** `1` where the node at that index terminates a stored string. */
  private leaf: Uint8Array;
  /** Number of allocated nodes; index `0` is the root. */
  private size: number;
  /** Whether `root` has been read or assigned, after which `tree` is the only storage. */
  private live: boolean;
  /** The object tree once `live` is set. */
  private tree: CharTrieNode | undefined;

  constructor() {
    this.edges = new Map();
    this.leaf = new Uint8Array(INITIAL_CAPACITY);
    this.size = 1;
    this.live = false;
    this.tree = undefined;
  }

  /**
   * The trie as a tree of `CharTrieNode` objects.
   *
   * The first read or assignment moves this instance onto the object tree for good: later
   * `push` calls add to it, and changes made through it, or a replacement assigned to it,
   * change what `common_prefix_search` finds. That costs the memory the object-per-node
   * storage always did, so nothing in this library touches `root`.
   */
  get root(): CharTrieNode {
    if (!this.live) {
      this.tree = this.build_tree();
      this.go_live();
    }
    return this.tree as CharTrieNode;
  }

  set root(node: CharTrieNode) {
    this.tree = node;
    this.go_live();
  }

  /**
   * Builds the object tree that holds the same strings as the flat storage.
   * @returns The root node.
   */
  private build_tree(): CharTrieNode {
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
    return nodes[0];
  }

  /** Switches to the object tree and frees the flat storage, which is no longer read. */
  private go_live(): void {
    this.live = true;
    this.edges = new Map();
    this.leaf = new Uint8Array(0);
    this.size = 1;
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
    if (this.live) {
      let node = this.tree as CharTrieNode;
      for (const ch of text) {
        let child = node.children.get(ch);
        if (child === undefined) {
          child = CharTrieNode.default();
          node.children.set(ch, child);
        }
        node = child;
      }
      node.is_leaf = true;
      return;
    }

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
    if (this.live) {
      yield* this.tree_prefix_search(chars, start);
      return;
    }

    let node = 0;
    let prefix = "";
    for (let i = start; i < chars.length; ++i) {
      const ch = chars[i];
      const code_point = single_code_point(ch);
      if (code_point === undefined) return;
      prefix += ch;
      const child = this.edges.get(node * CODE_POINT_SHIFT + code_point);
      if (child === undefined) return;
      node = child;
      if (this.leaf[node]) {
        yield prefix;
      }
    }
  }

  /**
   * `common_prefix_search` over the object tree, once `root` has been read or assigned.
   * @param chars The input characters to search.
   * @param start The index to start searching from.
   * @yields Each stored string that is a prefix of `chars` starting at `start`.
   */
  private *tree_prefix_search(
    chars: string[],
    start: number,
  ): Generator<string> {
    let node: CharTrieNode | undefined = this.tree;
    if (node === undefined) return;

    let prefix = "";
    for (let i = start; i < chars.length; ++i) {
      const ch = chars[i];
      prefix += ch;
      node = node.children.get(ch);
      if (node === undefined) return;
      if (node.is_leaf) {
        yield prefix;
      }
    }
  }
}

export default CharTrie;
