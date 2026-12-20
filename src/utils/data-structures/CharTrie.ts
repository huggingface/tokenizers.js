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
 * The object tree looked children up by the whole value, so an element of `chars` that holds
 * more or less than one code point, or is not a string at all (such as `chars[-1]`), never
 * matched. The flat storage keys edges by code point, so it has to rule those out explicitly.
 * @param ch One element of the `chars` passed to `common_prefix_search`.
 * @returns The code point, or `undefined` if `ch` is not a string of exactly one code point.
 */
const single_code_point = (ch: unknown): number | undefined => {
  if (typeof ch !== "string") return undefined;
  const code_point = ch.codePointAt(0);
  if (code_point === undefined) return undefined;
  return ch.length === (code_point > 0xffff ? 2 : 1) ? code_point : undefined;
};

/**
 * Continues a prefix search over the object tree, the way `common_prefix_search` always has.
 * @param node The node reached so far.
 * @param chars The input characters to search.
 * @param start The index of the next character to match.
 * @param prefix The characters matched so far.
 * @yields Each stored string that is a prefix of `chars` starting at the original start.
 */
function* search_tree(
  node: CharTrieNode | undefined,
  chars: string[],
  start: number,
  prefix: string,
): Generator<string> {
  if (node === undefined) return;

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

/**
 * Flat node storage. A node is an integer index: `edges` maps a packed (node, code point)
 * pair to the child index, and `leaf` records which nodes terminate a stored string.
 *
 * It is its own object so that a `common_prefix_search` still iterating when the trie moves
 * to the object tree keeps a handle on it, and can carry on from the node it had reached.
 */
interface FlatNodes {
  /** Packed `(node, code point)` to child node index. */
  edges: Map<number, number>;
  /** `1` where the node at that index terminates a stored string. */
  leaf: Uint8Array;
  /** Number of allocated nodes; index `0` is the root. */
  size: number;
  /**
   * Set when `root` is first read: the `CharTrieNode` built for each node index. A search
   * that was under way switches to these, so it sees what is later pushed or edited through
   * `root`, as it would have on the object tree.
   */
  built?: CharTrieNode[];
}

/**
 * Where a `CharTrie` keeps its nodes: the flat storage until `root` is first read or assigned,
 * the object tree from then on.
 */
interface TrieState {
  flat: FlatNodes | undefined;
  tree: CharTrieNode | undefined;
}

/**
 * A trie structure to efficiently store and search for strings.
 *
 * Nodes are held in flat arrays rather than as objects linked by per-node maps (see
 * `FlatNodes`). For a 128k-entry SentencePiece vocabulary (~278k nodes) this uses roughly a
 * fifth of the memory an object-per-node trie does, because it allocates two arrays and one
 * map in total instead of ~278k objects and ~278k maps.
 *
 * Reading or assigning `root` switches that instance to a tree of `CharTrieNode` objects for
 * good, so callers that use `root` keep the behaviour it always had.
 */
class CharTrie {
  /**
   * The storage, in one object that the constructor attaches and nothing reassigns.
   *
   * It is an ordinary property, made non-enumerable in the constructor, rather than a `#`
   * private field: a `Proxy` around the trie forwards ordinary property reads to it, but has
   * no private fields of its own, so a `#` field would make every method throw. And because
   * the switch to the object tree changes this object rather than the trie's own properties,
   * it still works on a trie that has been passed to `Object.freeze`, as reading `root` did.
   */
  declare private state: TrieState;

  /**
   * The trie as a tree of `CharTrieNode` objects.
   *
   * The first read or assignment moves this instance onto the object tree for good: later
   * `push` calls add to it, and changes made through it, or a replacement assigned to it,
   * change what `common_prefix_search` finds. That costs the memory the object-per-node
   * storage always did, so nothing in this library touches `root`.
   *
   * It is an enumerable own property, as the field it replaces was, so `{ ...trie }` and
   * `Object.keys(trie)` still see `root` (and nothing else). Copying it reads it.
   */
  declare root: CharTrieNode;

  constructor() {
    // Non-enumerable, so `{ ...trie }` and `Object.keys(trie)` see only `root`.
    Object.defineProperties(this, {
      state: {
        // Writable, though nothing reassigns it, so that `Object.isFrozen` stays false for a
        // trie that is only sealed: assigning `root` must keep working there.
        writable: true,
        value: {
          flat: {
            edges: new Map(),
            leaf: new Uint8Array(INITIAL_CAPACITY),
            size: 1,
          },
          tree: undefined,
        },
      },
      root: {
        configurable: true,
        enumerable: true,
        get: (): CharTrieNode => this.read_root(),
        set: (node: CharTrieNode): void => this.assign_root(node),
      },
    });
  }

  /**
   * Moves this instance onto the object tree, if it is not there yet.
   * @returns The root of the object tree.
   */
  private read_root(): CharTrieNode {
    const state = this.state;
    const flat = state.flat;
    if (flat !== undefined) {
      const nodes = build_nodes(flat);
      state.tree = nodes[0];
      state.flat = undefined;
      // Searches still under way continue from `built`; the flat arrays are no longer read.
      flat.built = nodes;
      flat.edges = new Map();
      flat.leaf = new Uint8Array(0);
    }
    return state.tree as CharTrieNode;
  }

  /**
   * Replaces the object tree, moving this instance onto it.
   * @param node The new root.
   */
  private assign_root(node: CharTrieNode): void {
    if (Object.isFrozen(this)) {
      // As assigning to the `root` field of a frozen trie did.
      throw new TypeError(
        "Cannot assign to read only property 'root' of a frozen CharTrie",
      );
    }
    // A search under way keeps reading the flat storage it started on, just as one walking
    // the object tree kept the nodes it had reached when `root` was replaced.
    const state = this.state;
    state.tree = node;
    state.flat = undefined;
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
    // `state` is missing on a copy such as `Object.assign(Object.create(CharTrie.prototype),
    // trie)`, which holds only the `root` it copied. That copy works on its `root`, as it did
    // when `root` was a plain field; so does a trie that has moved to the object tree.
    const flat = this.state?.flat;
    if (flat === undefined) {
      let node = this.root;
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
      let child = flat.edges.get(key);
      if (child === undefined) {
        child = flat.size++;
        reserve(flat, child);
        flat.edges.set(key, child);
      }
      node = child;
    }
    reserve(flat, node);
    flat.leaf[node] = 1;
  }

  /**
   * Searches the trie for stored strings that match `chars` starting at `start`.
   * @param chars The input characters to search.
   * @param start The index to start searching from.
   * @yields Each stored string that is a prefix of `chars` starting at `start`.
   */
  *common_prefix_search(chars: string[], start = 0): Generator<string> {
    // See `push` for when `state` is missing.
    const flat = this.state?.flat;
    if (flat === undefined) {
      yield* search_tree(this.root, chars, start, "");
      return;
    }

    let node = 0;
    let prefix = "";
    for (let i = start; i < chars.length; ++i) {
      // Read before checking `built`: reading `chars[i]` can run a getter that reads `root`.
      const ch = chars[i];
      const built = flat.built;
      if (built !== undefined) {
        // `root` was read while this search was paused at a `yield`, or by that getter.
        // Take this step on the object tree with the `ch` already read, then carry on there.
        prefix += ch;
        const child = built[node].children.get(ch);
        if (child === undefined) return;
        if (child.is_leaf) yield prefix;
        yield* search_tree(child, chars, i + 1, prefix);
        return;
      }
      const code_point = single_code_point(ch);
      if (code_point === undefined) return;
      prefix += ch;
      const child = flat.edges.get(node * CODE_POINT_SHIFT + code_point);
      if (child === undefined) return;
      node = child;
      if (flat.leaf[node]) {
        yield prefix;
      }
    }
  }
}

/**
 * Builds a `CharTrieNode` for every node of the flat storage, linked as the object tree that
 * holds the same strings.
 * @param flat The flat storage.
 * @returns The node built for each index; index `0` is the root.
 */
function build_nodes(flat: FlatNodes): CharTrieNode[] {
  const nodes: CharTrieNode[] = new Array(flat.size);
  for (let i = 0; i < flat.size; ++i) {
    nodes[i] = new CharTrieNode(flat.leaf[i] === 1, new Map());
  }
  // `edges` iterates in insertion order, so each node's children keep the order in which
  // `push` first reached them, as they did when every node owned its own map.
  for (const [key, child] of flat.edges) {
    const parent = Math.floor(key / CODE_POINT_SHIFT);
    const ch = String.fromCodePoint(key - parent * CODE_POINT_SHIFT);
    nodes[parent].children.set(ch, nodes[child]);
  }
  return nodes;
}

/**
 * Grows the leaf flags array so `node` is addressable.
 * @param flat The flat storage.
 * @param node The node index that must fit.
 */
function reserve(flat: FlatNodes, node: number): void {
  if (node < flat.leaf.length) return;
  const grown = new Uint8Array(Math.max(node + 1, flat.leaf.length * 2));
  grown.set(flat.leaf);
  flat.leaf = grown;
}

/**
 * The public members of `CharTrie`. `Unigram.trie` is typed by this rather than by the
 * class, so any object with these members, such as a wrapper, can be assigned to it.
 */
export type CharTrieLike = Pick<CharTrie, keyof CharTrie>;

export default CharTrie;
