import TokenizerModel, {
  fuse_unknown_tokens,
  model_byte_tokens,
  model_token_id,
} from "../TokenizerModel";
import CharTrie, {
  type CharTrieLike,
} from "../../utils/data-structures/CharTrie";
import TokenLattice from "../../utils/data-structures/TokenLattice";
import { min } from "../../utils/maths";
import { byte_fallback_tokens, len } from "../../utils/core";

import type { TokenizerConfigUnigramModel } from "../../static/tokenizer";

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
    for (let i = 0; i < vocab_size; ++i) {
      [this.vocab[i], this.scores[i]] = config.vocab[i];
    }

    this.unk_token_id = config.unk_id ?? undefined;
    this.unk_token = this.vocab[this.unk_token_id];

    this.tokens_to_ids = new Map(this.vocab.map((x, i) => [x, i]));
    this.bos_token = " "; // beginning of a sentence token

    this.bos_token_id = this.tokens_to_ids.get(this.bos_token); // NOTE: may be undefined
    this.eos_token = eos_token;

    this.eos_token_id = this.tokens_to_ids.get(this.eos_token);

    this.min_score = min(this.scores)[0];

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
    const chars = lattice.chars;
    const mblen = 1;
    let begin_pos = 0;
    while (begin_pos < chars.length) {
      let has_single_node = false;

      const prefixed_tokens = this.trie.common_prefix_search(chars, begin_pos);
      for (const token of prefixed_tokens) {
        const token_id = model_token_id(this, token)!;
        const token_score = this.scores[token_id];
        const n = len(token);
        lattice.insert(begin_pos, n, token_score, token_id);
        if (!has_single_node && n === mblen) {
          has_single_node = true;
        }
      }
      if (!has_single_node) {
        // Defer a missing unk_id error until the best path actually uses this
        // node, so a known multi-character token can still encode the input.
        lattice.insert(begin_pos, mblen, this.unk_score, this.unk_token_id);
      }
      begin_pos += mblen;
    }
  }

  /**
   * Encodes an array of tokens into an array of subtokens using the unigram model.
   *
   * @param normalized The normalized string.
   * @returns An array of subtokens obtained by encoding the input tokens using the unigram model.
   */
  tokenize(normalized: string): string[] {
    const lattice = new TokenLattice(
      normalized,
      this.bos_token_id,
      this.eos_token_id,
    );
    this.populate_nodes(lattice);

    const tokens: string[] = [];
    const byte_vocab = this.byte_fallback ? model_byte_tokens(this) : undefined;
    const nodes = lattice.viterbi();
    for (let i = 0; i < nodes.length; ) {
      const node = nodes[i++];
      if (node.token_id !== this.unk_token_id) {
        tokens.push(lattice.piece(node));
        continue;
      }
      if (this.unk_token_id === undefined) {
        throw new Error("Encountered an unknown token but `unk_id` is missing");
      }

      // Like the Rust implementation (where `fuse_unk` is always true), fuse
      // consecutive unknown pieces before falling back to bytes, so the
      // fallback applies to the whole fused piece.
      while (
        this.fuse_unk &&
        i < nodes.length &&
        nodes[i].token_id === this.unk_token_id
      ) {
        ++i;
      }
      const last = nodes[i - 1];
      const unknown = lattice.chars
        .slice(node.pos, last.pos + last.length)
        .join("");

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
