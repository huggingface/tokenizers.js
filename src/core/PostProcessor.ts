import { Callable } from "@utils";

import type { TokenizerConfigPostProcessor } from "@static/tokenizer";

/** @internal */
export interface TokenOccurrence {
  readonly text: string;
  readonly id: number;
}

// Built-ins move whole tokens, whether called with strings or during encoding.
export interface Processed<T> {
  tokens: T[];
  tokens_pair?: T[];
  token_type_ids?: number[];
}

export interface PostProcessedOutput extends Processed<string> {
  ids?: number[];
  ids_pair?: number[];
}

/**
 * Optional fourth argument during encoding for processors that opt in.
 * Return IDs in the same order as the output tokens; use resolve_id for new
 * tokens. Legacy processors keep IDs by position for unchanged token arrays
 * and copies; edited arrays use the usual string lookup. Reordering identical
 * strings with different IDs requires explicit IDs.
 */
export interface PostProcessorIds {
  ids: number[];
  ids_pair?: number[];
  resolve_id: (token: string) => number;
}

/**
 * Base class for post-processors.
 */
abstract class PostProcessor extends Callable<
  [string[], ...any[]],
  PostProcessedOutput
> {
  config: TokenizerConfigPostProcessor;
  /** Opt in to the fourth argument when implementing a custom processor. */
  declare accepts_token_ids?: boolean;

  /**
   * @param config The configuration for the post-processor.
   */
  constructor(config: TokenizerConfigPostProcessor) {
    super();
    this.config = config;
  }

  /**
   * Method to be implemented in subclass to apply post-processing on the given tokens.
   *
   * @param tokens The input tokens to be post-processed.
   * @param args Additional arguments required by the post-processing logic.
   * @returns The post-processed tokens.
   */
  abstract post_process(tokens: string[], ...args: any[]): PostProcessedOutput;

  /**
   * Alias for {@link PostProcessor#post_process}.
   * @param tokens The text or array of texts to post-process.
   * @param args Additional arguments required by the post-processing logic.
   * @returns The post-processed tokens.
   */
  _call(tokens: string[], ...args: any[]): PostProcessedOutput {
    return this.post_process(tokens, ...args);
  }
}

/** @internal */
export interface ProcessingOptions<T> {
  add_special_tokens: boolean;
  return_token_type_ids: boolean;
  special(text: string, id?: number): T;
  custom(
    process: BuiltinPostProcessor["post_process"],
    input: Processed<T>,
    accepts_token_ids?: boolean,
  ): Processed<T>;
}

/** @internal */
export function string_options(
  add_special_tokens: boolean,
  return_token_type_ids: boolean,
): ProcessingOptions<string> {
  return {
    add_special_tokens,
    return_token_type_ids,
    special: (text) => text,
    custom: (process, input) =>
      process(input.tokens, input.tokens_pair, add_special_tokens),
  };
}

/** @internal A symbol avoids collisions with helpers on user subclasses. */
export const transform = Symbol("transform");
const callable = Symbol("callable");

/** Shared string API for the built-in processors, including calls via super. */
export abstract class BuiltinPostProcessor extends PostProcessor {
  /** @internal A proxy forwards the methods but has its own call behavior. */
  readonly [callable] = this;

  /** @internal */
  [transform]?<T>(
    input: Processed<T>,
    options: ProcessingOptions<T>,
  ): Processed<T>;

  post_process(
    tokens: string[],
    tokens_pair: string[] | null = null,
    add_special_tokens = true,
    context?: PostProcessorIds,
  ): PostProcessedOutput {
    const original: PostProcessedOutput = { tokens, tokens_pair };
    if (context) {
      original.ids = context.ids;
      original.ids_pair = context.ids_pair;
    }
    // ByteLevel is an identity operation, even when pair IDs were omitted.
    if (!this[transform]) return original;
    if (!context) {
      return this[transform](original, string_options(add_special_tokens, true));
    }

    // Handle direct ID-aware calls and overrides delegating to super.
    const options = new EncodingOptions(add_special_tokens, (text) =>
      context.resolve_id(text),
    );
    const input =
      tokens_pair && !original.ids_pair
        ? new PartialPair(options, original)
        : options.from_output(original);
    const result = this[transform](input, options);
    return result === input ? original : to_output(result);
  }
}

// Direct calls can supply B without IDs. Keep its text available to the
// first stage of a Sequence, which might replace B or drop it entirely.
class PartialPair implements Processed<TokenOccurrence> {
  readonly tokens: TokenOccurrence[];
  readonly texts: string[];

  constructor(
    private readonly options: EncodingOptions,
    input: PostProcessedOutput,
  ) {
    this.tokens = options.attach(input.tokens, input.ids);
    this.texts = input.tokens_pair;
  }

  // A template can omit B or repeat it. Resolve each occurrence at most
  // once, when its ID is actually included in the output.
  get tokens_pair(): TokenOccurrence[] {
    const { resolve_id } = this.options;
    return this.texts.map((text) => {
      let id: number | undefined;
      return {
        text,
        get id() {
          return (id ??= resolve_id(text));
        },
      };
    });
  }
}

/** @internal */
export function process_encoding<T>(
  processor: PostProcessor,
  input: Processed<T>,
  options: ProcessingOptions<T>,
  nested = false,
): Processed<T> {
  // Sequence calls post_process directly. Only the outer call goes via _call.
  const builtin =
    processor instanceof BuiltinPostProcessor &&
    processor.post_process === BuiltinPostProcessor.prototype.post_process &&
    (nested || processor._call === PostProcessor.prototype._call);
  // Wrappers need the public call. A sequence receiving a partial pair
  // also needs the public adapter to fill in IDs after the first stage.
  if (
    builtin &&
    (nested || processor[callable] === processor) &&
    !(input instanceof PartialPair)
  ) {
    return processor[transform]?.(input, options) ?? input;
  }
  const process = nested ? processor.post_process.bind(processor) : processor;
  return options.custom(process, input, builtin || processor.accepts_token_ids);
}

/** @internal */
export function to_output(
  input: Processed<TokenOccurrence>,
): PostProcessedOutput {
  const output: PostProcessedOutput = {
    tokens: input.tokens.map((token) => token.text),
    ids: input.tokens.map((token) => token.id),
  };
  if (input.tokens_pair != null) {
    output.tokens_pair = input.tokens_pair.map((token) => token.text);
    output.ids_pair = input.tokens_pair.map((token) => token.id);
  }
  if (input.token_type_ids) output.token_type_ids = input.token_type_ids;
  return output;
}

function aligned_ids(tokens: string[], ids?: number[]) {
  return Array.isArray(ids) && ids.length === tokens.length ? ids : undefined;
}

/** @internal Convert between token occurrences and strings at the public API. */
export class EncodingOptions implements ProcessingOptions<TokenOccurrence> {
  constructor(
    readonly add_special_tokens: boolean,
    readonly resolve_id: PostProcessorIds["resolve_id"],
    readonly return_token_type_ids = true,
  ) {}

  special(text: string, id?: number): TokenOccurrence {
    return { text, id: id ?? this.resolve_id(text) };
  }

  attach(texts: string[], ids?: number[]): TokenOccurrence[] {
    const valid = aligned_ids(texts, ids);
    return texts.map((text, i) => this.special(text, valid?.[i]));
  }

  from_output({
    tokens,
    tokens_pair,
    token_type_ids,
    ids,
    ids_pair,
  }: PostProcessedOutput): Processed<TokenOccurrence> {
    return {
      tokens: this.attach(tokens, ids),
      tokens_pair: tokens_pair && this.attach(tokens_pair, ids_pair),
      token_type_ids: aligned_ids(tokens, token_type_ids),
    };
  }

  custom(
    process: BuiltinPostProcessor["post_process"],
    input: Processed<TokenOccurrence>,
    accepts_token_ids?: boolean,
  ): Processed<TokenOccurrence> {
    const first = input.tokens.map((token) => token.text);
    const partial = input instanceof PartialPair;
    const resolved_pair = partial ? undefined : input.tokens_pair;
    const second = partial
      ? input.texts.slice()
      : resolved_pair && resolved_pair.map((token) => token.text);
    if (accepts_token_ids) {
      const output = process(first, second, this.add_special_tokens, {
        ids: input.tokens.map((token) => token.id),
        ids_pair: resolved_pair?.map((token) => token.id),
        resolve_id: this.resolve_id,
      });
      return this.from_output(output);
    }

    // Legacy processors receive exactly three arguments. The occurrences
    // retain the original spellings even if the processor edits its inputs.
    const { tokens, tokens_pair, token_type_ids } = process(
      first,
      second,
      this.add_special_tokens,
    );
    const restore = (texts: string[], original?: TokenOccurrence[]) => {
      if (
        original?.length === texts.length &&
        original.every((token, i) => token.text === texts[i])
      ) {
        return original;
      }
      return texts.map((text) => this.special(text));
    };

    // Copies belong to their slot. Returning an input array can swap slots.
    return {
      tokens: restore(tokens, tokens === second ? resolved_pair : input.tokens),
      tokens_pair:
        tokens_pair &&
        restore(
          tokens_pair,
          tokens_pair === first ? input.tokens : resolved_pair,
        ),
      token_type_ids: aligned_ids(tokens, token_type_ids),
    };
  }
}

export default PostProcessor;
