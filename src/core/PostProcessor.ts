import { Callable } from "@utils";

import type { TokenizerConfigPostProcessor } from "@static/tokenizer";

export interface PostProcessedOutput {
  tokens: string[];
  tokens_pair?: string[];
  token_type_ids?: number[];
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

const id_aware_methods = new WeakSet<PostProcessor["post_process"]>();

// Register methods rather than classes so legacy subclass overrides keep
// their three-argument contract, including when they delegate to super.
export function register_id_aware(method: PostProcessor["post_process"]): void {
  id_aware_methods.add(method);
}

function aligned_ids(tokens: string[] | null, ids: number[] | undefined) {
  return Array.isArray(ids) && ids.length === tokens?.length ? ids : undefined;
}

export function post_process_with_ids(
  processor: PostProcessor,
  tokens: string[],
  tokens_pair: string[],
  add_special_tokens: boolean,
  context: PostProcessorIds,
  nested = false,
): PostProcessedOutput {
  const process = nested ? processor.post_process.bind(processor) : processor;
  const accepts_ids =
    processor.accepts_token_ids ||
    ((nested || processor._call === PostProcessor.prototype._call) &&
      id_aware_methods.has(processor.post_process));

  if (accepts_ids) {
    const output = process(tokens, tokens_pair, add_special_tokens, context);
    return {
      ...output,
      tokens: output.tokens,
      tokens_pair: output.tokens_pair,
      token_type_ids: aligned_ids(output.tokens, output.token_type_ids),
      ids:
        aligned_ids(output.tokens, output.ids) ??
        output.tokens.map(context.resolve_id),
      ids_pair:
        aligned_ids(output.tokens_pair, output.ids_pair) ??
        output.tokens_pair?.map(context.resolve_id),
    };
  }

  const first = { tokens, snapshot: tokens.slice(), ids: context.ids };
  const second =
    tokens_pair == null
      ? undefined
      : {
          tokens: tokens_pair,
          snapshot: tokens_pair.slice(),
          ids: context.ids_pair,
        };
  const output = process(tokens, tokens_pair, add_special_tokens);
  const resolve_ids = (
    output_tokens: string[],
    input: typeof first | undefined,
    other: typeof first | undefined,
  ) => {
    // Copies belong to the corresponding slot. Returning the other original
    // array explicitly can swap slots, but it still has to match its snapshot.
    const source =
      output_tokens === other?.tokens && output_tokens !== input?.tokens
        ? other
        : input;
    if (
      source?.ids &&
      output_tokens.length === source.snapshot.length &&
      source.snapshot.every((token, index) => token === output_tokens[index])
    ) {
      return source.ids;
    }
    return output_tokens.map(context.resolve_id);
  };
  return {
    ...output,
    tokens: output.tokens,
    tokens_pair: output.tokens_pair,
    token_type_ids: aligned_ids(output.tokens, output.token_type_ids),
    ids: resolve_ids(output.tokens, first, second),
    ids_pair:
      output.tokens_pair == null
        ? undefined
        : resolve_ids(output.tokens_pair, second, first),
  };
}

export default PostProcessor;
