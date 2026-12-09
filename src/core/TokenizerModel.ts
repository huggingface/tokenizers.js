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
  /** Whether to fuse consecutive unknown tokens within a pre-token. */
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
    return this.encode(tokens);
  }

  /**
   * Encodes a list of tokens into a list of token IDs.
   * @param tokens The tokens to encode.
   * @returns The encoded tokens.
   */
  abstract encode(tokens: string[]): string[];
}

export default TokenizerModel;
