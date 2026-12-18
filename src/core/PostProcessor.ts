import { Callable } from "@utils";

import type { TokenizerConfigPostProcessor } from "@static/tokenizer";

/** @internal */
export interface TokenOccurrence {
  readonly text: string;
  readonly id: number;
}

/** @internal Keep unresolved text separate from custom processor metadata. */
export const unresolved_pair = Symbol("unresolved_pair");

// Built-ins move whole tokens, whether called with strings or during encoding.
export interface Processed<T> {
  tokens: T[];
  tokens_pair?: T[];
  token_type_ids?: number[];
  /** @internal Direct calls may supply B's text without its IDs. */
  [unresolved_pair]?: string[];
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
  receiver?: object,
): ProcessingOptions<string> {
  return {
    add_special_tokens,
    return_token_type_ids,
    special: (text) => text,
    custom: (process, input) =>
      Reflect.apply(process, receiver, [
        input.tokens,
        input.tokens_pair,
        add_special_tokens,
      ]),
  };
}

/** @internal A symbol avoids collisions with helpers on user subclasses. */
export const transform = Symbol("transform");

/** Shared string API for the built-in processors, including calls via super. */
export abstract class BuiltinPostProcessor extends PostProcessor {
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
    const input: Processed<TokenOccurrence> =
      tokens_pair && !original.ids_pair
        ? {
            tokens: options.attach(tokens, original.ids),
            [unresolved_pair]: tokens_pair,
          }
        : options.from_output(original);
    const result = this[transform](input, options);
    return result === input ? original : to_output(result);
  }
}

/** @internal Resolve B only when a processor includes it in its output. */
export function resolve_pair<T>(
  input: Processed<T>,
  options: ProcessingOptions<T>,
): T[] | undefined {
  return (
    input.tokens_pair ??
    input[unresolved_pair]?.map((text) => options.special(text))
  );
}

/** @internal */
export function process_encoding<T>(
  processor: PostProcessor,
  input: Processed<T>,
  options: ProcessingOptions<T>,
  mode: "configured" | "custom" | "nested",
): Processed<T> {
  // Sequence calls post_process directly. Only the outer call goes via _call.
  const nested = mode === "nested";
  const builtin =
    processor instanceof BuiltinPostProcessor &&
    processor.post_process === BuiltinPostProcessor.prototype.post_process &&
    (nested || processor._call === PostProcessor.prototype._call);
  // Wrappers need the public call. A sequence receiving a partial pair
  // also needs the public adapter to fill in IDs after the first stage.
  if (builtin && mode !== "custom" && !input[unresolved_pair]) {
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
    const second = input[unresolved_pair]
      ? input[unresolved_pair].slice()
      : input.tokens_pair && input.tokens_pair.map((token) => token.text);
    if (accepts_token_ids) {
      const output = process(first, second, this.add_special_tokens, {
        ids: input.tokens.map((token) => token.id),
        ids_pair: input.tokens_pair?.map((token) => token.id),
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
      tokens: restore(
        tokens,
        tokens === second ? input.tokens_pair : input.tokens,
      ),
      tokens_pair:
        tokens_pair &&
        restore(
          tokens_pair,
          tokens_pair === first ? input.tokens : input.tokens_pair,
        ),
      token_type_ids: aligned_ids(tokens, token_type_ids),
    };
  }
}

export default PostProcessor;
