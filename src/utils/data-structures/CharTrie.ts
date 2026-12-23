/** Initial number of nodes that fit, a power of two. The storage doubles from here. */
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
 * Flat node storage. A node is an integer index, and index `0` is the root.
 *
 * It is its own object so that a `common_prefix_search` still iterating when the trie moves
 * to the object tree keeps a handle on it, and can carry on from the node it had reached.
 */
interface FlatNodes {
  /** The parent of each node. */
  parents: Int32Array;
  /** The code point that leads to each node from its parent. */
  code_points: Int32Array;
  /** `0` where no stored string ends. Otherwise one more than its ID, valid only with `vocab`. */
  leaf: Int32Array;
  /**
   * Hash table from a parent and code point to the child. The root is nobody's child, so `0`
   * marks an empty slot. At most half full.
   */
  slots: Int32Array;
  /** Number of allocated nodes. */
  size: number;
  /** The vocabulary that every stored string and its ID come from, if there is one. */
  vocab?: Map<string, number>;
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
 * `FlatNodes`). For a 128k-entry SentencePiece vocabulary (~278k nodes) this allocates four
 * arrays in total instead of ~278k objects and ~278k maps.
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

  /**
   * Create a new CharTrie.
   * @param vocab Tokens to store together with their IDs. Later changes to it are not seen.
   */
  constructor(vocab?: Map<string, number>) {
    const flat: FlatNodes = {
      parents: new Int32Array(INITIAL_CAPACITY),
      code_points: new Int32Array(INITIAL_CAPACITY),
      leaf: new Int32Array(INITIAL_CAPACITY),
      slots: new Int32Array(2 * INITIAL_CAPACITY),
      size: 1,
      vocab,
    };
    for (const [token, id] of vocab ?? []) insert(flat, token, id);

    // Non-enumerable, so `{ ...trie }` and `Object.keys(trie)` see only `root`.
    Object.defineProperties(this, {
      state: {
        // Writable, though nothing reassigns it, so that `Object.isFrozen` stays false for a
        // trie that is only sealed: assigning `root` must keep working there.
        writable: true,
        value: { flat, tree: undefined },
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
      node = find_child(flat, node, code_point);
      if (node === 0) return;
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
    nodes[i] = new CharTrieNode(flat.leaf[i] !== 0, new Map());
  }
  // Nodes are numbered in the order in which `push` first reached them, so each node's children
  // keep that order, as they did when every node owned its own map.
  for (let i = 1; i < flat.size; ++i) {
    const ch = String.fromCodePoint(flat.code_points[i]);
    nodes[flat.parents[i]].children.set(ch, nodes[i]);
  }
  return nodes;
}

/** Finds the slot that holds a child, or the empty slot where it belongs. */
function find_slot(
  { parents, code_points, slots }: FlatNodes,
  parent: number,
  code_point: number,
): number {
  const mask = slots.length - 1;
  // Multiplying by large odd constants spreads neighboring nodes and code points apart.
  const hash =
    Math.imul(parent, 0x9e3779b1) + Math.imul(code_point, 0x85ebca6b);
  for (let slot = hash & mask; ; slot = (slot + 1) & mask) {
    const node = slots[slot];
    if (
      node === 0 ||
      (parents[node] === parent && code_points[node] === code_point)
    ) {
      return slot;
    }
  }
}

/** Returns the child that a code point leads to, or `0` if there is none. */
export const find_child = (
  flat: FlatNodes,
  node: number,
  code_point: number,
): number => flat.slots[find_slot(flat, node, code_point)];

/** Stores a string and its ID in the flat storage. */
function insert(flat: FlatNodes, text: string, id: number): void {
  let node = 0;
  for (const ch of text) {
    const code_point = ch.codePointAt(0) as number;
    const slot = find_slot(flat, node, code_point);
    let child = flat.slots[slot];
    if (child === 0) {
      child = flat.size++;
      flat.parents[child] = node;
      flat.code_points[child] = code_point;
      flat.slots[slot] = child;
      if (flat.size === flat.parents.length) grow(flat);
    }
    node = child;
  }
  flat.leaf[node] = id + 1;
}

/** Doubles the capacity of the flat storage. */
function grow(flat: FlatNodes): void {
  for (const key of ["parents", "code_points", "leaf"] as const) {
    const grown = new Int32Array(2 * flat.size);
    grown.set(flat[key]);
    flat[key] = grown;
  }
  flat.slots = new Int32Array(4 * flat.size);
  for (let node = 1; node < flat.size; ++node) {
    const slot = find_slot(flat, flat.parents[node], flat.code_points[node]);
    flat.slots[slot] = node;
  }
}

/**
 * The public members of `CharTrie`. `Unigram.trie` is typed by this rather than by the
 * class, so any object with these members, such as a wrapper, can be assigned to it.
 */
export type CharTrieLike = Pick<CharTrie, keyof CharTrie>;

// Capture once so that an override on the prototype is noticed too.
const builtin_search = CharTrie.prototype.common_prefix_search;

/**
 * Gets the flat storage of a trie, to search it by ID rather than by string.
 * @param trie The trie, or anything used in place of one.
 * @param vocab The vocabulary that the IDs must come from.
 * @returns The storage, or `undefined` if the trie may hold anything other than `vocab`.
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
