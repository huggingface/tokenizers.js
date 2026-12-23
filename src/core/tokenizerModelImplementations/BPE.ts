import TokenizerModel, {
  load_vocab,
  model_byte_tokens,
  model_token_id,
  type TokenizerModelSettings,
} from "../TokenizerModel";
import { byte_fallback_tokens } from "../../utils/core";
import MergeTable, { type Merge } from "../../utils/data-structures/MergeTable";
import PriorityQueue from "../../utils/data-structures/PriorityQueue";
import LRUCache from "../../utils/data-structures/LRUCache";

import type { TokenizerConfigBPEModel } from "../../static/tokenizer";

/** Above this many symbols, a priority queue is faster than scanning all pairs. */
const MAX_SCAN_LENGTH = 20;

class BPE extends TokenizerModel {
  declare config: TokenizerModelSettings<TokenizerConfigBPEModel>;
  /** Token pairs in source order, materialized on first access. */
  declare merges: Merge[];
  /** The last rank of each pair, also materialized on first access. Edits do not affect encoding. */
  declare bpe_ranks: Map<string, number>;
  private merge_table: MergeTable;
  /** The suffix to insert between words. */
  continuing_subword_suffix: string | null;
  /** Whether to use spm byte-fallback trick (defaults to False) */
  byte_fallback: boolean;
  text_encoder?: TextEncoder;
  /** Whether or not to match tokens with the vocab before using merges. */
  ignore_merges: boolean;
  /**
   * The maximum length we should cache in a model.
   * Strings that are too long have minimal chances to cache hit anyway
   */
  max_length_to_cache: number;
  /**
   * The default capacity for a `BPE`'s internal cache.
   */
  cache_capacity: number;
  cache: LRUCache<string, string[]>;

  constructor({ vocab, merges, ...config }: TokenizerConfigBPEModel) {
    super(config);

    load_vocab(this, vocab, config.unk_token);

    this.merge_table = new MergeTable(
      merges.map(parse_merge),
      this.tokens_to_ids,
    );
    Object.defineProperties(this, {
      merges: lazy_property("merges", () => this.merge_table.pairs()),
      bpe_ranks: lazy_property("bpe_ranks", () => {
        const pairs = this.merge_table.pairs();
        return new Map(pairs.map((pair, rank) => [JSON.stringify(pair), rank]));
      }),
    });

    this.end_of_word_suffix = config.end_of_word_suffix;

    // NOTE: `continuing_subword_suffix` is custom (to support `BlenderbotSmallTokenizer`)
    this.continuing_subword_suffix = config.continuing_subword_suffix ?? null;

    this.byte_fallback = config.byte_fallback ?? false;
    if (this.byte_fallback) {
      this.text_encoder = new TextEncoder();
      model_byte_tokens(this);
    }

    this.ignore_merges = config.ignore_merges ?? false;

    this.max_length_to_cache = 256;

    this.cache_capacity = 10000;
    this.cache = new LRUCache(this.cache_capacity);
  }

  /**
   * Clears the cache.
   */
  clear_cache(): void {
    this.cache.clear();
  }

  // Only the built-in encoder handles fusing itself.
  override _call(tokens: string[]): string[] {
    if (this.encode !== BPE.prototype.encode) return super._call(tokens);
    return this.encode(tokens);
  }

  /**
   * Apply Byte-Pair-Encoding (BPE) to a given token.
   * @param token The token to encode.
   * @returns The BPE encoded tokens.
   */
  bpe(token: string): string[] {
    if (token.length === 0) {
      return [];
    }

    const cached = this.cache.get(token);
    if (cached !== undefined) {
      return cached;
    }

    const characters = Array.from(token);
    if (this.end_of_word_suffix) {
      characters[characters.length - 1] += this.end_of_word_suffix;
    }

    // Blenderbot Small's custom continuation suffix is part of the vocabulary
    // but not the merge rules, so only resolve those pieces after suffixing.
    const word = this.continuing_subword_suffix
      ? characters
      : resolve_symbols(this, characters);
    const result = this.merge_word(word);

    // Possibly append suffix
    if (this.continuing_subword_suffix) {
      // Do not append suffix to the last token
      for (let i = 0; i < result.length - 1; ++i) {
        result[i] += this.continuing_subword_suffix;
      }
    }

    // Fallback and unknown symbols depend on mutable model settings.
    if (word === characters && token.length < this.max_length_to_cache) {
      this.cache.put(token, result);
    }

    return result;
  }

  /**
   * Repeatedly merge the leftmost pair of symbols with the lowest rank.
   * @param word The symbols to merge.
   * @returns The symbols that are left.
   */
  private merge_word(word: string[]): string[] {
    const table = this.merge_table;
    // Number the symbols that no rule knows from -1 down, so they never merge.
    const symbols = word.map(
      (text, i) => table.symbol_id(text, model_token_id(this, text)) ?? ~i,
    );
    const merged =
      symbols.length <= MAX_SCAN_LENGTH
        ? merge_by_scanning(table, symbols)
        : merge_by_priority(table, symbols);
    return merged.map((id) => (id < 0 ? word[~id] : table.text(id)));
  }

  /**
   * Encodes the input sequence of tokens using the BPE algorithm and returns the resulting subword tokens.
   * @param tokens The input sequence of tokens to encode.
   * @returns The resulting subword tokens after applying the BPE algorithm to the input sequence of tokens.
   */
  encode(tokens: string[]): string[] {
    const output_tokens: string[] = [];
    const resolve_after_merge =
      this.continuing_subword_suffix || this.bpe !== BPE.prototype.bpe;

    for (const token of tokens) {
      if (this.ignore_merges && model_token_id(this, token) !== undefined) {
        output_tokens.push(token);
        continue;
      }
      const pieces = this.bpe(token);
      const symbols = resolve_after_merge
        ? resolve_symbols(this, pieces)
        : pieces;
      for (const symbol of symbols) {
        output_tokens.push(symbol);
      }
    }

    return output_tokens;
  }
}

function parse_merge(merge: string | Merge, rank: number): Merge {
  // A third part means the string is ambiguous. Only pairs can contain spaces.
  const pair = typeof merge === "string" ? merge.split(" ", 3) : merge;
  if (
    !Array.isArray(pair) ||
    pair.length !== 2 ||
    typeof pair[0] !== "string" ||
    typeof pair[1] !== "string"
  ) {
    throw new Error(`Invalid BPE merge at rank ${rank}: expected two tokens`);
  }
  return pair as Merge;
}

// Compute the value on the first read, unless it is assigned before then. Keep
// the public field enumerable and writable even though its value is lazy.
function lazy_property<T>(
  name: string,
  compute: () => T,
): TypedPropertyDescriptor<T> {
  let value: T;
  return {
    configurable: true,
    enumerable: true,
    get() {
      if (compute) {
        value = compute();
        compute = undefined;
      }
      return value;
    },
    set(new_value) {
      if (Object.isFrozen(this)) {
        throw new TypeError(`Cannot assign to read only property '${name}'`);
      }
      value = new_value;
      compute = undefined;
    },
  };
}

function merge_by_scanning(table: MergeTable, symbols: number[]): number[] {
  while (true) {
    let best = 0;
    let best_rank = Infinity;
    for (let i = 0; i < symbols.length - 1; ++i) {
      const rank = table.rank(symbols[i], symbols[i + 1]);
      if (rank >= 0 && rank < best_rank) {
        best = i;
        best_rank = rank;
      }
    }
    if (best_rank === Infinity) return symbols;
    symbols.splice(best, 2, table.merged(best_rank));
  }
}

function merge_by_priority(table: MergeTable, symbols: number[]): number[] {
  const length = symbols.length;
  // Merged symbols stay at the index of their left part. These link the rest.
  const previous = symbols.map((_, i) => i - 1);
  const next = symbols.map((_, i) => i + 1);
  const queue = new PriorityQueue<number>((a, b) => a < b);
  const add_pair = (left: number): void => {
    const rank = table.rank(symbols[left], symbols[next[left]]);
    // Order by rank, then from left to right.
    if (rank >= 0) queue.push(rank * length + left);
  };
  for (let i = 0; i < length - 1; ++i) add_pair(i);

  while (!queue.is_empty()) {
    const priority = queue.pop();
    const left = priority % length;
    const rank = (priority - left) / length;
    const right = next[left];
    // Skip pairs that have changed since they were added.
    if (table.rank(symbols[left], symbols[right]) !== rank) continue;

    symbols[left] = table.merged(rank);
    symbols[right] = -1;
    next[left] = next[right];
    if (next[left] < length) {
      previous[next[left]] = left;
      add_pair(left);
    }
    if (left > 0) add_pair(previous[left]);
  }

  const merged: number[] = [];
  for (let i = 0; i < length; i = next[i]) merged.push(symbols[i]);
  return merged;
}

// Reuse the input array when every symbol is in the model vocabulary.
function resolve_symbols(model: BPE, pieces: string[]): string[] {
  let symbols: string[] | undefined;
  let pending_unk = false;

  for (let i = 0; i < pieces.length; ++i) {
    const piece = pieces[i];
    if (model_token_id(model, piece) !== undefined) {
      if (!symbols) continue;
      if (pending_unk) {
        symbols.push(model.unk_token!);
        pending_unk = false;
      }
      symbols.push(piece);
      continue;
    }

    symbols ??= pieces.slice(0, i);
    const bytes = model.byte_fallback
      ? byte_fallback_tokens(
          piece,
          model_byte_tokens(model),
          model.text_encoder,
        )
      : null;
    // A successful fallback leaves any preceding unknown pending.
    if (bytes) {
      symbols.push(...bytes);
    } else if (model.unk_token != null) {
      if (pending_unk && !model.fuse_unk) symbols.push(model.unk_token);
      pending_unk = true;
    }
  }

  if (pending_unk) symbols.push(model.unk_token!);
  return symbols ?? pieces;
}

export default BPE;
