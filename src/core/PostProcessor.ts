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
 * tokens. Without output IDs, rewritten arrays use the usual string lookup.
 * Reordering identical strings with different IDs requires explicit IDs:
 * the resulting strings alone cannot express which occurrence moved.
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

function track_token_array(tokens: string[]) {
  let changed = false;
  const tracked = new Proxy(tokens, {
    set(target, key, value) {
      changed = true;
      return Reflect.set(target, key, value);
    },
    // eslint-disable-next-line @typescript-eslint/naming-convention -- Proxy trap name
    deleteProperty(target, key) {
      changed = true;
      return Reflect.deleteProperty(target, key);
    },
    // eslint-disable-next-line @typescript-eslint/naming-convention -- Proxy trap name
    defineProperty(target, key, descriptor) {
      changed = true;
      return Reflect.defineProperty(target, key, descriptor);
    },
  });
  return { tokens: tracked, unchanged: () => !changed };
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
      token_type_ids: aligned_ids(output.tokens, output.token_type_ids),
      ids:
        aligned_ids(output.tokens, output.ids) ??
        output.tokens.map(context.resolve_id),
      ids_pair:
        aligned_ids(output.tokens_pair, output.ids_pair) ??
        output.tokens_pair?.map(context.resolve_id),
    };
  }

  // An unchanged array carries its original IDs by reference. A legacy
  // processor that edits or creates an array supplies only strings.
  const first = track_token_array(tokens);
  const second = tokens_pair == null ? null : track_token_array(tokens_pair);
  const output = process(
    first.tokens,
    second?.tokens ?? tokens_pair,
    add_special_tokens,
  );
  const resolve_ids = (output_tokens: string[]) => {
    if (output_tokens === first.tokens && first.unchanged()) return context.ids;
    if (second && output_tokens === second.tokens && second.unchanged())
      return context.ids_pair;
    return output_tokens.map(context.resolve_id);
  };
  const unwrap = (output_tokens: string[]) => {
    if (output_tokens === first.tokens) return tokens;
    if (second && output_tokens === second.tokens) return tokens_pair;
    return output_tokens;
  };
  return {
    ...output,
    token_type_ids: aligned_ids(output.tokens, output.token_type_ids),
    tokens: unwrap(output.tokens),
    tokens_pair: unwrap(output.tokens_pair),
    ids: resolve_ids(output.tokens),
    ids_pair:
      output.tokens_pair == null ? undefined : resolve_ids(output.tokens_pair),
  };
}

export default PostProcessor;
