/** The number of entries each node takes in `FlatNodes.nodes`. */
const NODE_SIZE = 3;

/** Initial number of slots, a power of two. The storage grows geometrically from here. */
const INITIAL_SLOTS = 1024;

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
 * matched. The flat storage finds children by code point, so it has to rule those out explicitly.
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
 * Flat node storage. A node is an integer index, and node `0` is the root.
 *
 * It is its own object so that a `common_prefix_search` still iterating when the trie moves
 * to the object tree keeps a handle on it, and can carry on from the node it had reached.
 */
export interface FlatNodes {
  /**
   * Three entries per node: its parent, its code point, and its leaf value. The leaf value is
   * `0` for a node that ends no stored string. Otherwise it is one more than the ID of the
   * string, which is only meaningful while `vocab` is set.
   */
  nodes: Int32Array;
  /**
   * Hash table from a parent and code point to the child. `0` marks an empty slot, as the root
   * is nobody's child. At most half full, so that searches end quickly.
   */
  slots: Int32Array;
  /** Number of allocated nodes, including the root. */
  size: number;
  /** The vocabulary that the leaf values come from, until any other string is stored. */
  vocab?: Map<string, number>;
  /**
   * Set when `root` is first read: the `CharTrieNode` built for each node index. A search
   * that was under way switches to these, so it sees what is later pushed or edited through
   * `root`, as it would have on the object tree.
   */
  built?: CharTrieNode[];
}

/**
 * Finds the slot that holds a child, or the empty slot where it belongs.
 * @param nodes The nodes of the flat storage.
 * @param slots The hash table of the flat storage.
 * @param parent The index of the parent node.
 * @param code_point The code point that leads to the child.
 * @returns The index into `slots`.
 */
export function find_slot(
  nodes: Int32Array,
  slots: Int32Array,
  parent: number,
  code_point: number,
): number {
  const mask = slots.length - 1;
  let hash = Math.imul(parent, 0x9e3779b1) ^ Math.imul(code_point, 0x85ebca6b);
  hash ^= hash >>> 15;
  for (let slot = hash & mask; ; slot = (slot + 1) & mask) {
    const node = NODE_SIZE * slots[slot];
    if (
      node === 0 ||
      (nodes[node] === parent && nodes[node + 1] === code_point)
    ) {
      return slot;
    }
  }
}

/** Returns the leaf value of a node. See `FlatNodes.nodes`. */
export const leaf_value = (nodes: Int32Array, node: number): number =>
  nodes[NODE_SIZE * node + 2];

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
 * Nodes are held in two typed arrays rather than as objects linked by per-node maps (see
 * `FlatNodes`).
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
            nodes: new Int32Array((NODE_SIZE * INITIAL_SLOTS) / 2),
            slots: new Int32Array(INITIAL_SLOTS),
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
   * Creates a trie of all tokens in a vocabulary, which also holds their IDs.
   * @param vocab The vocabulary. Changing the ID of a token later has no effect on the trie.
   * @returns The new trie.
   */
  static from_vocab(vocab: Map<string, number>): CharTrie {
    const trie = new CharTrie();
    const flat = trie.state.flat as FlatNodes;
    for (const [token, id] of vocab) insert(flat, token, id);
    flat.vocab = vocab;
    return trie;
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
      flat.nodes = flat.slots = new Int32Array(0);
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

    insert(flat, text, 0);
    flat.vocab = undefined;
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
      const { nodes, slots } = flat;
      node = slots[find_slot(nodes, slots, node, code_point)];
      if (node === 0) return;
      if (leaf_value(nodes, node) !== 0) {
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
function build_nodes({ nodes, size }: FlatNodes): CharTrieNode[] {
  const built: CharTrieNode[] = new Array(size);
  // Nodes are numbered in the order in which `push` first reached them, so parents come
  // before their children, and children keep the order they had when every node owned a map.
  for (let node = 0; node < size; ++node) {
    built[node] = new CharTrieNode(leaf_value(nodes, node) !== 0, new Map());
    if (node === 0) continue;
    const ch = String.fromCodePoint(nodes[NODE_SIZE * node + 1]);
    built[nodes[NODE_SIZE * node]].children.set(ch, built[node]);
  }
  return built;
}

/**
 * Stores a string in the flat storage.
 * @param flat The flat storage.
 * @param text The string to store.
 * @param id The ID to store with it.
 */
function insert(flat: FlatNodes, text: string, id: number): void {
  let node = 0;
  for (let i = 0; i < text.length; ) {
    const code_point = text.codePointAt(i) as number;
    i += code_point > 0xffff ? 2 : 1;
    const slot = find_slot(flat.nodes, flat.slots, node, code_point);
    let child = flat.slots[slot];
    if (child === 0) {
      child = flat.size++;
      flat.nodes[NODE_SIZE * child] = node;
      flat.nodes[NODE_SIZE * child + 1] = code_point;
      flat.slots[slot] = child;
      if (2 * flat.size === flat.slots.length) grow(flat);
    }
    node = child;
  }
  flat.nodes[NODE_SIZE * node + 2] = id + 1;
}

/** Doubles the capacity of the flat storage. */
function grow(flat: FlatNodes): void {
  const nodes = new Int32Array(2 * flat.nodes.length);
  nodes.set(flat.nodes);
  const slots = new Int32Array(2 * flat.slots.length);
  for (let i = 1; i < flat.size; ++i) {
    const node = NODE_SIZE * i;
    slots[find_slot(nodes, slots, nodes[node], nodes[node + 1])] = i;
  }
  flat.nodes = nodes;
  flat.slots = slots;
}

/**
 * The public members of `CharTrie`. `Unigram.trie` is typed by this rather than by the
 * class, so any object with these members, such as a wrapper, can be assigned to it.
 */
export type CharTrieLike = Pick<CharTrie, keyof CharTrie>;

// Capture once so that an override on the prototype is noticed too.
const builtin_search = CharTrie.prototype.common_prefix_search;

/**
 * Gets the flat storage of a trie, for callers that search it by ID rather than by string.
 * @param trie The trie, or anything used in place of one.
 * @param vocab The vocabulary that the IDs must come from.
 * @returns The flat storage, or `undefined` if searching the trie may find anything else than
 * the tokens of `vocab`.
 */
export function vocab_nodes(
  trie: CharTrieLike,
  vocab: Map<string, number>,
): FlatNodes | undefined {
  if (trie.common_prefix_search !== builtin_search) return undefined;
  const flat = (trie as CharTrie)["state"]?.flat;
  return flat?.vocab === vocab ? flat : undefined;
}

export default CharTrie;
