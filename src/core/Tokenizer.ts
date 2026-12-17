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

export type TruncationStrategy = "longest_first" | "only_first" | "only_second";

interface EncodeOptions {
  text_pair?: string | null;
  add_special_tokens?: boolean;
  return_token_type_ids?: boolean | null;
  /**
   * Remove content from the right before adding special tokens. `true` means
   * `"longest_first"`. If the special tokens alone exceed `max_length`, the
   * complete template is returned without content.
   */
  truncation?: boolean | TruncationStrategy;
  /**
   * Target length including special tokens. Required when truncation is enabled.
   * The result can be longer if the required special tokens exceed this target.
   */
  max_length?: number | null;
}

interface DecodeOptions {
  skip_special_tokens?: boolean;
  clean_up_tokenization_spaces?: boolean | null;
}

interface TokenizeOptions {
  text_pair?: string | null;
  add_special_tokens?: boolean;
}

interface TruncationOptions {
  truncation?: false | TruncationStrategy;
  max_length?: number | null;
}

class Tokenizer {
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

    // NOTE: The tokenizer JSON is only read here. We don't keep a reference to it,
    // so that its vocabulary can be garbage collected once the caller lets go of it.
    const tokenizer_json = tokenizer as TokenizerJSON;
    this.config = config as TokenizerConfig;

    this.normalizer = create_normalizer(tokenizer_json.normalizer);
    this.pre_tokenizer = create_pre_tokenizer(tokenizer_json.pre_tokenizer);
    this.model = create_tokenizer_model(tokenizer_json.model, this.config);
    this.post_processor = create_post_processor(tokenizer_json.post_processor);
    this.decoder = create_decoder(tokenizer_json.decoder);

    // Add added_tokens to model
    this.special_tokens = [];
    this.all_special_ids = [];
    this.added_tokens = [];
    const unnormalized_contents: string[] = [];
    const normalized_contents: string[] = [];
    this.added_tokens_map = new Map();
    for (const added_token of tokenizer_json.added_tokens) {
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
      truncation = false,
      max_length = null,
    }: EncodeOptions = {},
  ): Encoding {
    switch (truncation) {
      case true:
        truncation = "longest_first";
        break;
      case false:
      case "longest_first":
      case "only_first":
      case "only_second":
        break;
      default:
        throw new Error(
          '`truncation` must be a boolean, "longest_first", "only_first", or "only_second".',
        );
    }

    const { tokens, token_type_ids } = this.tokenize_helper(text, {
      text_pair,
      add_special_tokens,
      truncation,
      max_length,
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
    {
      text_pair = null,
      add_special_tokens = true,
      truncation = false,
      max_length = null,
    }: TokenizeOptions & TruncationOptions,
  ): { tokens: Array<string>; token_type_ids?: Array<number> } {
    let tokens1 = this.encode_text(text);
    let tokens2 = this.encode_text(text_pair ?? null);

    if (truncation) {
      [tokens1, tokens2] = this.truncate(
        tokens1,
        tokens2,
        truncation,
        max_length,
        add_special_tokens,
      );
    }

    if (!this.post_processor) {
      return { tokens: merge_arrays(tokens1 ?? [], tokens2 ?? []) };
    }

    const result = this.post_processor(tokens1, tokens2, add_special_tokens);
    if (result.tokens_pair == null) {
      return result;
    }

    // ByteLevel leaves the pair separate for any later template in the chain.
    const { tokens, tokens_pair } = result;
    return {
      tokens: merge_arrays(tokens, tokens_pair),
      token_type_ids: merge_arrays(
        new Array(tokens.length).fill(0),
        new Array(tokens_pair.length).fill(1),
      ),
    };
  }

  /**
   * Truncates the sequences before the post-processor adds its special tokens,
   * reserving room for them. Ported from `truncate_pair` in Rust `tokenizers`
   * (tokenizers/tk-encode/src/utils/truncation.rs), so the ids match the
   * Python library's. Truncation is from the right.
   */
  private truncate(
    tokens1: string[],
    tokens2: string[] | null,
    strategy: TruncationStrategy,
    max_length: number | null,
    add_special_tokens: boolean,
  ): [string[], string[] | null] {
    if (!is_integral_number(max_length) || max_length < 0) {
      throw new Error(
        "`max_length` must be a non-negative integer when `truncation` is set.",
      );
    }
    // The post-processor's special tokens for this input shape: its output for
    // empty sequences.
    const num_added =
      add_special_tokens && this.post_processor
        ? this.post_processor([], tokens2 === null ? null : [], true).tokens
            .length
        : 0;
    const budget = Math.max(0, max_length - num_added);

    if (budget === 0) {
      return [[], tokens2 === null ? null : []];
    }
    const length = tokens1.length + (tokens2?.length ?? 0);
    if (length <= budget) {
      return [tokens1, tokens2];
    }
    const num_removed = length - budget;

    if (strategy === "longest_first") {
      if (tokens2 === null) {
        return [tokens1.slice(0, tokens1.length - num_removed), null];
      }
      // Keep the shorter sequence whole if the longer can absorb the cut;
      // otherwise split the budget evenly, the odd token to the longer one.
      let n1 = Math.min(tokens1.length, tokens2.length);
      let n2 = n1 > budget ? n1 : Math.max(n1, budget - n1);
      if (n1 + n2 > budget) {
        n1 = Math.floor(budget / 2);
        n2 = n1 + (budget % 2);
      }
      if (tokens1.length > tokens2.length) {
        [n1, n2] = [n2, n1];
      }
      return [tokens1.slice(0, n1), tokens2.slice(0, n2)];
    }

    if (strategy === "only_second" && tokens2 === null) {
      throw new Error("Truncation error: second sequence not provided.");
    }
    const target = strategy === "only_first" ? tokens1 : tokens2!;
    if (target.length <= num_removed) {
      throw new Error(
        "Truncation error: sequence to truncate is too short to respect `max_length`.",
      );
    }
    const truncated = target.slice(0, target.length - num_removed);
    return strategy === "only_first"
      ? [truncated, tokens2]
      : [tokens1, truncated];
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
