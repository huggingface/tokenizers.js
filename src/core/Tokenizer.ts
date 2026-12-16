import DictionarySplitter from "@utils/data-structures/DictionarySplitter";
import AddedToken from "./AddedToken";
import { create_decode_stream, type DecodeStream } from "./DecodeStream";
import {
  clean_up_tokenization,
  is_integral_number,
  lowercase_and_remove_accents,
  merge_arrays,
  validate_object,
} from "@utils/core";
import create_normalizer from "./normalizer/create_normalizer";
import create_pre_tokenizer from "./preTokenizer/create_pre_tokenizer";
import create_tokenizer_model from "./tokenizerModelImplementations/create_tokenizer_model";
import create_post_processor from "./postProcessor/create_post_processor";
import create_decoder from "./decoder/create_decoder";

import type { Encoding } from "@static/types";
import type Normalizer from "./Normalizer";
import type PreTokenizer from "./PreTokenizer";
import type TokenizerModel from "./TokenizerModel";
import type PostProcessor from "./PostProcessor";
import type Decoder from "./Decoder";
import type {
  TokenConfig,
  TokenizerConfig,
  TokenizerJSON,
} from "@static/tokenizer";

interface EncodeOptions {
  text_pair?: string | null;
  add_special_tokens?: boolean;
  return_token_type_ids?: boolean | null;
}

interface DecodeOptions {
  skip_special_tokens?: boolean;
  clean_up_tokenization_spaces?: boolean | null;
}

interface TokenizeOptions {
  text_pair?: string | null;
  add_special_tokens?: boolean;
}

class Tokenizer {
  private tokenizer: TokenizerJSON;
  private config: TokenizerConfig;

  public normalizer: Normalizer | null;
  public pre_tokenizer: PreTokenizer | null;
  public model: TokenizerModel | null;
  public post_processor: PostProcessor | null;
  public decoder: Decoder | null;

  private splitter_unnormalized: DictionarySplitter;
  private splitter_normalized: DictionarySplitter;
  private added_tokens: Array<AddedToken>;
  private added_tokens_map: Map<string, AddedToken>;
  private special_tokens: Array<string | TokenConfig>;
  private all_special_ids: Array<number>;
  private remove_space: boolean;
  private clean_up_tokenization_spaces: boolean;
  private do_lowercase_and_remove_accent: boolean;

  public constructor(tokenizer: Object, config: Object) {
    const tokenizer_error = validate_object(tokenizer, "Tokenizer", [
      "model",
      "decoder",
      "post_processor",
      "pre_tokenizer",
      "normalizer",
    ]);
    if (tokenizer_error) {
      throw new Error(tokenizer_error);
    }

    const config_error = validate_object(config, "Config");
    if (config_error) {
      throw new Error(config_error);
    }

    this.tokenizer = tokenizer as TokenizerJSON;
    this.config = config as TokenizerConfig;

    this.normalizer = create_normalizer(this.tokenizer.normalizer);
    this.pre_tokenizer = create_pre_tokenizer(this.tokenizer.pre_tokenizer);
    this.model = create_tokenizer_model(this.tokenizer.model, this.config);
    this.post_processor = create_post_processor(this.tokenizer.post_processor);
    this.decoder = create_decoder(this.tokenizer.decoder);

    // Add added_tokens to model
    this.special_tokens = [];
    this.all_special_ids = [];
    this.added_tokens = [];
    const unnormalized_contents: string[] = [];
    const normalized_contents: string[] = [];
    this.added_tokens_map = new Map();
    for (const added_token of this.tokenizer.added_tokens) {
      const token = new AddedToken(added_token);
      this.added_tokens.push(token);
      this.model.tokens_to_ids.set(token.content, token.id);
      this.model.vocab[token.id] = token.content;

      if (token.special) {
        this.special_tokens.push(token.content);
        this.all_special_ids.push(token.id);
      }

      this.added_tokens_map.set(token.content, token);
      if (token.normalized && this.normalizer !== null) {
        const normalized_content = this.normalizer(token.content);
        normalized_contents.push(normalized_content);
        this.added_tokens_map.set(normalized_content, token);
      } else {
        unnormalized_contents.push(token.content);
      }
    }
    (this.config.additional_special_tokens ?? []).forEach((token) => {
      if (!this.special_tokens.includes(token)) this.special_tokens.push(token);
    });

    if (this.decoder) {
      // Slight hack, but it prevents code duplication:
      this.decoder.added_tokens = this.added_tokens;

      // Another slight hack to add `end_of_word_suffix` (if present) to the decoder
      // This is needed for cases where BPE model and ByteLevel decoder are used
      // For more information, see https://github.com/huggingface/transformers.js/issues/74
      this.decoder.end_of_word_suffix = this.model.end_of_word_suffix;
    }

    this.splitter_unnormalized = new DictionarySplitter(unnormalized_contents);
    this.splitter_normalized = new DictionarySplitter(normalized_contents);

    this.remove_space = this.config.remove_space;
    this.clean_up_tokenization_spaces =
      this.config.clean_up_tokenization_spaces ?? true;
    this.do_lowercase_and_remove_accent =
      this.config.do_lowercase_and_remove_accent ?? false;
  }

  /**
   * Encodes a single text or a pair of texts using the model's tokenizer.
   *
   * @param text The text to encode.
   * @param options An optional object containing the following properties:
   * @returns An object containing the encoded text.
   */

  // Overload: when return_token_type_ids is explicitly true
  public encode(
    text: string,
    options: EncodeOptions & { return_token_type_ids: true },
  ): Encoding & { token_type_ids: number[] };

  // Overload: when return_token_type_ids is false/null or not provided
  public encode(text: string, options?: EncodeOptions): Encoding;

  // Implementation
  public encode(
    text: string,
    {
      text_pair = null,
      add_special_tokens = true,
      return_token_type_ids = null,
    }: EncodeOptions = {},
  ): Encoding {
    const { tokens, token_type_ids } = this.tokenize_helper(text, {
      text_pair,
      add_special_tokens,
    });

    const input_ids = tokens.map(
      (t) =>
        this.added_tokens_map.get(t)?.id ??
        this.model.tokens_to_ids.get(t) ??
        this.model.unk_token_id!,
    );
    const result: Encoding = {
      ids: input_ids,
      tokens,
      attention_mask: new Array(input_ids.length).fill(1),
    };

    if (return_token_type_ids && token_type_ids) {
      result.token_type_ids = token_type_ids;
    }
    return result;
  }

  private decode_tokens(
    ids: readonly (number | bigint)[],
    skip_special_tokens = false,
  ): string[] {
    const tokens: string[] = [];
    for (const id of ids) {
      const token = this.model.vocab[Number(id)] ?? this.model.unk_token;
      if (
        token != null &&
        !(skip_special_tokens && this.special_tokens.includes(token))
      ) {
        tokens.push(token);
      }
    }
    return tokens;
  }

  public decode(
    token_ids: Array<number> | Array<bigint>,
    options: DecodeOptions = {},
  ): string {
    if (
      !Array.isArray(token_ids) ||
      token_ids.length === 0 ||
      !is_integral_number(token_ids[0])
    ) {
      throw Error("token_ids must be a non-empty array of integers.");
    }

    const tokens = this.decode_tokens(token_ids, options.skip_special_tokens);

    // If `this.decoder` is null, we just join tokens with a space:
    // https://github.com/huggingface/tokenizers/blob/8edec536a737cb04494b454805be16c020abb14f/tokenizers/src/tokenizer/mod.rs#L835
    let decoded: string = this.decoder
      ? this.decoder(tokens)
      : tokens.join(" ");

    // Slight hack, but prevents having to pass `skip_special_tokens` to
    // each call to `decode`, which would lead to code duplication.
    if (this.decoder && this.decoder.end_of_word_suffix) {
      decoded = decoded.replaceAll(this.decoder.end_of_word_suffix, " ");
      if (options.skip_special_tokens) {
        decoded = decoded.trim();
      }
    }

    if (
      options.clean_up_tokenization_spaces ??
      this.clean_up_tokenization_spaces
    ) {
      decoded = clean_up_tokenization(decoded);
    }

    return decoded;
  }

  /**
   * Decode token IDs incrementally, or return null if decode() is overridden
   * or the decoder is unsupported.
   * Each step returns only text that future IDs cannot change. Concatenate the
   * steps and finish() to get the same text as decode() with these options.
   * @see https://github.com/huggingface/tokenizers/blob/1fcc90c8c029d32da4349496961976b03a6e063b/tokenizers/tk-encode/src/tokenizer/pipeline/mod.rs#L989-L1067
   */
  public decode_stream({
    skip_special_tokens = false,
    clean_up_tokenization_spaces,
  }: DecodeOptions = {}): DecodeStream | null {
    if (this.decode !== Tokenizer.prototype.decode) return null;
    return create_decode_stream(
      this.decoder,
      (ids) => this.decode_tokens(ids, skip_special_tokens),
      clean_up_tokenization_spaces ?? this.clean_up_tokenization_spaces,
      skip_special_tokens,
    );
  }

  /**
   * Converts a string into a sequence of tokens.
   * @param text The sequence to be encoded.
   * @param options An optional object containing the following properties:
   * @returns The list of tokens.
   */
  tokenize(
    text: string,
    { text_pair = null, add_special_tokens = false }: TokenizeOptions = {},
  ): string[] {
    return this.tokenize_helper(text, { text_pair, add_special_tokens }).tokens;
  }

  private encode_text(text: string | null): string[] | null {
    if (text === null) {
      return null;
    }

    // Actual function which does encoding, for a single text
    // First, we take care of special tokens. Needed to avoid issues arising from
    // normalization and/or pretokenization (which may not preserve special tokens)
    // We handle this in two phases:
    // 1. Split by unnormalized added tokens (normalized: false) on original text
    // 2. Normalize, then split by normalized added tokens (normalized: true)
    const sections = this.splitter_unnormalized.split(text);

    sections.forEach((section, i) => {
      const added_token = this.added_tokens_map.get(section);
      if (added_token) {
        if (added_token.lstrip && i > 0) {
          sections[i - 1] = sections[i - 1].trimEnd();
        }
        if (added_token.rstrip && i < sections.length - 1) {
          sections[i + 1] = sections[i + 1].trimStart();
        }
      }
    });

    return sections.flatMap((processed_text, section_index) => {
      if (processed_text.length === 0) {
        return [];
      }
      if (this.added_tokens_map.has(processed_text)) {
        return [processed_text];
      }

      if (this.remove_space === true) {
        processed_text = processed_text.trim().split(/\s+/).join(" ");
      }
      if (this.do_lowercase_and_remove_accent) {
        processed_text = lowercase_and_remove_accents(processed_text);
      }
      if (this.normalizer !== null) {
        processed_text = this.normalizer(processed_text);
      }
      // If, after normalization, this section is empty (e.g., trimming whitespace),
      // we return an empty array
      if (processed_text.length === 0) {
        return [];
      }

      // Phase 2: Split by normalized tokens on the normalized text
      const subsections = this.splitter_normalized.split(processed_text);

      subsections.forEach((subsection, j) => {
        const added_token = this.added_tokens_map.get(subsection);
        if (added_token) {
          if (added_token.lstrip && j > 0) {
            subsections[j - 1] = subsections[j - 1].trimEnd();
          }
          if (added_token.rstrip && j < subsections.length - 1) {
            subsections[j + 1] = subsections[j + 1].trimStart();
          }
        }
      });

      return subsections.flatMap((subsection) => {
        if (subsection.length === 0) {
          return [];
        }
        if (this.added_tokens_map.has(subsection)) {
          return [subsection];
        }

        const section_tokens =
          this.pre_tokenizer !== null
            ? this.pre_tokenizer(subsection, {
                section_index,
              })
            : [subsection];
        return this.model(section_tokens);
      });
    });
  }

  private tokenize_helper(
    text: string,
    { text_pair = null, add_special_tokens = true }: TokenizeOptions,
  ): { tokens: Array<string>; token_type_ids?: Array<number> } {
    const tokens1 = this.encode_text(text);
    const tokens2 = this.encode_text(text_pair || null);

    return this.post_processor
      ? this.post_processor(tokens1, tokens2, add_special_tokens)
      : { tokens: merge_arrays(tokens1 ?? [], tokens2 ?? []) };
  }

  /**
   * Converts a token string to its corresponding token ID.
   * @param token The token string to convert.
   * @returns The token ID, or undefined if the token is not in the vocabulary.
   */
  public token_to_id(token: string): number | undefined {
    return this.model.tokens_to_ids.get(token);
  }

  /**
   * Converts a token ID to its corresponding token string.
   * @param id The token ID to convert.
   * @returns The token string, or undefined if the ID is not in the vocabulary.
   */
  public id_to_token(id: number): string | undefined {
    return this.model.vocab[id];
  }

  /**
   * Returns a mapping of token IDs to AddedToken objects for all added tokens.
   * @returns A Map where keys are token IDs and values are AddedToken objects.
   */
  public get_added_tokens_decoder(): Map<number, AddedToken> {
    const decoder = new Map<number, AddedToken>();
    for (const token of this.added_tokens) {
      decoder.set(token.id, token);
    }
    return decoder;
  }

  /**
   * Get the underlying vocabulary
   * @param with_added_tokens Whether to include the added tokens
   * @returns The vocabulary
   */
  public get_vocab(with_added_tokens = true): Map<string, number> {
    const vocab = new Map<string, number>();
    for (let i = 0; i < this.model.vocab.length; ++i) {
      const token = this.model.vocab[i];
      if (with_added_tokens || !this.added_tokens_map.has(token)) {
        vocab.set(token, i);
      }
    }
    return vocab;
  }
}

export default Tokenizer;
