/**
 * BPE merge rules stored as integers, so that looking up a pair of symbols
 * needs no string key. Symbols are numbered by their vocabulary ID.
 */
class MergeTable {
  /** The number of rules. */
  readonly size: number;
  /** The text of each symbol: the vocabulary, then any symbols missing from it. */
  private symbols: string[];
  /** Symbols that are missing from the vocabulary, or share the ID of another token. */
  private extra_ids = new Map<string, number>();
  /** The left, right and merged symbol of each rule, in rank order. */
  private rules: Uint32Array;
  /** Hash table from a pair to its rank plus one. Zero marks an empty slot. */
  private slots: Int32Array;

  /**
   * @param size The number of rules.
   * @param get_pair Returns the two texts that the rule with the given rank merges.
   * @param tokens_to_ids The vocabulary. Later changes to it have no effect.
   */
  constructor(
    size: number,
    get_pair: (rank: number) => [string, string],
    tokens_to_ids: Map<string, number>,
  ) {
    this.size = size;
    this.symbols = new Array(tokens_to_ids.size);
    for (const [token, id] of tokens_to_ids) this.symbols[id] = token;

    this.rules = new Uint32Array(3 * size);
    // At most half full, so that searches end quickly. Must be a power of two.
    let capacity = 1;
    while (capacity < 2 * size) capacity *= 2;
    this.slots = new Int32Array(capacity);

    const add_symbol = (text: string): number => {
      const known = this.symbol_id(text, tokens_to_ids.get(text));
      if (known !== undefined) return known;
      const id = this.symbols.push(text) - 1;
      this.extra_ids.set(text, id);
      return id;
    };
    for (let rank = 0; rank < size; ++rank) {
      const [left_text, right_text] = get_pair(rank);
      const left = add_symbol(left_text);
      const right = add_symbol(right_text);
      this.rules[3 * rank] = left;
      this.rules[3 * rank + 1] = right;
      this.rules[3 * rank + 2] = add_symbol(left_text + right_text);
      // If a pair is repeated, its last rank applies.
      this.slots[this.find_slot(left, right)] = rank + 1;
    }
  }

  /**
   * Finds the symbol with the given text.
   * @param text The text of the symbol.
   * @param token_id The vocabulary ID of the text, if it has one.
   * @returns The symbol, or undefined if it is not known.
   */
  symbol_id(text: string, token_id?: number): number | undefined {
    return this.symbols[token_id] === text
      ? token_id
      : this.extra_ids.get(text);
  }

  /** Returns the text of a symbol. */
  text(symbol: number): string {
    return this.symbols[symbol];
  }

  /** Returns the pair of texts that the rule with the given rank merges. */
  pair(rank: number): [string, string] {
    return [
      this.symbols[this.rules[3 * rank]],
      this.symbols[this.rules[3 * rank + 1]],
    ];
  }

  /** Returns the symbol that the rule with the given rank produces. */
  merged(rank: number): number {
    return this.rules[3 * rank + 2];
  }

  /** Returns the rank of a pair of symbols, or -1 if they do not merge. */
  rank(left: number, right: number): number {
    return this.slots[this.find_slot(left, right)] - 1;
  }

  /** Finds the slot that holds a pair, or the empty slot where it belongs. */
  private find_slot(left: number, right: number): number {
    const { rules, slots } = this;
    const mask = slots.length - 1;
    let hash = Math.imul(left, 0x9e3779b1) ^ Math.imul(right, 0x85ebca6b);
    hash ^= hash >>> 15;
    for (let slot = hash & mask; ; slot = (slot + 1) & mask) {
      if (slots[slot] === 0) return slot;
      const rule = 3 * (slots[slot] - 1);
      if (rules[rule] === left && rules[rule + 1] === right) return slot;
    }
  }
}

export default MergeTable;
