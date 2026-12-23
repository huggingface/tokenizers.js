export type Merge = [string, string];

/**
 * BPE merge rules stored as integers, so that looking up a pair of symbols
 * needs no string key. Symbols are numbered by their vocabulary ID.
 */
class MergeTable {
  /** The text of each symbol: the vocabulary, then any symbols missing from it. */
  private symbols: string[];
  /** Symbols that are missing from the vocabulary, or share the ID of another token. */
  private extra_ids = new Map<string, number>();
  /** The left, right and merged symbol of each rule, in rank order. */
  private rules: Uint32Array;
  /** Hash table from a pair to its rank plus one. Zero marks an empty slot. */
  private slots: Uint32Array;

  /**
   * @param merges The pairs to merge, in rank order.
   * @param tokens_to_ids The vocabulary. Later changes to it have no effect.
   */
  constructor(merges: Merge[], tokens_to_ids: Map<string, number>) {
    this.symbols = new Array(tokens_to_ids.size);
    for (const [token, id] of tokens_to_ids) this.symbols[id] = token;

    this.rules = new Uint32Array(3 * merges.length);
    // At most half full, so that searches end quickly. Must be a power of two.
    let capacity = 1;
    while (capacity < 2 * merges.length) capacity *= 2;
    this.slots = new Uint32Array(capacity);

    const add_symbol = (text: string): number => {
      let id = this.symbol_id(text, tokens_to_ids.get(text));
      if (id === undefined) {
        id = this.symbols.push(text) - 1;
        this.extra_ids.set(text, id);
      }
      return id;
    };
    merges.forEach(([left_text, right_text], rank) => {
      const left = add_symbol(left_text);
      const right = add_symbol(right_text);
      this.rules[3 * rank] = left;
      this.rules[3 * rank + 1] = right;
      this.rules[3 * rank + 2] = add_symbol(left_text + right_text);
      // If a pair is repeated, its last rank applies.
      this.slots[this.find_slot(left, right)] = rank + 1;
    });
  }

  /** Returns the pairs of texts that the rules merge, in rank order. */
  pairs(): Merge[] {
    const pairs: Merge[] = [];
    for (let i = 0; i < this.rules.length; i += 3) {
      pairs.push([
        this.symbols[this.rules[i]],
        this.symbols[this.rules[i + 1]],
      ]);
    }
    return pairs;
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

  /** Returns the rank of a pair of symbols, or -1 if they do not merge. */
  rank(left: number, right: number): number {
    return this.slots[this.find_slot(left, right)] - 1;
  }

  /** Returns the symbol that the rule with the given rank produces. */
  merged(rank: number): number {
    return this.rules[3 * rank + 2];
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
