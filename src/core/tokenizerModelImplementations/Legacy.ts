import TokenizerModel, { load_vocab } from "../TokenizerModel";

import type {
  TokenizerConfig,
  TokenizerModelConfigLegacy,
} from "@static/tokenizer";

/**
 * Legacy tokenizer class for tokenizers with only a vocabulary.
 */
class Legacy extends TokenizerModel {
  bos_token: string;
  bos_token_id?: number;
  eos_token: string;
  eos_token_id?: number;
  pad_token: string;
  pad_token_id?: number;

  constructor(
    { vocab, ...config }: TokenizerModelConfigLegacy,
    { target_lang, bos_token, eos_token, pad_token, unk_token }: TokenizerConfig,
  ) {
    super(config);

    // Multilingual speech models store a separate vocabulary per language.
    const tokens = target_lang ? vocab[target_lang] : vocab;
    load_vocab(this, tokens as Record<string, number>);

    this.bos_token = bos_token;
    this.bos_token_id = this.tokens_to_ids.get(bos_token);

    this.eos_token = eos_token;
    this.eos_token_id = this.tokens_to_ids.get(eos_token);

    this.pad_token = pad_token;
    this.pad_token_id = this.tokens_to_ids.get(pad_token);

    this.unk_token = unk_token;
    this.unk_token_id = this.tokens_to_ids.get(unk_token);
  }

  encode(tokens: string[]): string[] {
    return tokens;
  }
}

export default Legacy;
