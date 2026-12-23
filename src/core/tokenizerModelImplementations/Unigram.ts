import TokenizerModel, {
  fuse_unknown_tokens,
  model_byte_tokens,
  model_token_id,
} from "../TokenizerModel";
import CharTrie, {
  type CharTrieLike,
  find_slot,
  leaf_value,
  vocab_nodes,
} from "../../utils/data-structures/CharTrie";
import TokenLattice from "../../utils/data-structures/TokenLattice";
import { min } from "../../utils/maths";
import { byte_fallback_tokens, len } from "../../utils/core";

import type { TokenizerConfigUnigramModel } from "../../static/tokenizer";

// Rust rounds the decimal digits to f64 before applying the exponent.
// Even a one-ULP difference can change the best path. Use the shortest
// decimal because the original JSON spelling is unavailable.
// https://github.com/huggingface/tokenizers/blob/v1.0.0/tokenizers/tk-serialize/src/from_json/model.rs#L105-L112
function read_score(score: number): number {
  if (Number.isSafeInteger(score) || !Number.isFinite(score)) return score;
  const text = String(score);
  const e = text.indexOf("e");
  let decimal = e < 0 ? text : text.slice(0, e);
  const exponent = e < 0 ? 0 : Number(text.slice(e + 1));
  const point = decimal.indexOf(".");
  let scale = (point < 0 ? 0 : decimal.length - point - 1) - exponent;
  let digits = Number(decimal.replace(".", ""));

  // For plain integers, Rust retains the longest prefix that fits in a u64.
  while (Math.abs(digits) >= 2 ** 64) {
    decimal = decimal.slice(0, -1);
    digits = Number(decimal);
    --scale;
  }

  // Powers through 10^22 are exact. Parse larger powers to match Rust's
  // f64 literals and split the division before the divisor overflows.
  if (scale < 0) return digits * Number(`1e${-scale}`);
  if (scale <= 22) return digits / 10 ** scale;
  if (scale <= 308) return digits / Number(`1e${scale}`);
  return digits / 1e308 / Number(`1e${scale - 308}`);
}

interface Piece {
  text: string;
  id: number;
}

function best_path(model: Unigram, text: string): Piece[] {
  const flat =
    model.populate_nodes === builtin_populate_nodes
      ? vocab_nodes(model.trie, model.tokens_to_ids)
      : undefined;
  if (!flat) {
    // Use the full lattice for custom candidate generators and edited tries.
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

  // All paths reaching a position have already been scored. Keep only the best
  // piece ending at each position, with the first candidate winning ties.
  // Positions are UTF-16 offsets. Those inside a surrogate pair are not used.
  const { nodes, slots } = flat;
  const { scores, unk_score } = model;
  const best_scores = new Float64Array(text.length + 1);
  const starts = new Int32Array(text.length + 1).fill(-1);
  const ids = new Int32Array(text.length + 1);
  for (let start = 0; start < text.length; ) {
    const prefix_score = best_scores[start];
    let next = 0;
    let node = 0;
    for (let end = start; end < text.length; ) {
      const code_point = text.codePointAt(end);
      end += code_point > 0xffff ? 2 : 1;
      node = slots[find_slot(nodes, slots, node, code_point)];
      const leaf = node === 0 ? 0 : leaf_value(nodes, node);
      const is_single = next === 0;
      if (is_single) next = end;
      // A single character is always a candidate, even if it is unknown.
      if (leaf !== 0 || is_single) {
        const id = leaf - 1;
        const total = prefix_score + (id < 0 ? unk_score : scores[id]);
        if (starts[end] < 0 || total > best_scores[end]) {
          best_scores[end] = total;
          starts[end] = start;
          ids[end] = id;
        }
      }
      if (node === 0) break;
    }
    start = next;
  }

  const path: Piece[] = [];
  for (let end = text.length; end > 0; end = starts[end]) {
    // A missing unk_id only matters if an unknown piece wins.
    const id = ids[end] < 0 ? model.unk_token_id : ids[end];
    path.push({ text: text.slice(starts[end], end), id });
  }
  return path.reverse();
}

/**
 * Class representing a Unigram tokenizer model.
 */
class Unigram extends TokenizerModel {
  /** Effective model scores. Direct edits take effect as supplied. */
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

  constructor(
    { vocab, ...config }: TokenizerConfigUnigramModel,
    eos_token: string,
  ) {
    super(config);

    const vocab_size = vocab.length;
    this.vocab = new Array(vocab_size);
    this.scores = new Array(vocab_size);
    for (let i = 0; i < vocab_size; ++i) {
      const [token, score] = vocab[i];
      this.vocab[i] = token;
      this.scores[i] = read_score(score);
      this.tokens_to_ids.set(token, i);
    }

    this.unk_token_id = config.unk_id ?? undefined;
    this.unk_token = this.vocab[this.unk_token_id];

    this.bos_token = " ";
    this.bos_token_id = this.tokens_to_ids.get(this.bos_token);
    this.eos_token = eos_token;
    this.eos_token_id = this.tokens_to_ids.get(this.eos_token);

    this.min_score = min(this.scores)[0];
    this.unk_score = this.min_score - 10.0;

    this.trie = CharTrie.from_vocab(this.tokens_to_ids);

    this.fuse_unk = true;
    this.byte_fallback = config.byte_fallback ?? false;
    if (this.byte_fallback) {
      model_byte_tokens(this);
    }
  }

  /** Populate the full lattice for callers that inspect or customize it. */
  populate_nodes(lattice: TokenLattice): void {
    const { chars } = lattice;
    for (let pos = 0; pos < chars.length; ++pos) {
      let has_single = false;
      for (const token of this.trie.common_prefix_search(chars, pos)) {
        const id = model_token_id(this, token)!;
        lattice.insert(pos, len(token), this.scores[id], id);
        if (token === chars[pos]) has_single = true;
      }
      if (!has_single) {
        lattice.insert(pos, 1, this.unk_score, this.unk_token_id);
      }
    }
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

      // The fused piece may itself be a model token. Check the original
      // vocabulary without reading trie.root, which builds the object tree.
      const byte_tokens =
        byte_vocab && model_token_id(this, unknown) === undefined
          ? byte_fallback_tokens(unknown, byte_vocab)
          : null;
      if (byte_tokens) {
        // Spreading very long pieces can exceed the argument limit.
        for (const byte of byte_tokens) tokens.push(byte);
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

  /** Encode each pre-token independently to preserve unknown-token boundaries. */
  encode(tokens: string[]): string[] {
    const pieces: string[] = [];
    for (const token of tokens) {
      for (const piece of this.tokenize(token)) pieces.push(piece);
    }
    return pieces;
  }
}

// Capture once so an override on the prototype also receives the full lattice.
const builtin_populate_nodes = Unigram.prototype.populate_nodes;

export default Unigram;
