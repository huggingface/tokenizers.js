import DictionarySplitter from "@utils/data-structures/DictionarySplitter";
import AddedToken from "./AddedToken";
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
import { model_token_id, register_added_token } from "./TokenizerModel";
import {
  post_process_with_ids,
  type PostProcessedOutput,
} from "./PostProcessor";

import type { Encoding } from "@static/types";
import type Normalizer from "./Normalizer";
import type PreTokenizer from "./PreTokenizer";
import type TokenizerModel from "./TokenizerModel";
import type PostProcessor from "./PostProcessor";
import type Decoder from "./Decoder";
import type { TokenizerConfig, TokenizerJSON } from "@static/tokenizer";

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

interface TokenOccurrence {
  text: string;
  id: number;
}

function split_added_tokens(
  text: string,
  splitter: DictionarySplitter,
  lookup: Map<string, AddedToken>,
) {
  const sections = splitter
    .split(text)
    .map((text) => ({ text, added: lookup.get(text) }));
  sections.forEach(({ added }, i) => {
    const before = sections[i - 1];
    const after = sections[i + 1];
    if (added?.lstrip && before && !before.added) {
      before.text = before.text.trimEnd();
    }
    if (added?.rstrip && after && !after.added) {
      after.text = after.text.trimStart();
    }
  });
  return sections;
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
  private unnormalized_added_tokens = new Map<string, AddedToken>();
  private normalized_added_tokens = new Map<string, AddedToken>();
  private added_tokens: Array<AddedToken>;
  private added_tokens_map: Map<string, AddedToken>;
  private config_only_special_tokens: string[];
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
    this.all_special_ids = [];
    this.added_tokens = [];
    this.added_tokens_map = new Map();
    const additional_special_tokens =
      this.config.additional_special_tokens ?? [];
    const registered_specials = additional_special_tokens.length
      ? new Set<string>()
      : undefined;
    for (const added_token of this.tokenizer.added_tokens) {
      const token = new AddedToken(added_token);
      this.added_tokens.push(token);
      register_added_token(this.model, token.content, token.id);

      if (token.special) {
        this.all_special_ids.push(token.id);
        registered_specials?.add(token.content);
      }

      this.added_tokens_map.set(token.content, token);
      if (token.normalized && this.normalizer !== null) {
        const normalized_content = this.normalizer(token.content);
        this.normalized_added_tokens.set(normalized_content, token);
        this.added_tokens_map.set(normalized_content, token);
      } else {
        this.unnormalized_added_tokens.set(token.content, token);
      }
    }
    this.config_only_special_tokens = additional_special_tokens.filter(
      (token) => !registered_specials?.has(token),
    );

    if (this.decoder) {
      // Slight hack, but it prevents code duplication:
      this.decoder.added_tokens = this.added_tokens;

      // Another slight hack to add `end_of_word_suffix` (if present) to the decoder
      // This is needed for cases where BPE model and ByteLevel decoder are used
      // For more information, see https://github.com/huggingface/transformers.js/issues/74
      this.decoder.end_of_word_suffix = this.model.end_of_word_suffix;
    }

    this.splitter_unnormalized = new DictionarySplitter([
      ...this.unnormalized_added_tokens.keys(),
    ]);
    this.splitter_normalized = new DictionarySplitter([
      ...this.normalized_added_tokens.keys(),
    ]);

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
    const { tokens, ids, token_type_ids } = this.tokenize_helper(
      text,
      { text_pair, add_special_tokens },
      true,
    );
    const result: Encoding = {
      ids,
      tokens,
      attention_mask: new Array(ids.length).fill(1),
    };

    if (return_token_type_ids && token_type_ids) {
      result.token_type_ids = token_type_ids;
    }
    return result;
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

    let tokens = token_ids.map(
      (i) => this.model.vocab[Number(i)] ?? this.model.unk_token!,
    );
    if (options.skip_special_tokens) {
      tokens = tokens.filter(
        (token, i) =>
          !this.all_special_ids.includes(Number(token_ids[i])) &&
          !this.config_only_special_tokens.includes(token),
      );
    }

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

  private encode_text(text: string | null): TokenOccurrence[] | null {
    if (text === null) {
      return null;
    }

    // Actual function which does encoding, for a single text
    // First, we take care of special tokens. Needed to avoid issues arising from
    // normalization and/or pretokenization (which may not preserve special tokens)
    // We handle this in two phases:
    // 1. Split by unnormalized added tokens (normalized: false) on original text
    // 2. Normalize, then split by normalized added tokens (normalized: true)
    const sections = split_added_tokens(
      text,
      this.splitter_unnormalized,
      this.unnormalized_added_tokens,
    );

    return sections.flatMap((section, section_index) => {
      let { text: processed_text, added } = section;
      if (processed_text.length === 0) {
        return [];
      }
      if (added) {
        return [{ text: processed_text, id: added.id }];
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
      const subsections = this.normalizer
        ? split_added_tokens(
            processed_text,
            this.splitter_normalized,
            this.normalized_added_tokens,
          )
        : [{ text: processed_text, added: undefined }];

      return subsections.flatMap(({ text: subsection, added }) => {
        if (subsection.length === 0) {
          return [];
        }
        if (added) {
          return [{ text: subsection, id: added.id }];
        }

        const section_tokens =
          this.pre_tokenizer !== null
            ? this.pre_tokenizer(subsection, {
                section_index,
              })
            : [subsection];
        return this.model(section_tokens).map((text) => ({
          text,
          id: model_token_id(this.model, text) ?? this.model.unk_token_id!,
        }));
      });
    });
  }

  private tokenize_helper(
    text: string,
    { text_pair = null, add_special_tokens = true }: TokenizeOptions,
    return_ids = false,
  ): PostProcessedOutput {
    const first = this.encode_text(text);
    const second = this.encode_text(text_pair || null);
    const tokens = first.map((token) => token.text);
    const tokens_pair = second?.map((token) => token.text) ?? null;

    if (!this.post_processor) {
      const output: PostProcessedOutput = {
        tokens: merge_arrays(tokens, tokens_pair ?? []),
      };
      if (return_ids) {
        output.ids = merge_arrays(
          first.map((token) => token.id),
          second?.map((token) => token.id) ?? [],
        );
      }
      return output;
    }
    if (!return_ids) {
      return this.post_processor(tokens, tokens_pair, add_special_tokens);
    }

    const context = {
      ids: first.map((token) => token.id),
      ids_pair: second?.map((token) => token.id),
      resolve_id: (token: string) =>
        this.added_tokens_map.get(token)?.id ??
        this.model.tokens_to_ids.get(token) ??
        this.model.unk_token_id!,
    };
    return post_process_with_ids(
      this.post_processor,
      tokens,
      tokens_pair,
      add_special_tokens,
      context,
    );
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
