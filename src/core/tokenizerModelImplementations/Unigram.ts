import TokenizerModel, {
  fuse_unknown_tokens,
  model_byte_tokens,
  model_token_id,
} from "../TokenizerModel";
import CharTrie, { type CharTrieLike } from "@utils/data-structures/CharTrie";
import TokenLattice from "@utils/data-structures/TokenLattice";
import { min } from "@utils/maths";
import { byte_fallback_tokens, len } from "@utils/core";

import type { TokenizerConfigUnigramModel } from "@static/tokenizer";

// Convert only scores we encounter. Key by value so edits to the public
// scores array take effect and tokens with equal scores share an entry.
const score_caches = new WeakMap<number[], Map<number, number>>();

// Rust tokenizers preserves serde_json's two rounding steps: convert the
// decimal digits to f64, then divide by the decimal scale. A one-ULP
// difference can change the winning path. We receive parsed numbers, so
// use their shortest round-tripping decimal spelling.
// https://github.com/huggingface/tokenizers/blob/v1.0.0/tokenizers/tk-serialize/src/from_json/model.rs#L105-L112
function unigram_score(score: number): number {
  if (Number.isInteger(score)) return score;
  const [decimal, exponent = "0"] = String(score).split("e");
  const [whole, fraction = ""] = decimal.split(".");
  const digits = Number(whole + fraction);
  const scale = fraction.length - Number(exponent);
  if (scale > 308) return digits / 1e308 / Number("1e" + (scale - 308));
  return digits / Number("1e" + scale);
}

function visit_candidates(
  model: Unigram,
  chars: string[],
  visit: (
    pos: number,
    length: number,
    score: number,
    id: number,
    text: string,
  ) => void,
): void {
  let cache = score_caches.get(model.scores);
  if (!cache) {
    cache = new Map();
    score_caches.set(model.scores, cache);
  }
  for (let pos = 0; pos < chars.length; ++pos) {
    let has_single = false;
    for (const token of model.trie.common_prefix_search(chars, pos)) {
      const id = model_token_id(model, token)!;
      const length = token.length === 1 ? 1 : len(token);
      const raw = model.scores[id];
      let score = cache.get(raw);
      if (score === undefined) {
        score = unigram_score(raw);
        cache.set(raw, score);
      }
      visit(pos, length, score, id, token);
      if (length === 1) has_single = true;
    }
    if (!has_single) {
      // Only error on a missing unk_id if the winning path needs it.
      visit(pos, 1, model.unk_score, model.unk_token_id, chars[pos]);
    }
  }
}

interface Piece {
  text: string;
  id: number;
}

interface Path extends Piece {
  score: number;
  prev: Path | undefined;
}

function best_path(model: Unigram, text: string): Piece[] {
  // Keep the full lattice available to custom candidate generators.
  if (model.populate_nodes !== Unigram.prototype.populate_nodes) {
    const lattice = new TokenLattice(
      text,
      model.bos_token_id,
      model.eos_token_id,
    );
    model.populate_nodes(lattice);
    return lattice
      .viterbi()
      .map((node) => ({ text: lattice.piece(node), id: node.token_id }));
  }

  // Visit starts in order. All paths reaching pos have already been scored,
  // so only the best one at each end position needs to be retained.
  const chars = Array.from(text);
  const best = new Array<Path>(chars.length + 1);
  visit_candidates(model, chars, (pos, length, score, id, piece) => {
    const end = pos + length;
    const prev = best[pos];
    const total = (prev?.score ?? 0) + score;
    if (!best[end] || total > best[end].score) {
      best[end] = { text: piece, id, score: total, prev };
    }
  });

  const path: Piece[] = [];
  for (let node = best[chars.length]; node; node = node.prev) {
    path.push(node);
  }
  return path.reverse();
}

/**
 * Class representing a Unigram tokenizer model.
 */
class Unigram extends TokenizerModel {
  scores: number[];
  bos_token: string;
  bos_token_id?: number;
  eos_token: string;
  eos_token_id?: number;
  min_score: number;
  unk_score: number;
  trie: CharTrieLike;
  /** Whether to use spm byte-fallback trick (defaults to False) */
  byte_fallback: boolean;

  /**
   * Create a new Unigram tokenizer model.
   * @param config The configuration object for the Unigram model.
   * @param eos_token
   */
  constructor(config: TokenizerConfigUnigramModel, eos_token: string) {
    super(config);

    const vocab_size = config.vocab.length;
    this.vocab = new Array(vocab_size);
    this.scores = new Array(vocab_size);
    this.tokens_to_ids = new Map();
    for (let i = 0; i < vocab_size; ++i) {
      const [token, score] = config.vocab[i];
      this.vocab[i] = token;
      this.scores[i] = score;
      this.tokens_to_ids.set(token, i);
    }

    this.unk_token_id = config.unk_id ?? undefined;
    this.unk_token = this.vocab[this.unk_token_id];

    this.bos_token = " "; // beginning of a sentence token

    this.bos_token_id = this.tokens_to_ids.get(this.bos_token); // NOTE: may be undefined
    this.eos_token = eos_token;

    this.eos_token_id = this.tokens_to_ids.get(this.eos_token);

    this.min_score = unigram_score(min(this.scores)[0]);

    this.unk_score = this.min_score - 10.0;

    this.trie = new CharTrie();
    this.trie.extend(this.vocab);

    this.fuse_unk = true;
    this.byte_fallback = config.byte_fallback ?? false;
    if (this.byte_fallback) {
      model_byte_tokens(this);
    }
  }

  /**
   * Populates lattice nodes.
   * @param lattice The token lattice to populate with nodes.
   */
  populate_nodes(lattice: TokenLattice): void {
    visit_candidates(this, lattice.chars, (pos, length, score, id) => {
      lattice.insert(pos, length, score, id);
    });
  }

  /**
   * Encodes an array of tokens into an array of subtokens using the unigram model.
   *
   * @param normalized The normalized string.
   * @returns An array of subtokens obtained by encoding the input tokens using the unigram model.
   */
  tokenize(normalized: string): string[] {
    const tokens: string[] = [];
    const byte_vocab = this.byte_fallback ? model_byte_tokens(this) : undefined;
    const nodes = best_path(this, normalized);
    for (let i = 0; i < nodes.length; ) {
      const node = nodes[i++];
      if (node.id !== this.unk_token_id) {
        tokens.push(node.text);
        continue;
      }
      if (this.unk_token_id === undefined) {
        throw new Error("Encountered an unknown token but `unk_id` is missing");
      }

      // Like the Rust implementation (where `fuse_unk` is always true), fuse
      // consecutive unknown pieces before falling back to bytes, so the
      // fallback applies to the whole fused piece.
      let unknown = node.text;
      while (
        this.fuse_unk &&
        i < nodes.length &&
        nodes[i].id === this.unk_token_id
      ) {
        unknown += nodes[i++].text;
      }

      // The fused piece may itself be a model token. Check the original
      // vocabulary without reading trie.root, which builds the object tree.
      const byte_tokens =
        byte_vocab && model_token_id(this, unknown) === undefined
          ? byte_fallback_tokens(unknown, byte_vocab)
          : null;
      if (byte_tokens) {
        // NOTE: Not `push(...byte_tokens)`, which throws for very long pieces.
        for (const byte_token of byte_tokens) {
          tokens.push(byte_token);
        }
      } else {
        tokens.push(unknown);
      }
    }
    return tokens;
  }

  override _call(tokens: string[]): string[] {
    if (this.encode !== Unigram.prototype.encode) return super._call(tokens);
    if (this.fuse_unk && this.tokenize !== Unigram.prototype.tokenize) {
      // tokenize receives one pre-token, so its output still has a known boundary.
      return tokens.flatMap((token) =>
        fuse_unknown_tokens(this, this.tokenize(token)),
      );
    }
    return this.encode(tokens);
  }

  /**
   * Encodes an array of tokens using Unigram encoding.
   * @param tokens The tokens to encode.
   * @returns An array of encoded tokens.
   */
  encode(tokens: string[]): string[] {
    const to_return: string[] = [];
    for (const token of tokens) {
      // NOTE: Not `push(...tokenized)`, which throws for very long inputs.
      for (const tokenized of this.tokenize(token)) {
        to_return.push(tokenized);
      }
    }
    return to_return;
  }
}

export default Unigram;
