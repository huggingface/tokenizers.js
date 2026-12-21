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

// Round only scores that we use. Key by value so equal scores share an
// entry and edits to the public scores array take effect immediately.
const score_caches = new WeakMap<number[], Map<number, number>>();

function round_score(score: number, cache?: Map<number, number>): number {
  if (Number.isInteger(score)) return score;
  const cached = cache?.get(score);
  if (cached !== undefined) return cached;

  // Rust matches serde_json by rounding the digits to f64 before dividing
  // by the scale. A single ULP can break a tie. Use the shortest decimal
  // spelling because the original JSON is unavailable.
  // https://github.com/huggingface/tokenizers/blob/v1.0.0/tokenizers/tk-serialize/src/from_json/model.rs#L105-L112
  const [decimal, exponent = "0"] = String(score).split("e");
  const [whole, fraction = ""] = decimal.split(".");
  const digits = Number(whole + fraction);
  const scale = fraction.length - Number(exponent);
  // Avoid overflowing the divisor for very small scores.
  const rounded =
    scale > 308
      ? digits / 1e308 / Number("1e" + (scale - 308))
      : digits / Number("1e" + scale);
  cache?.set(score, rounded);
  return rounded;
}

/** Visit each matching prefix in source order, including single-character fallbacks. */
function visit_candidates(
  model: Unigram,
  chars: string[],
  visit: (pos: number, token: string, id: number, score: number) => void,
): void {
  const { scores, trie } = model;
  let cache = score_caches.get(scores);
  if (!cache) {
    cache = new Map();
    score_caches.set(scores, cache);
  }

  for (let pos = 0; pos < chars.length; ++pos) {
    let has_single = false;
    for (const token of trie.common_prefix_search(chars, pos)) {
      const id = model_token_id(model, token)!;
      visit(pos, token, id, round_score(scores[id], cache));
      if (token === chars[pos]) has_single = true;
    }
    if (!has_single) {
      // A missing unk_id only matters if this candidate wins.
      visit(pos, chars[pos], model.unk_token_id, model.unk_score);
    }
  }
}

interface Piece {
  text: string;
  id: number;
}

interface PathNode extends Piece {
  score: number;
  prev: PathNode | undefined;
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
  const best = new Array<PathNode | undefined>(chars.length + 1);
  visit_candidates(model, chars, (pos, token, id, score) => {
    const end = pos + len(token);
    const prev = best[pos];
    const total = (prev?.score ?? 0) + score;
    const current = best[end];
    if (!current || total > current.score) {
      best[end] = { text: token, id, score: total, prev };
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
  /** Fall back to UTF-8 byte tokens for unknown pieces. */
  byte_fallback: boolean;

  constructor(config: TokenizerConfigUnigramModel, eos_token: string) {
    super(config);

    const vocab_size = config.vocab.length;
    this.vocab = new Array(vocab_size);
    this.scores = new Array(vocab_size);
    for (let i = 0; i < vocab_size; ++i) {
      const [token, score] = config.vocab[i];
      this.vocab[i] = token;
      this.scores[i] = score;
      this.tokens_to_ids.set(token, i);
    }

    this.unk_token_id = config.unk_id ?? undefined;
    this.unk_token = this.vocab[this.unk_token_id];

    this.bos_token = " ";
    this.bos_token_id = this.tokens_to_ids.get(this.bos_token);
    this.eos_token = eos_token;
    this.eos_token_id = this.tokens_to_ids.get(this.eos_token);

    this.min_score = round_score(min(this.scores)[0]);
    this.unk_score = this.min_score - 10.0;

    this.trie = new CharTrie();
    this.trie.extend(this.vocab);

    this.fuse_unk = true;
    this.byte_fallback = config.byte_fallback ?? false;
    if (this.byte_fallback) {
      model_byte_tokens(this);
    }
  }

  /** Populate the full lattice for callers that inspect or customize it. */
  populate_nodes(lattice: TokenLattice): void {
    visit_candidates(this, lattice.chars, (pos, token, id, score) => {
      lattice.insert(pos, len(token), score, id);
    });
  }

  /** Segment one normalized pre-token, fusing unknown pieces before byte fallback. */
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

      let unknown = node.text;
      while (
        this.fuse_unk &&
        i < nodes.length &&
        nodes[i].id === this.unk_token_id
      ) {
        unknown += nodes[i++].text;
      }

      // A fused piece may itself be a token in the original vocabulary.
      if (byte_vocab && model_token_id(this, unknown) === undefined) {
        const bytes = byte_fallback_tokens(unknown, byte_vocab);
        if (bytes) {
          // Spreading very long pieces can exceed the argument limit.
          for (const byte of bytes) tokens.push(byte);
          continue;
        }
      }
      tokens.push(unknown);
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

  /** Encode each pre-token independently to preserve unknown-token boundaries. */
  encode(tokens: string[]): string[] {
    const pieces: string[] = [];
    for (const token of tokens) {
      for (const piece of this.tokenize(token)) pieces.push(piece);
    }
    return pieces;
  }
}

export default Unigram;
