import { Callable } from "@utils";

import type { TokenizerModelConfig } from "@static/tokenizer";

/**
 * Abstract base class for tokenizer models.
 */
abstract class TokenizerModel extends Callable<[string[]], string[]> {
  config: TokenizerModelConfig;
  vocab: string[];
  /** A mapping of tokens to ids. */
  tokens_to_ids: Map<string, number>;
  unk_token_id?: number;
  unk_token?: string;
  end_of_word_suffix?: string;
  /** Whether to fuse consecutive unknown tokens. */
  fuse_unk: boolean;

  /**
   * Creates a new instance of TokenizerModel.
   * @param config The configuration object for the TokenizerModel.
   */
  constructor(config: TokenizerModelConfig) {
    super();
    this.config = config;
    this.fuse_unk = "fuse_unk" in config && (config.fuse_unk ?? false);
    this.vocab = [];
    this.tokens_to_ids = new Map();
    this.unk_token_id = undefined;
    this.unk_token = undefined;
    this.end_of_word_suffix = undefined;
  }

  /**
   * Internal function to call the TokenizerModel instance.
   * @param tokens The tokens to encode.
   * @returns The encoded tokens.
   */
  _call(tokens: string[]): string[] {
    const encoded = this.encode(tokens);
    if (!this.fuse_unk) return encoded;

    // Preserve inherited fusing for custom models. BPE and Unigram handle
    // fusing during encode, while pre-token boundaries are still available.
    const fused: string[] = [];
    let previous_unknown = false;
    for (const token of encoded) {
      const id = this.tokens_to_ids.get(token) ?? this.unk_token_id;
      const unknown = id === this.unk_token_id;
      if (unknown && previous_unknown) {
        const last = fused.length - 1;
        if (this.tokens_to_ids.get(fused[last]) !== this.unk_token_id) {
          fused[last] += token;
        }
      } else {
        fused.push(token);
      }
      previous_unknown = unknown;
    }
    return fused;
  }

  /**
   * Encodes a list of tokens into a list of token IDs.
   * @param tokens The tokens to encode.
   * @returns The encoded tokens.
   */
  abstract encode(tokens: string[]): string[];
}

export default TokenizerModel;
